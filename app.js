'use strict';
// Saulaya admin: a thin screen over the Directus API (same origin, /api/ -> Directus).
// One generic list / edit / delete engine, driven by the TABLES config below.

// ---------- helpers ----------
const $ = (s, r = document) => r.querySelector(s);
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'selected') e[k] = v;
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  e.append(...kids.flat(Infinity).map(c => (c instanceof Node ? c : document.createTextNode(c ?? ''))));
  return e;
}
const toLocal = v => { if (!v) return ''; const d = new Date(v); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
const fmt = v => v == null ? '' : Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? '✓' : '')
  : typeof v === 'string' && /^-?\d+\.\d+$/.test(v) ? String(Math.round(v * 100) / 100)
  : typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) ? when(new Date(v)) : v;
const when = d => d.toLocaleString(undefined, d.getHours() || d.getMinutes() ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' });
// Money and percent columns, by name. Labels never say "pct": the value carries the unit.
const MONEY = new Set(['price', 'pack_price', 'total', 'unit_price', 'line_total', 'sale_price', 'ingredient_cost',
  'ingredients_per_batch', 'cost_without_labour', 'ingredients_per_unit', 'labour_per_unit', 'packaging_per_unit', 'total_cost_per_unit', 'profit_per_unit', 'cost', 'profit', 'ingredients', 'packaging', 'labour', 'shipping_fee']);
const PCT = new Set(['discount_pct', 'margin_pct']);
const eur = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' });
const lbl = c => c.replace(/_pct$/, '').replace(/(.)_id$/, '$1').replace(/_/g, ' ');
function cell(c, v, row) {
  if (v instanceof Node) return v;
  if (v == null || v === '') return '';
  if (MONEY.has(c) || (c === 'value' && String(row?.key).includes('eur'))) return eur.format(Number(v));
  if (PCT.has(c)) return `${Math.round(Number(v) * 100) / 100}%`;
  return fmt(v);
}

const PRODUCT_NAMES = '/items/product_translations?limit=-1&filter[lang][_eq]=en&fields=product_id,name';
// What SKUs, products and categories are called, read again on each page. Where a name is unknown, the code shows.
let names = {};
const nameOf = (page, id) => names[page]?.[id] || id;
const NAME_URLS = [PRODUCT_NAMES, '/items/category_translations?limit=-1&filter[lang][_eq]=en&fields=category_id,name', '/items/skus?limit=-1&fields=sku,product_id,size_value,size_unit'];
async function loadNames() {
  if (!canOpen('skus')) { // they get SKU names from the stock list
    const stock = await api('/saulaya/sell/stock').catch(() => []);
    names = { skus: Object.fromEntries(stock.map(s => [s.sku, skuLabel(s)])) };
    return;
  }
  const [products, cats, skus] = await Promise.all(NAME_URLS.map(u => api(u).catch(() => [])));
  names = { products: Object.fromEntries(products.map(p => [p.product_id, p.name])), categories: Object.fromEntries(cats.map(c => [c.category_id, c.name])), skus: skuNames(skus, products) };
}
// A SKU or name shown away from its own page links to it, for whoever may open that page. A supplier is only known by name.
// the recipe a batch was made with: later edits to the recipe do not touch it
async function batchRecipe(id) {
  if (!isEditor()) return '';
  const r = await api(`/saulaya/batches/${id}/recipe`).catch(() => null);
  if (!r?.ok) return '';
  if (!r.recipe) return h('div', { class: 'card' }, h('h3', {}, 'Recipe used'), h('p', { class: 'muted' }, 'No recipe was kept for this batch (added stock, or made from a plan). Recalculate gives it the current recipe, once.'));
  const x = r.recipe, per = x.units_per_batch, money = v => v == null ? '—' : eur.format(v);
  return h('div', { class: 'card' }, h('h3', {}, 'Recipe used'),
    h('p', { class: 'muted' }, `Kept as it was when the batch was made: ${per} units per batch. Changing the recipe later does not change this batch.`),
    h('ul', {}, x.lines.map(l => h('li', {}, linkTo('ingredients', l.id, l.name), ` ${Math.round(l.grams * 100) / 100} per batch`)),
      h('li', {}, 'Container: ', linkTo('ingredients', x.jar.id, x.jar.name)), x.lid ? h('li', {}, 'Lid: ', linkTo('ingredients', x.lid.id, x.lid.name)) : '',
      h('li', {}, 'Label: ', linkTo('ingredients', x.label.id, x.label.name), ` × ${x.labels_per_unit} per unit`),
      h('li', {}, x.labour_minutes == null ? 'Labour: not entered' : `Labour: ${x.labour_minutes} min per batch`)),
    h('p', {}, `Cost per unit at today's ingredient prices: materials ${money(r.materials)}, labour ${money(r.labour)}`));
}

const linkTo = (page, id, text = nameOf(page, id)) => id == null || id === '' || !canOpen(page) ? text
  : h('a', { href: `#/${page}/${page === 'suppliers' ? '~' : ''}${encodeURIComponent(id)}`, onclick: e => e.stopPropagation() }, text);
// table columns that always name another record
const COLUMN_PAGE = { sku: 'skus', product_id: 'products', category_id: 'categories', supplier: 'suppliers' };
// an amount kept in g / ml / units, shown in the ingredient's own unit (kg, l)
const amt = (base, unit) => { const n = Number(base), r = x => Math.round(x * 10) / 10, big = x => Math.round(x) / 1000; // kg and l to the gram / ml
  return base == null ? '' : unit === 'kg' || unit === 'g' ? (Math.abs(n) >= 1000 ? big(n) + ' kg' : r(n) + ' g')
    : unit === 'l' || unit === 'ml' ? (Math.abs(n) >= 1000 ? big(n) + ' l' : r(n) + ' ml') : r(n) + (unit ? ' ' + unit : ''); };
// a bare domain gets https://; anything else that is not http(s) is no link
const webUrl = u => { u = (u || '').trim(); return /^https?:\/\//i.test(u) ? u : /^[^\s/:]+\.[^\s]+$/.test(u) ? 'https://' + u : ''; };
// A part of a page that folds. It stays as the user left it, per page and title, on this device; open the first time.
// asked: the address asked for it (?do=add), so it opens whatever was saved. head: the summary, when it is more than the title.
const foldsSaved = () => { try { return JSON.parse(store.getItem('folds')) || {}; } catch { return {}; } };
function section(title, kids, { open = true, asked = false, cls = '', head = h('h3', {}, title) } = {}) {
  const key = `${location.hash.slice(2).split(/[/?]/)[0] || landing()}:${title}`, saved = foldsSaved()[key];
  const d = h('details', { class: 'fold section ' + cls, open: asked || (saved ?? open) },
    // after the click, when the browser has opened or closed it; a click on a button in the head toggles nothing
    h('summary', { class: 'bar', onclick: () => setTimeout(() => store.setItem('folds', JSON.stringify({ ...foldsSaved(), [key]: d.open }))) }, head), kids);
  return d;
}
const tile = (label, value, cls = '') => h('div', { class: 'stat ' + cls }, h('span', {}, label), h('b', {}, value));
const isNum = v => typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v));

function note(text, err) {
  const n = h('div', { class: 'note' + (err ? ' err' : ''), title: 'Click to dismiss', onclick: () => n.remove() }, text);
  // an open modal dialog makes everything outside it unclickable, so the toast goes inside it
  const modal = document.querySelector('dialog:modal');
  const box = modal ? modal.querySelector(':scope > .msg-box') || modal.appendChild(h('div', { class: 'msg-box' })) : $('#msg');
  document.querySelectorAll('#msg, .msg-box').forEach(b => b.replaceChildren());
  box.replaceChildren(n);
  if (!err) setTimeout(() => n.remove(), 4000);
}

// ---------- api (login, token refresh) ----------
// Same site by default (nginx passes /api/ to the API). config.js can point it at another address.
const API = (window.SAULAYA && window.SAULAYA.api) || '/api';
let me = null; // { id, email, name, role } once logged in
// Logins are kept in localStorage so a refresh or a closed tab does not log you out (sessionStorage if that is blocked).
const store = (() => { try { localStorage.setItem('_t', '1'); localStorage.removeItem('_t'); return localStorage; } catch { return sessionStorage; } })();
let tok = store.getItem('at'), rt = store.getItem('rt');
function setTokens(d) {
  tok = d.access_token; rt = d.refresh_token;
  store.setItem('at', tok); store.setItem('rt', rt);
}
// Directus replaces the refresh token each time it is used. Several requests failing at once must share ONE refresh
// (a second use of the old token fails and would log you out), and another open tab may already have refreshed.
let refreshing = null;
const refresh = () => refreshing ||= doRefresh().finally(() => { refreshing = null; });
async function doRefresh() {
  const saved = store.getItem('at');
  if (saved && saved !== tok) { tok = saved; rt = store.getItem('rt'); return true; }
  rt = store.getItem('rt') || rt;
  if (!rt) return false;
  const r = await fetch(API + '/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: rt, mode: 'json' }) });
  if (!r.ok) return false;
  setTokens((await r.json()).data);
  return true;
}
// fetch with the login attached; after a 401 the login is refreshed once and the request sent again
async function authFetch(url, opts = {}, headers = {}) {
  const send = () => fetch(url, { ...opts, headers: { ...headers, ...(tok ? { Authorization: 'Bearer ' + tok } : {}) } });
  let r = await send();
  Offline.alive(); Offline.noteServerDate(r.headers.get('Date')); // an answer: the connection works, and the server's clock tells when edits were made
  if (r.status === 401 && await refresh()) r = await send();
  // auth: the queue of offline changes pauses on this instead of failing (the login ran out while the phone was away)
  if (r.status === 401 && tok) { logout(); throw Object.assign(new Error('Signed out, please log in again'), { auth: true }); }
  return r;
}
// One request, no cache and no queue: what the offline layer sends with. A network failure is a TypeError; an HTTP failure an Error with .status.
async function rawApi(path, opts = {}) {
  const { headers, noQueue, pkField, ...rest } = opts;
  const r = await authFetch(API + path, { ...rest, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }, { 'Content-Type': 'application/json', ...headers });
  if (r.status === 204) return null;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = j.errors?.[0]?.message || j.error || r.statusText, used = /violates foreign key constraint .* on table "(\w+)"/.exec(msg);
    throw Object.assign(new Error(used && /^delete/i.test(msg) ? `Can't delete: it is still used in ${used[1].replace(/_/g, ' ')}. Remove it there first.` : msg), { status: r.status, code: j.errors?.[0]?.extensions?.code });
  }
  return j.data;
}
// Reads are kept for offline and answered from that copy when the network fails; writes go through the offline layer (offline.js),
// which sends them now, or queues them when there is no connection. Options: noQueue (Sell has its own queue), pkField (the key of a new record).
async function api(path, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  if (method !== 'GET') return Offline.write(method, path, opts);
  try { const data = await rawApi(path, opts); Offline.cachePut(path, data).catch(() => {}); return data; }
  catch (e) {
    if (!(e instanceof TypeError)) throw e;
    const c = await Offline.cachedGet(path);
    if (c) return c.data;
    throw new Error('Not available offline: open it once while online');
  }
}
Offline.init({ send: rawApi, loggedIn: () => !!tok });
// a stock count made offline: its difference is worked out now, against the stock as it is on the server
Offline.kinds.count = async e => countMovement(e.data, (await rawApi(`/items/ingredient_movements?limit=-1&filter[ingredient_id][_eq]=${encodeURIComponent(e.data.ingredientId)}&fields=quantity`))
  .reduce((a, m) => a + Number(m.quantity), 0), Offline.fmtTime, new Date().toISOString());
function logout(why) { store.removeItem('at'); store.removeItem('rt'); sessionStorage.clear(); tok = rt = me = null; resetSell(); Offline.wipe().catch(() => {}); start(typeof why === 'string' ? why : ''); } // the queue of offline changes stays

// ---------- table config ----------
const LANGS = ['en', 'fr', 'lt'], LANG_NAMES = { en: 'English', fr: 'French', lt: 'Lithuanian' };
// A field marked i18n becomes one input per language; the language picker shows one at a time.
const expand = fields => fields.flatMap(fl => fl.i18n ? LANGS.map(lang => ({ ...fl, k: fl.i18n + lang, lang, i18n: null })) : [fl]);
// f(key, type, extras): types text (default) | area | n | d | dt | b | sel (opts, required) | ref (ref:[table,valueKey,labelKey], num) | supplier
const f = (k, t = 'text', o = {}) => ({ k, t, ...o });
const sel = (k, opts, o) => f(k, 'sel', { opts, ...o });
const skuRef = f('sku', 'ref', { ref: ['skus', 'sku', 'sku'], l: 'sku' });
// dropdown over the ingredients table; default shows ingredients only, {} shows everything (purchases)
const ingRef = (k, l, filter = { kind: 'ingredient' }, blank = '') => f(k, 'ref', { ref: ['ingredients', 'id', 'name'], num: true, l, filter, blank });
const containerRef = f('jar_ingredient_id', 'ref', { ref: ['ingredients', 'id', 'name'], num: true, l: 'container type', filter: { kind: 'packaging', packaging_kind: ['container', 'resealable bag', 'cup'] } });
const labelRef = (k, l, blank) => f(k, 'ref', { ref: ['ingredients', 'id', 'name'], num: true, l, filter: { kind: 'packaging', packaging_kind: 'label' }, blank });
// the stock figure goes right after the name
async function withStock(rows) {
  const st = Object.fromEntries((await view('ingredient_stock')).map(s => [s.id, s]));
  rows.forEach(r => { const s = st[r.id], { id, name, ...rest } = r;
    Object.keys(r).forEach(k => delete r[k]); Object.assign(r, { id, name, in_stock: '' }, rest);
    if (r.pack_size != null && r.pack_unit) r.pack_size = `${fmt(r.pack_size)} ${r.pack_unit}`;
    r.in_stock = s ? amt(s.on_hand_base, s.unit) + (s.is_low ? ' · low' : '') : ''; });
}
// A contact row shows what its type needs: the right keyboard and link, and a file box for catalogues.
function contactRow([type, , value, file]) {
  const link = h('a', { class: 'btn', target: '_blank', rel: 'noopener noreferrer' }, 'Open ↗');
  const sync = () => {
    const t = type.value, v = value.value.trim();
    value.type = t === 'email' ? 'email' : t === 'phone' ? 'tel' : 'text';
    value.placeholder = { website: 'web address', email: 'email address', phone: 'phone number', catalogue: 'link to the catalogue, or upload it', address: 'address' }[t] || '';
    const to = !v ? '' : t === 'email' ? 'mailto:' + v : t === 'phone' ? 'tel:' + v.replace(/[^+\d]/g, '') : t === 'address' ? '' : webUrl(v);
    link.hidden = !to; if (to) link.href = to;
    file.closest('label').hidden = !['catalogue', 'other'].includes(t) && !file.value;
  };
  type.addEventListener('input', sync); value.addEventListener('input', sync);
  value.after(link); sync();
}
async function supplierSummary(rows) {
  const [details, ings, buys] = await Promise.all([api('/items/supplier_details?limit=-1&sort=id&fields=supplier_id,type,value'),
    api('/items/ingredients?limit=-1&fields=supplier'), api('/items/purchases?limit=-1&fields=supplier')]);
  rows.forEach(r => {
    r.contact = details.filter(d => d.supplier_id === r.id && d.value).map(d => d.value).join(' · ');
    r.main_supplier_of = ings.filter(i => i.supplier === r.name).length;
    r.purchases = buys.filter(p => p.supplier === r.name).length;
  });
}
async function supplierInUse({ name }) {
  const q = `limit=1&fields=id&filter[supplier][_eq]=${encodeURIComponent(name)}`;
  const used = (await Promise.all([api(`/items/ingredients?${q}`), api(`/items/purchases?${q}`)])).some(r => r.length);
  return used ? `${name} is still the supplier of an ingredient, supply or purchase. Change those first.` : '';
}
// What is tied to a supplier: items it is the main supplier of or that were bought from it, and the purchases.
async function supplierLinks({ id, val }) {
  const el = h('div'), name = val('name');
  if (id === 'new') return { el, run: () => {} };
  const q = `filter[supplier][_eq]=${encodeURIComponent(name)}`;
  const [ings, buys] = await Promise.all([api('/items/ingredients?limit=-1&sort=name&fields=id,name,kind,supplier'),
    api(`/items/purchases?limit=-1&sort=-purchased_on,-id&${q}&fields=id,purchased_on,description,total,shipping_fee`)]);
  const lines = buys.length ? await api(`/items/purchase_lines?limit=-1&fields=ingredient_id&filter[purchase_id][_in]=${buys.map(p => p.id).join(',')}`) : [];
  await purchaseTotals(buys);
  const bought = new Set(lines.map(l => l.ingredient_id)), items = ings.filter(i => i.supplier === name || bought.has(i.id));
  el.append(h('h3', {}, `Ingredients and supplies (${items.length})`), items.length ? h('ul', {}, items.map(i => h('li', {},
    h('a', { href: `#/${i.kind === 'packaging' ? 'supplies' : 'ingredients'}/${i.id}` }, `${i.name} ↗`), i.supplier === name ? ' · main supplier' : '')))
    : h('p', { class: 'muted' }, 'None yet.'),
    h('h3', {}, `Purchases (${buys.length})`, buys.length ? h('small', {}, ` total spent ${eur.format(sumTotals(buys))}`) : ''),
    table(buys.map(p => { const row = { id: p.id, purchased_on: p.purchased_on, description: p.description, total: p.total };
      if (p._computed) Object.defineProperty(row, '_computed', { value: p._computed }); return row; }), r => `#/purchases/${r.id}`));
  return { el, run: () => {} };
}
// optional VAT on a bought item: prices are typed without it; unticked = none
const vatField = f('vat_pct', 'vat', { l: 'VAT', num: true });
const VAT_DEFAULT = 20;
const withVat = (amount, pct) => Number(amount) * (100 + (Number(pct) || 0)) / 100;
const STATUS = ['live', 'draft', 'discontinued']; // discontinued: no longer made; sold off while stock lasts

// A SKU's recipe: a link to it, or a button that starts one with the SKU filled in.
function recipeLink(sku, has) {
  const to = has ? `#/recipes/${encodeURIComponent(sku)}` : `#/recipes/new?sku=${encodeURIComponent(sku)}`;
  return has ? h('a', { href: to, onclick: e => e.stopPropagation() }, 'Recipe ↗')
    : h('button', { type: 'button', onclick: e => { e.stopPropagation(); location.hash = to; } }, '+ Create recipe');
}
const recipeSkus = async () => new Set((await api('/items/recipes?limit=-1&fields=sku')).map(r => r.sku));
async function productSkus(id) {
  const rows = await api(`/items/skus?limit=-1&sort=sku&fields=sku,size_value,size_unit,price,status&filter[product_id][_eq]=${encodeURIComponent(id)}`);
  await TABLES.skus.enrich(rows); // the recipe column
  return [h('h3', {}, 'SKUs'), table(rows, r => `#/skus/${encodeURIComponent(r.sku)}`, { codes: ['sku'] }),
    h('p', {}, h('button', { type: 'button', onclick: () => { location.hash = `#/skus/new?product_id=${encodeURIComponent(id)}`; } }, '+ Add SKU'))];
}

// The sales this SKU is on, newest first, with where each was sold. Gifts are not sales lines, so they are not here.
async function skuSales(sku) {
  const [lines, sales] = await Promise.all([view('sale_line_totals'), api('/items/sales?limit=-1&fields=sale_id,channel,pending')]).catch(() => []);
  if (!lines) return h('p', { class: 'muted' }, 'Sales of this SKU need a connection.');
  const of = Object.fromEntries(sales.map(s => [s.sale_id, s]));
  const rows = lines.filter(l => l.sku === sku).sort((a, b) => new Date(b.sold_at) - new Date(a.sold_at) || b.id - a.id)
    .map(l => ({ sale_id: l.sale_id, sold_at: l.sold_at, channel: of[l.sale_id]?.channel, quantity: l.quantity, total: l.line_total, status: of[l.sale_id]?.pending ? 'pending order' : '' }));
  const sold = rows.filter(r => !r.status).reduce((a, r) => a + Number(r.quantity), 0);
  return section('Sales of this SKU', rows.length ? table(rows, r => `#/sales/${encodeURIComponent(r.sale_id)}`) : h('p', { class: 'muted' }, 'Not sold yet.'),
    { open: rows.length <= 10, head: h('h3', {}, `Sales of this SKU (${sold} sold)`) });
}

// a yes/no column of a list, shown as a word only when it needs attention
const statusColumn = (rows, key, flagged, word) => rows.forEach(r => { const s = r[key] === flagged ? word : ''; delete r[key]; r.status = s; });
const TABLES = {
  sales: { // read-only here: sales are made and changed in Sell, so there is one set of rules and one log
    title: 'Sales', pk: 'sale_id', sort: '-sold_at', totals: true, newHref: '#/sell', page: id => salePage(id),
    list: ['sale_id', 'sold_at', 'channel', 'discount_pct', 'notes', 'pending'],
    enrich: rows => statusColumn(rows, 'pending', true, 'pending order'),
  },
  purchases: {
    title: 'Purchases', pk: 'id', sort: '-id',
    list: ['id', 'purchased_on', 'supplier', 'description', 'total', 'shipping_fee', 'received'], hide: ['shipping_fee'],
    enrich: async rows => { await purchaseTotals(rows); statusColumn(rows, 'received', false, 'pending'); }, live: purchaseLive, // a blank total shows the sum of its parts, in grey
    period: 'purchased_on', // the list filters by this date and adds up what is shown
    fields: [f('purchased_on', 'd'), f('supplier', 'supplier'), f('description'), f('received', 'b', { hint: 'tick when it has arrived (at once for instant things): only then is it in stock' }), f('total', 'n', { unit: '€', hint: 'leave blank to use the sum of the lines, extras and shipping' }),
      f('shipping_fee', 'n', { unit: '€', hint: 'optional' }), f('invoice_url', 'text', { l: 'invoice link', openUrl: true, hint: 'optional' }), f('invoice_file', 'file', { l: 'invoice file', hint: 'optional: PDF or photo' })],
    deleteWarn: 'The ingredients it added leave the stock again. Ingredient prices stay as they are.',
    kids: [
      { table: 'purchase_lines', fk: 'purchase_id', title: 'Ingredients and supplies', add: '+ Add Ingredient or Supply', prefill: true,
        fields: [{ ...ingRef('ingredient_id', 'item', {}), groups: { ingredient: 'Ingredients', packaging: 'Supplies' } }, f('packs', 'n', { l: 'packs bought' }), f('pack_size', 'n', { hint: 'size of one pack' }),
          sel('pack_unit', ['kg', 'g', 'l', 'ml', 'unit']), f('pack_price', 'n', { l: 'price per pack', unit: '€' }), vatField] },
      { table: 'purchase_extras', fk: 'purchase_id', title: 'Other items', add: '+ Add Non-Ingredient Line', need: 0,
        fields: [f('description', 'text', { l: 'what was bought', hint: 'e.g. website domain, cups' }), f('amount', 'n', { unit: '€' }), vatField] }],
  },
  adjustments: {
    title: 'Adjustments', pk: 'id', sort: '-adjusted_at', newHref: '#/stock?do=adjust',
    list: ['id', 'adjusted_at', 'sku', 'quantity_change', 'reason'],
    fields: [f('adjusted_at', 'dt'), skuRef, f('quantity_change', 'n', { hint: 'negative = out (gift, breakage)' }), f('reason', 'area')],
    defaults: () => ({ adjusted_at: new Date().toISOString() }),
  },
  recipes: {
    title: 'Recipes', pk: 'sku', sort: 'sku', newOnly: true, // a new one is offered only the keys that have none yet
    intro: h('a', { href: '#/costs' }, 'Costs and margin per unit ↗'),
    list: ['sku', 'units_per_batch', 'labour_minutes_per_batch', 'labels_per_unit'],
    fields: [skuRef, f('units_per_batch', 'n', { l: 'units per batch', hint: 'a unit is a jar or a pack' }), containerRef,
      f('lid_ingredient_id', 'ref', { ref: ['ingredients', 'id', 'name'], num: true, l: 'lid (optional)', filter: { kind: 'packaging', packaging_kind: 'lid' }, blank: 'no separate lid',
        hint: 'only if bought separately from the container; add it under Supplies as type "lid"' }),
      labelRef('label_ingredient_id', 'label type', 'category default'),
      f('labels_per_unit', 'n', { l: 'labels per unit' }), f('labour_minutes_per_batch', 'n'), f('notes', 'area', { l: 'notes for making' })],
    live: recipeLive, // the ingredients themselves belong to the product
  },
  stock_batches: {
    title: 'Batches', pk: 'id', sort: '-made_at,-id', newHref: '#/plans?do=make',
    list: ['id', 'sku', 'made_at', 'quantity', 'batch_ref', 'notes'],
    fields: [skuRef, f('made_at', 'dt'), f('quantity', 'n', { hint: 'does not change the ingredients that were taken out' }), f('batch_ref'), f('notes', 'area')],
    defaults: () => ({ made_at: new Date().toISOString() }),
    deleteWarn: 'The units leave the stock. Ingredients the batch already took out are not put back.',
    panelAfter: true, panel: id => batchRecipe(id),
  },
  skus: {
    title: 'SKUs', pk: 'sku', sort: 'sku', panelAfter: true,
    enrich: async rows => { const have = await recipeSkus(); rows.forEach(r => { r.recipe = recipeLink(r.sku, have.has(r.sku)); }); },
    panel: async sku => [h('p', {}, recipeLink(sku, (await recipeSkus()).has(sku))), await skuSales(sku),
      await picturePanel((await api('/items/skus/' + encodeURIComponent(sku) + '?fields=product_id')).product_id, sku)],
    list: ['sku', 'product_id', 'size_value', 'size_unit', 'price', 'status'],
    fields: [f('sku'), f('product_id', 'ref', { ref: ['products', 'id', 'id'] }), f('size_value', 'n'), sel('size_unit', ['ml', 'g', 'unit']),
      f('price', 'n', { unit: '€' }), sel('status', STATUS), f('low_stock_at', 'n'),
      { ...ingRef('takes_ingredient_id', 'made to order from', { kind: 'ingredient' }, 'no: it is kept in stock'), hint: 'for a drink sold by the cup: the blend of the whole recipe (create it on the product’s page)' },
      f('takes_amount', 'n', { l: 'amount per unit sold', when: 'takes_ingredient_id', hint: 'in g or ml, e.g. 4.2 (grams of blend in one 300 ml cup). The size above is the drink’s; the cup is the container on its recipe' })],
    defaults: () => ({ currency: '€', status: 'draft', low_stock_at: 3 }),
  },
  products: {
    title: 'Products', pk: 'id', sort: 'sort_order,id', order: 'sort_order', panelAfter: true, panel: async id => [await productSkus(id), await productBlend(id), await picturePanel(id)],
    intro: h('a', { href: '#/skus' }, 'All SKUs →'),
    list: ['id', 'category_id', 'status', 'sort_order'], enrich: productNames,
    fields: [f('id'), f('category_id', 'ref', { ref: ['categories', 'id', 'id'] }), sel('status', STATUS), f('on_website', 'b', { l: 'show on the website', hint: 'draft products never show' })],
    defaults: () => ({ status: 'draft', on_website: true }), recipe: productRecipe,
    kids: [
      { table: 'product_translations', fk: 'product_id', title: 'Translations', tabs: 'lang', langs: ['en', 'fr', 'lt'],
        fields: [f('name'), f('tagline', 'text', { hint: 'one line under the name on the website' }), f('tags', 'text', { hint: 'small labels, separated by commas' }), f('short_description', 'area'), f('full_description', 'area'),
          f('usage', 'area', { l: 'the ritual', hint: 'how to take it, shown as a box on the product page' }), f('benefits', 'area'), f('storage', 'area'), f('cautions', 'area', { hint: 'shown at the very bottom of the product page' }), f('seo_title'), f('seo_description', 'area'), f('slug', 'text', { l: 'web address', hint: 'empty = made from the name' })] },
      // what the website prints under Ingredients; separate from the recipe, so it can differ from it
      { table: 'product_label_ingredients', fk: 'product_id', title: 'Label ingredients (shown on the website)', order: 'position', sort: 'position', add: '+ Add Ingredient',
        fields: [ingRef('ingredient_id', 'ingredient')], tool: (kid, box, recipe) => copyFromRecipe(kid, box, recipe) },
    ],
  },
  // ingredients and supplies are two screens over one table, told apart by kind
  ingredients: {
    title: 'Ingredients', pk: 'id', sort: 'name', panel: async id => [await blendPanel(id), await ingredientUse(id), await ingredientStock(id)], measure: true,
    intro: 'In stock = bought on purchases − used in batches ± stock counts. Open an ingredient to see where its figure comes from, or to enter a count.',
    where: { kind: 'ingredient' }, fixed: { kind: 'ingredient' },
    list: ['id', 'name', 'supplier', 'pack_size', 'pack_unit', 'pack_price'], hide: ['id', 'pack_unit'],
    enrich: withStock,
    fields: [f('name'), f('organic', 'b'), f('supplier', 'supplier'), f('pack_size', 'n', { hint: 'one pack as you buy it, not your stock' }), sel('pack_unit', ['kg', 'g', 'l', 'ml', 'unit']),
      f('pack_price', 'n', { unit: '€', hint: 'price of one pack, with VAT and its share of the purchase’s shipping' }), f('restock_at', 'n', { l: 'warn below', hint: 'in g, ml or units; blank = when less than one batch is left' }), f('ordered_as_needed', 'b', { l: 'ordered as needed', hint: 'never warn that it is low (labels printed to order)' }),
      f('blend_product_id', 'ref', { ref: ['products', 'id', 'id'], l: 'blend mixed from the recipe of', blank: 'not a blend',
        hint: 'for a blend you mix yourself (in g): Make blend on this page takes that product’s ingredients out and adds the grams mixed' }),
      f('link', 'text', { openUrl: true }), f('notes', 'area')],
    kids: [{ table: 'ingredient_translations', fk: 'ingredient_id', title: 'Display names on the label', tabs: 'lang',
      fields: [f('name', 'text', { l: 'display name' })] }],
  },
  supplies: {
    title: 'Supplies', collection: 'ingredients', pk: 'id', sort: 'name', panel: ingredientStock,
    intro: 'Containers, lids, labels, tester spoons, cups and anything else counted in units. Open one to see its stock or to enter a count.',
    where: { kind: 'packaging' }, fixed: { kind: 'packaging', pack_unit: 'unit' }, defaults: () => ({ packaging_kind: 'other' }),
    list: ['id', 'name', 'packaging_kind', 'supplier', 'pack_size', 'pack_price'], hide: ['id'],
    enrich: async rows => { await withStock(rows); rows.forEach(r => { r.type = r.packaging_kind; delete r.packaging_kind; r.units_per_pack = r.pack_size; delete r.pack_size; const p = r.pack_price; delete r.pack_price; r.pack_price = p; }); },
    fields: [f('name'), sel('packaging_kind', ['container', 'label', 'lid', 'cup', 'tester', 'miscellaneous', 'resealable bag', 'other'], { l: 'type' }),
      f('supplier', 'supplier'), f('pack_size', 'n', { l: 'units per pack', hint: 'how many come in one pack, not your stock' }),
      f('pack_price', 'n', { l: 'price per pack', unit: '€', hint: 'with VAT and its share of the purchase’s shipping' }), f('restock_at', 'n', { l: 'warn below', hint: 'in g, ml or units; blank = when less than one batch is left' }), f('ordered_as_needed', 'b', { l: 'ordered as needed', hint: 'never warn that it is low (labels printed to order)' }), f('link', 'text', { openUrl: true }), f('notes', 'area')],
  },
  suppliers: {
    title: 'Suppliers', pk: 'id', sort: 'name', list: ['id', 'name'], hide: ['id'], enrich: supplierSummary,
    intro: 'Open a supplier for its contacts and files, what you buy from it, and its purchases.',
    deleteWarn: 'Only possible when no ingredient, supply or purchase uses it.',
    fields: [f('name'), f('notes', 'area')],
    kids: [{ table: 'supplier_details', fk: 'supplier_id', title: 'Contact and files', add: '+ Add', setup: contactRow,
      fields: [sel('type', ['website', 'email', 'phone', 'catalogue', 'address', 'other'], { required: true }), f('label', 'text', { hint: 'optional' }),
        f('value', 'text', { l: 'details' }), f('file', 'file')] }],
    live: supplierLinks,
    blocked: supplierInUse, // the database refuses too, but only an admin would see why
  },
  categories: {
    title: 'Categories', pk: 'id', sort: 'sort_order,id', order: 'sort_order',
    list: ['id', 'status', 'sort_order'], enrich: categoryNames,
    fields: [f('id'), sel('status', ['live', 'internal', 'draft'], { hint: 'live: on the website and in Sell. internal: in Sell only, with one-off items (Market). draft: neither' }),
      labelRef('label_ingredient_id', 'default label', 'none')],
    defaults: () => ({ status: 'live' }),
    kids: [{ table: 'category_translations', fk: 'category_id', title: 'Name', tabs: 'lang', fields: [f('name')] }],
  },
  settings: {
    title: 'Settings', pk: 'key', sort: 'key',
    list: ['key', 'value'], fields: [f('key'), f('value', 'n', { unit: '€' })],
  },
};
// Settings list, plus the button that recalculates batch materials after a recipe is corrected
async function settingsPage() {
  const rebuild = async () => {
    if (!confirm('Recalculate what every batch made from a recipe used, from the current recipes? Purchases and stock counts are not changed.')) return;
    try { const r = await api('/saulaya/rebuild-batches', { method: 'POST', body: {} });
      note(`Recalculated ${r.rebuilt} batches${r.kept ? `; ${r.kept} kept as they were (incomplete recipe)` : ''}${r.planned ? `; ${r.planned} made from a plan left as planned` : ''}`); }
    catch (e) { note(e.message, true); }
  };
  const pattern = h('input', { type: 'text', maxlength: 60, value: (await api('/saulaya/batch-ref-pattern')).pattern });
  const refForm = h('form', { class: 'card', onsubmit: async ev => {
    ev.preventDefault();
    try { await api('/saulaya/batch-ref-pattern', { method: 'PUT', body: { pattern: pattern.value } }); note('Batch ref pattern saved'); }
    catch (e) { note(e.message, true); }
  } }, h('h3', {}, 'Batch ref pattern'),
    fieldRow({ l: 'Pattern', hint: '{yyyy} {yy} {mm} {dd} are the date, {n} the batch’s place in the plan. Offered at Mark as made and on labels. Empty offers nothing. Label artwork’s sample text must contain every character.' }, pattern),
    h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'submit' }, 'Save')));
  return [await listPage(TABLES.settings, 'settings'), refForm,
    h('div', { class: 'card' }, h('h3', {}, 'Recalculate batch materials'),
      h('p', { class: 'muted' }, 'Sets what every batch made from a recipe used (ingredients, jars, labels, lids) from the recipes as they are now. Added stock is left alone. Use it after correcting a recipe, instead of asking for a database change. Batches marked as made from a plan keep what the plan said. Purchases and stock counts are not changed.'),
      h('div', { class: 'actions' }, h('button', { type: 'button', onclick: rebuild }, 'Recalculate from batches')))];
}
const NAV = [
  ['Day to day', [['overview', 'Overview'], ['sell', 'Sell'], ['stock', 'Stock'], ['plans', 'Batches'], ['purchases', 'Purchases'], ['report', 'Report']]],
  ['Making', [['recipes', 'Recipes'], ['ingredients', 'Ingredients'], ['library', 'Library'], ['supplies', 'Supplies'], ['suppliers', 'Suppliers'], ['costs', 'Costs']]],
  ['Catalogue', [['products', 'Products'], ['categories', 'Categories']]],
  ['Website', [['web/pages', 'Website']]],
  ['Admin', [['users', 'Users'], ['history', 'History'], ['settings', 'Settings']]]];
// Admin and editor see every page. This only hides things: the API refuses what a role may not do.
const ACCESS = { analyst: ['overview', 'report', 'stock'], clerk: ['sell'], maker: ['plans', 'stock'] };
const canOpen = p => p === 'plugins' ? pluginsOpen() : p === 'history' ? me.role === 'admin' : me.role === 'admin' || me.role === 'editor' || (ACCESS[me.role] || []).includes(p);
const isEditor = () => me.role === 'admin' || me.role === 'editor';
const landing = () => ({ clerk: 'sell', maker: 'plans' })[me.role] || 'overview';

// ---------- form fields ----------
let refCache = {};
const refKey = fl => fl.ref[0] + JSON.stringify(fl.filter || {}) + (fl.groups ? ' grouped' : '');
async function loadRefs(fields) {
  if (fields.some(x => x.t === 'supplier') && !refCache.suppliers) refCache.suppliers = await api('/items/suppliers?limit=-1&sort=name&fields=id,name');
  for (const fl of fields.filter(x => x.t === 'ref')) {
    const [t, val, lab] = fl.ref;
    const q = Object.entries(fl.filter || {}).map(([c, v]) => Array.isArray(v) ? `&filter[${c}][_in]=${v.map(encodeURIComponent).join(',')}` // several values
      : `&filter[${c}][${v === null ? '_null' : '_eq'}]=${v === null ? 'true' : encodeURIComponent(v)}`).join('');
    if (!refCache[refKey(fl)]) refCache[refKey(fl)] = await api(`/items/${t}?limit=-1&sort=${lab}&fields=${val},${lab}${fl.groups ? ',kind' : ''}${q}`);
  }
}
function fieldInput(fl, v, ro) {
  let el;
  const blank = h('option', { value: '' }, fl.blank || '');
  switch (fl.t) {
    case 'area': el = h('textarea', { rows: 3 }, v ?? ''); break;
    case 'b': el = h('input', { type: 'checkbox', checked: !!v }); break;
    case 'sel': el = h('select', {}, fl.required ? '' : blank, fl.opts.map(o => h('option', { value: o, selected: o === v }, o))); break;
    case 'supplier': el = supplierBox(v); break;
    case 'ref': { const [t, val, lab] = fl.ref;
      const text = o => String(lab === val ? nameOf(t, o[val]) : o[lab]); // a code as label: show the name, and sort by it
      const options = list => (lab === val ? [...list].sort((a, b) => text(a).localeCompare(text(b))) : list).map(o => h('option', { value: o[val], selected: String(o[val]) === String(v) }, text(o)));
      el = h('select', {}, blank, fl.groups ? Object.entries(fl.groups).map(([kind, label]) => h('optgroup', { label }, options(refCache[refKey(fl)].filter(o => o.kind === kind))))
        : options(refCache[refKey(fl)])); break; }
    case 'file': el = fileBox(v); break;
    case 'vat': el = vatBox(v); break;
    case 'n': el = h('input', { type: 'number', step: 'any', value: v ?? '' }); break;
    case 'd': el = h('input', { type: 'date', value: v ?? '' }); break;
    case 'dt': el = h('input', { type: 'datetime-local', value: toLocal(v) }); break;
    default: el = h('input', { type: 'text', value: v ?? '' });
  }
  el.disabled = !!ro;
  return el;
}
// A tick box and a percentage that read as one field: the value is '' when unticked.
function vatBox(v) {
  const on = h('input', { type: 'checkbox', title: 'Add VAT to this price' });
  const pct = h('input', { type: 'number', step: 'any', min: 0, max: 100, 'aria-label': 'VAT percentage' });
  const el = h('div', { class: 'vatbox' }, on, h('span', {}, '+ VAT'), pct, h('span', {}, '%'));
  const show = () => { pct.disabled = !on.checked; };
  Object.defineProperty(el, 'value', { get: () => on.checked ? pct.value : '',
    set: x => { on.checked = x !== '' && x != null; pct.value = on.checked ? Number(x) : VAT_DEFAULT; show(); } });
  on.addEventListener('input', show);
  el.value = v;
  return el;
}
// Pick a supplier, or "+ New supplier" and type its name: saving creates it (a database trigger). The value is the name.
function supplierBox(v) {
  const NEW = '\u0000new', known = refCache.suppliers;
  const pick = h('select', { 'aria-label': 'Supplier' }, h('option', { value: '' }, ''), known.map(s => h('option', { value: s.name }, s.name)),
    v && !known.some(s => s.name === v) ? h('option', { value: v }, v) : '', h('option', { value: NEW }, '+ New supplier'));
  const name = h('input', { type: 'text', placeholder: 'new supplier’s name', 'aria-label': 'New supplier name' });
  const open = h('a', { class: 'btn', onclick: e => { if (el.closest('form')?.dataset.dirty && !confirm('You have unsaved changes. Leave without saving?')) e.preventDefault(); } }, 'Open ↗');
  const el = h('div', { class: 'supplierbox' }, pick, open, name);
  const show = () => { const fresh = pick.value === NEW, s = known.find(x => x.name === pick.value);
    name.hidden = !fresh; name.required = fresh; open.hidden = !s; if (s) open.href = `#/suppliers/${s.id}`; };
  Object.defineProperty(el, 'value', { get: () => pick.value === NEW ? name.value.trim() : pick.value, set: x => { pick.value = x ?? ''; show(); } });
  pick.addEventListener('input', () => { show(); if (pick.value === NEW) name.focus(); });
  pick.value = v ?? ''; show();
  return el;
}
// An uploaded file (Directus /files): the box holds the file's id as its value, so it reads like any field.
function fileBox(id) {
  const el = h('div', { class: 'filebox' }), info = h('span', { class: 'muted' });
  const pick = h('input', { type: 'file', accept: 'application/pdf,image/*' });
  const open = h('button', { type: 'button', onclick: async () => {
    const w = window.open('', '_blank'); // opened first so the browser does not block it
    try {
      const r = await authFetch(`${API}/assets/${el.value}`);
      if (!r.ok) throw new Error('Could not open the file');
      w.location = URL.createObjectURL(await r.blob());
    } catch (e) { w.close(); note(e.message, true); }
  } }, 'Open ↗');
  const clear = h('button', { type: 'button', onclick: () => { el.value = ''; sync(); el.dispatchEvent(new Event('input', { bubbles: true })); } }, 'Remove');
  const sync = () => { info.textContent = el.value ? 'File attached' : 'No file'; open.hidden = clear.hidden = !el.value; };
  pick.addEventListener('change', async () => {
    if (!pick.files[0]) return;
    const fd = new FormData(); fd.append('file', pick.files[0]);
    try {
      const r = await authFetch(API + '/files', { method: 'POST', body: fd });
      if (!r.ok) throw new Error('Upload failed');
      el.value = (await r.json()).data.id; sync(); el.dispatchEvent(new Event('input', { bubbles: true }));
    } catch (e) { note(e.message, true); }
    pick.value = '';
  });
  el.value = id ?? ''; el.append(info, open, clear, pick); sync();
  return el;
}
function readField(fl, el) {
  if (fl.t === 'b') return el.checked;
  if (el.value === '') return null;
  if (fl.t === 'n' || fl.num) return Number(el.value);
  if (fl.t === 'dt') return new Date(el.value).toISOString();
  return el.value;
}
function urlButton(el) {
  const a = h('a', { class: 'btn', target: '_blank', rel: 'noopener noreferrer', title: 'Open this link in a new tab' }, 'Open ↗');
  const set = () => {
    const full = webUrl(el.value);
    a.hidden = !full; if (full) a.href = full;
  };
  el.addEventListener('input', set); set();
  return h('div', { class: 'withbtn' }, el, a);
}
// Every notes field: a title with an arrow, open only when something is already in it. filled: for text that is not an input.
const noteFold = (fl, el) => {
  const title = fl.l || lbl(fl.k);
  el.setAttribute('aria-label', title);
  return h('details', { class: 'f wide fold', open: !!(fl.filled ?? el.value), 'data-lang': fl.lang },
    h('summary', {}, title), el, fl.hint ? h('small', {}, fl.hint) : '');
};
const fieldRow = (fl, el) => fl.k === 'notes' ? noteFold(fl, el) : h('label', { class: 'f' + (fl.t === 'area' ? ' wide' : ''), 'data-lang': fl.lang },
  h('span', {}, fl.l || lbl(fl.k)), fl.unit ? h('div', { class: 'suffix' }, el, h('i', {}, fl.unit)) : fl.openUrl ? urlButton(el) : el,
  fl.hint ? h('small', {}, fl.hint) : '');

// ---------- generic table ----------
// A read-only table that is one card per row on a phone: each cell takes its column's heading as its label.
function asCards(wrap) {
  const heads = [...wrap.querySelectorAll('thead th')].map(th => th.textContent);
  wrap.querySelectorAll('tbody tr').forEach(tr => { let col = 0; for (const td of tr.children) { td.dataset.label = heads[col] || ''; col += td.colSpan; } });
  wrap.classList.add('cards');
  return wrap;
}
// Click a header to sort, click again to flip. Sorting reorders the existing rows, so row state survives.
const sortKey = v => v instanceof Node ? v.textContent : v == null || v === '' ? null : typeof v === 'number' ? v : typeof v === 'boolean' ? +v
  : Array.isArray(v) ? v.join(', ').toLowerCase() : /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : String(v).toLowerCase();
const compare = (a, b) => typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true });

// own: columns the row itself opens, so they stay unlinked. codes: columns that keep the code. wrap: long text, shown whole.
// links: { column: row => [page, id] } for columns that are not named above.
function table(rows, href, { hide = [], drag = false, own = [], links = {}, codes = [], wrap: wraps = [] } = {}) {
  if (!rows.length) return h('p', { class: 'muted' }, 'Nothing here yet.');
  const cols = Object.keys(rows[0]).filter(c => !hide.includes(c));
  let col = null, dir = 1;
  const num = Object.fromEntries(cols.map(c => [c, rows.some(r => isNum(r[c]))]));
  const ths = cols.map(c => h('th', { class: 'sort' + (num[c] ? ' num' : ''), title: 'Click to sort', onclick: () => sortBy(c) }, lbl(c), h('i', {})));
  const shown = (c, r) => COLUMN_PAGE[c] && !codes.includes(c) && r[c] ? nameOf(COLUMN_PAGE[c], r[c]) : cell(c, r[c], r);
  const linked = (c, r) => {
    const to = links[c]?.(r) ?? (COLUMN_PAGE[c] && !own.includes(c) ? [COLUMN_PAGE[c], r[c]] : null);
    return to && r[c] ? linkTo(to[0], to[1], shown(c, r)) : shown(c, r);
  };
  const body = h('tbody', {}, rows.map((r, i) => {
    const tr = h('tr', href ? { class: 'click', onclick: () => { location.hash = href(r); } } : {},
      drag ? h('td', { class: 'grip', title: 'Drag to reorder', onclick: e => e.stopPropagation() }, '⋮⋮') : '',
      cols.map(c => h('td', { class: (num[c] ? 'num' : '') + ((MONEY.has(c) || PCT.has(c)) && Number(r[c]) < 0 ? ' neg' : '') + (r._computed?.has(c) ? ' calc' : '') + (wraps.includes(c) ? ' wrap' : ''), title: r[c] instanceof Node ? null : cell(c, r[c], r) }, linked(c, r))));
    tr._row = r; tr._i = i;
    return tr;
  }));
  function sortBy(c) { // null = back to the original (manual) order
    if (c === null) col = null; else { dir = col === c ? -dir : 1; col = c; }
    body.append(...[...body.children].sort((x, y) => {
      if (col === null) return x._i - y._i;
      const a = sortKey(COLUMN_PAGE[col] ? shown(col, x._row) : x._row[col]), b = sortKey(COLUMN_PAGE[col] ? shown(col, y._row) : y._row[col]);
      if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1; // blanks last, either direction
      return dir * compare(a, b);
    }));
    ths.forEach((th, i) => { th.lastChild.textContent = cols[i] === col ? (dir > 0 ? ' ▲' : ' ▼') : ''; });
    wrap.dispatchEvent(new CustomEvent('sorted', { detail: col !== null }));
  }
  const first = drag ? h('th', { class: 'sort', title: 'Back to manual order', onclick: () => sortBy(null) }) : '';
  const wrap = asCards(h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, first, ths)), body)));
  return wrap;
}
const view = name => api('/saulaya/view/' + name);

// ---------- pages ----------
async function productNames(rows) {
  const en = Object.fromEntries((await api('/items/product_translations?limit=-1&filter[lang][_eq]=en&fields=product_id,name'))
    .map(t => [t.product_id, t.name]));
  rows.forEach(r => { const { id, ...rest } = r; Object.keys(r).forEach(k => delete r[k]); Object.assign(r, { id, name: en[id] ?? '' }, rest); });
}
async function categoryNames(rows) {
  const en = Object.fromEntries((await api('/items/category_translations?limit=-1&filter[lang][_eq]=en&fields=category_id,name'))
    .map(t => [t.category_id, t.name]));
  rows.forEach(r => { r.name = en[r.id] ?? ''; });
}
// the request a list page makes; the offline layer fetches the same ones in the background so the lists are there without opening them
function listUrl(cfg, table_) {
  const where = Object.entries(cfg.where || {}).map(([k, v]) => `&filter[${k}][_eq]=${v}`).join('');
  return `/items/${cfg.collection || table_}?limit=-1&sort=${cfg.sort}&fields=${cfg.list.join(',')}${where}`;
}
async function listPage(cfg, table_) {
  const coll = cfg.collection || table_; // table_ is the page, coll the API collection
  const rows = await api(listUrl(cfg, table_)); // every row: the filter and totals must see them all
  if (cfg.enrich) await cfg.enrich(rows);
  if (cfg.totals) {
    const sums = {};
    for (const l of await view('sale_line_totals')) sums[l.sale_id] = (sums[l.sale_id] || 0) + Number(l.line_total);
    rows.forEach(r => { r.total = Math.round((sums[r.sale_id] || 0) * 100) / 100; });
  }
  const body = table(rows, r => `#/${table_}/${encodeURIComponent(r[cfg.pk])}`, { hide: [...(cfg.order ? [cfg.order] : []), ...(cfg.hide || [])], drag: !!cfg.order, own: [cfg.pk], codes: table_ === 'skus' ? ['sku'] : [] });
  let sorter, sorted = false, filtered = false;
  const syncSorter = () => sorter?.option('disabled', sorted || filtered);
  body.addEventListener('sorted', e => { sorted = e.detail; syncSorter(); });
  if (cfg.order && rows.length) {
    const pks = rows.map(r => String(r[cfg.pk])), was = Object.fromEntries(rows.map(r => [String(r[cfg.pk]), r[cfg.order]]));
    // each row remembers its key, so the new order can be read back from the DOM after a drop
    body.querySelectorAll('tbody tr').forEach((tr, i) => { tr.dataset.pk = pks[i]; });
    sorter = new Sortable(body.querySelector('tbody'), { handle: '.grip', animation: 150, onEnd: async () => {
      const ids = [...body.querySelectorAll('tbody tr')].map(tr => tr.dataset.pk);
      try {
        await Offline.group(`Reorder ${cfg.title.toLowerCase()}`, async () => {
          for (const [i, id] of ids.entries())
            if (was[id] !== i + 1) { await api(`/items/${coll}/${encodeURIComponent(id)}`, { method: 'PATCH', body: { [cfg.order]: i + 1 } }); was[id] = i + 1; }
        });
        note('Order saved');
      } catch (e) { note(e.message, true); route(); }
    } });
  }
  const search = h('input', { type: 'search', placeholder: 'Filter…', oninput: () => applyFilter() });
  const MEASURES = { weight: ['g', 'kg'], volume: ['ml', 'l'], unit: ['unit'] }; // by the unit each row is bought in
  const measure = cfg.measure ? h('select', { 'aria-label': 'Measured by', onchange: () => applyFilter() },
    [['', 'Any measure'], ['weight', 'By weight (g, kg)'], ['volume', 'By volume (ml, l)'], ['unit', 'By the unit']].map(([v, t]) => opt(v, t))) : '';
  const date = () => h('input', { type: 'date', oninput: () => { preset.value = 'custom'; applyFilter(); } });
  const from = date(), to = date(), totals = h('div', { class: 'stats' });
  const preset = h('select', { onchange: () => { if (preset.value === 'custom') return;
    [from.value, to.value] = preset.value === 'all' ? ['', ''] : presetRange(preset.value); applyFilter(); } },
    [['all', 'All time'], ['thismonth', 'This month'], ['lastmonth', 'Last month'], ['last30', 'Last 30 days'], ['thisyear', 'This year'], ['custom', 'Custom']].map(([v, t]) => opt(v, t)));
  function applyFilter() {
    const q = search.value.toLowerCase(), shown = [];
    body.querySelectorAll('tbody tr').forEach(tr => {
      tr.hidden = !(`${tr.textContent} ${Object.values(tr._row).filter(v => !(v instanceof Node)).join(' ')}`.toLowerCase().includes(q) && // the code behind a name too
         (!cfg.period || inPeriod(tr._row[cfg.period], from.value, to.value))
        && (!measure.value || MEASURES[measure.value].includes(tr._row.pack_unit)));
      if (!tr.hidden) shown.push(tr._row);
    });
    filtered = !!q || !!measure.value; syncSorter(); // reordering a filtered or sorted list would renumber the rows wrongly
    if (cfg.period) totals.replaceChildren(tile('Total spent', eur.format(sumTotals(shown)), 'strong'), tile('Purchases', shown.length));
  }
  if (cfg.period) applyFilter();
  return [h('div', { class: 'bar' }, h('h2', { style: 'margin:0' }, cfg.title), search, measure,
    h('button', { class: 'primary', onclick: () => { location.hash = cfg.newHref || `#/${table_}/new`; } }, '+ New')), cfg.intro ? h('p', { class: 'muted' }, cfg.intro) : '',
    cfg.period ? [h('div', { class: 'card period' }, fieldRow({ l: 'Period' }, preset), fieldRow({ l: 'From' }, from), fieldRow({ l: 'Until' }, to),
      h('a', { href: '#/report' }, 'Compare with sales in the Report ↗')), totals] : '', body];
}
// dates as YYYY-MM-DD; with a limit set, a row without a date is left out
const inPeriod = (d, from, to) => (!from && !to) || (!!d && (!from || d >= from) && (!to || d <= to));
const sumTotals = list => Math.round(list.reduce((a, r) => a + (Number(r.total) || 0), 0) * 100) / 100;

function copyFromRecipe(kid, box, recipe) {
  return h('button', { type: 'button', onclick: () => {
    const ids = labelOrder(recipe.lines());
    if (!ids.length) return note('The recipe has no ingredients yet', true);
    if (box.children.length && !confirm('Replace this list with the recipe’s ingredients?')) return;
    box.replaceChildren(...ids.map(id => kidRow(kid, { ingredient_id: id })));
    box.dispatchEvent(new Event('input', { bubbles: true })); // marks the form as changed
  } }, 'Copy from recipe');
}

// The product's ingredient recipe: read-only until "Edit recipe", saved with the page's Save button.
const RECIPE_KID = { table: 'product_recipe_lines', fk: 'product_id', link: 'ingredients', calc: true,
  fields: [ingRef('ingredient_id', 'ingredient'), f('amount', 'n', { l: 'reference amount', hint: 'any batch size' }), f('drops', 'n', { l: 'drops (20 = 1 ml)', hint: 'ml only' })] };
async function productRecipe(id, isNew) {
  await loadRefs(RECIPE_KID.fields);
  const where = `filter[product_id][_eq]=${encodeURIComponent(id)}`;
  const [lines, ings, product, skus, recipes] = await Promise.all([
    isNew ? [] : api(`/items/product_recipe_lines?limit=-1&${where}`), api('/items/ingredients?limit=-1&fields=id,pack_unit'),
    isNew ? { waste_pct: 5 } : api(`/items/products/${encodeURIComponent(id)}?fields=waste_pct`),
    isNew ? [] : api(`/items/skus?limit=-1&fields=sku&${where}`), api('/items/recipes?limit=-1&fields=sku')]);
  lines.sort((a, b) => b.amount - a.amount);
  const unit = Object.fromEntries(ings.map(i => [i.id, unitFamily(i.pack_unit)]));
  const total = lines.reduce((a, l) => a + Number(l.amount), 0), drops = lines.some(l => l.drops != null);
  const have = new Set(recipes.map(r => r.sku));

  const waste = h('input', { type: 'number', step: 'any', min: 0, max: 99, required: true, value: Number(product.waste_pct) });
  const box = h('div', {}, lines.map(l => kidRow(RECIPE_KID, l)));
  const editor = h('div', {}, h('div', { class: 'card' }, h('div', { class: 'grid' }, fieldRow({ k: 'waste', unit: '%', hint: 'added to each batch’s ingredients' }, waste))),
    h('div', { class: 'kids' }, h('div', {}, box), h('button', { type: 'button', onclick: () => box.append(kidRow(RECIPE_KID)) }, '+ Add Ingredient')));
  const calc = e => { // while editing: drops and ml follow each other; unit and share beside each line
    for (const r of box.children) {
      const [pick, amount, dr] = r._els, ml = unit[pick.value] === 'ml', num = x => x === '' ? '' : Math.round(x * 1e4) / 1e4;
      dr.closest('label').hidden = !ml; if (pick.value && !ml) dr.value = ''; // drops are a volume: no field for weighed ingredients
      if (e?.type === 'input' && e.target === dr && dr.value !== '') amount.value = num(dr.value / DROPS_PER_ML);
      if (e?.type === 'input' && e.target === amount && dr.value !== '') dr.value = amount.value === '' ? '' : num(amount.value * DROPS_PER_ML);
    }
    const rows = [...box.children], sum = rows.reduce((a, r) => a + (Number(r._els[1].value) || 0), 0);
    for (const r of rows) { const ing = r._els[0].value, n = Number(r._els[1].value) || 0;
      r._calc.textContent = !ing ? '' : !unit[ing] ? 'set the pack unit (g or ml) on the ingredient' : `${unit[ing]} · ${sum ? Math.round(1000 * n / sum) / 10 : 0}%`;
      r._calc.classList.toggle('warn', !!ing && !unit[ing]); }
  };
  ['input', 'change', 'click'].forEach(e => editor.addEventListener(e, calc)); calc();

  const read = lines.map(l => {
    const share = Number(l.amount) / total;
    const tr = h('tr', { class: 'ing' }, h('td', {}, h('span', { class: 'disp' })),
      h('td', { class: 'num' }, Math.round(share * 1000) / 10 + '%'),
      h('td', { class: 'sharecol' }, h('div', { class: 'share' }, h('i', { style: `width:${Math.max(share * 100, 1)}%` }))),
      h('td', { class: 'num' }, `${fmt(l.amount)} ${unit[l.ingredient_id] || '?'}`),
      drops ? h('td', { class: 'num' }, l.drops == null ? '' : fmt(l.drops)) : '',
      h('td', { class: 'num' }, h('a', { href: `#/ingredients/${l.ingredient_id}` }, 'Open ↗')));
    tr._ing = l.ingredient_id; tr._disp = tr.querySelector('.disp'); paintRow(tr);
    return tr;
  });
  const view_ = h('div', {}, h('p', { class: 'muted' }, `Waste ${Number(product.waste_pct)}%`),
    read.length ? asCards(h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Ingredient'), h('th', { class: 'num' }, 'Share'), h('th', {}, ''),
      h('th', { class: 'num' }, 'Reference amount'), drops ? h('th', { class: 'num' }, 'Drops') : '', h('th', {}, ''))), h('tbody', {}, read))))
      : h('p', { class: 'muted' }, 'No recipe yet.'));
  const edit = h('button', { type: 'button', onclick: () => { setEditing(true); } }, 'Edit recipe');
  const setEditing = on => { editor.hidden = !on; view_.hidden = edit.hidden = on; };
  setEditing(isNew);

  return {
    el: h('div', {}, h('div', { class: 'bar recipehead' }, h('h3', {}, 'Recipe'), h('span', { class: 'sp' }), edit), view_, editor,
      isNew ? '' : h('div', { class: 'chips' }, h('span', { class: 'muted' }, 'Batches by SKU'), skus.map(s => h('a', { class: 'chip',
        href: have.has(s.sku) ? `#/recipes/${encodeURIComponent(s.sku)}` : `#/recipes/new?sku=${encodeURIComponent(s.sku)}` }, s.sku + (have.has(s.sku) ? ' ↗' : ' · add'))))),
    lines: () => [...box.children].map(r => ({ ingredient_id: r._els[0].value, amount: r._els[1].value })),
    async save(pk) {
      if (editor.hidden) return;
      await api(`/items/products/${encodeURIComponent(pk)}`, { method: 'PATCH', body: { waste_pct: Number(waste.value) } });
      await syncKids(RECIPE_KID, pk, box, lines);
    },
  };
}
// A SKU's batch: what it needs of the product's recipe (for the batch, or any number of units) and what it costs,
// worked out as you edit. Same sums as the recipe_lines_effective and recipe_cost_per_unit views.
async function recipeLive({ val }) {
  const [costs, ings, stock, settings, skus, products, cats, recipeLines] = await Promise.all([view('ingredient_costs'),
    api('/items/ingredients?limit=-1&fields=id,name,pack_unit,link'), view('ingredient_stock'), api('/items/settings?limit=-1'),
    api('/items/skus?limit=-1&fields=sku,price,product_id,size_value,size_unit,takes_ingredient_id,takes_amount'), api('/items/products?limit=-1&fields=id,category_id,waste_pct'),
    api('/items/categories?limit=-1&fields=id,label_ingredient_id'), api('/items/product_recipe_lines?limit=-1')]);
  const per = Object.fromEntries(costs.map(c => [c.id, c.cost_per_base == null ? null : Number(c.cost_per_base)]));
  const ing = Object.fromEntries(ings.map(i => [i.id, i]));
  const onHand = Object.fromEntries(stock.map(s => [s.id, Number(s.on_hand_base)]));
  const rate = Number(settings.find(s => s.key === 'labour_rate_eur_per_hour')?.value ?? 0);
  const money = v => v == null || !isFinite(v) ? '—' : eur.format(v);
  const qty = (n, u) => { const k = u === 'ml' ? 100 : 10; return `${Math.round(n * k) / k}${u ? ' ' + u : ''}`; }; // a drop is 0.05 ml
  let typed = false; // until a number is typed, the calculator follows units per batch
  const forN = h('input', { type: 'number', min: 0, step: 'any', oninput: e => { e.stopPropagation(); typed = e.target.value !== ''; run(); },
    onkeydown: e => { if (e.key === 'Enter') e.preventDefault(); } }); // it saves nothing
  const head = h('div'), forTotal = h('b'), needs = h('div'), money_ = h('div', { class: 'card live' });
  const calcRow = h('label', { class: 'calcfor' }, 'Calculate for', forN, 'units →', forTotal);
  const el = h('div', {}, h('h3', {}, 'Ingredients needed'), head, calcRow, needs, money_);

  function run() {
    const sku = skus.find(s => s.sku === val('sku')), prod = products.find(p => p.id === sku?.product_id);
    const mine = recipeLines.filter(l => l.product_id === prod?.id), waste = Number(prod?.waste_pct) || 0;
    // made to order (a cup): each one takes an amount of one ingredient, the blend, instead of the product's recipe lines
    const takes = sku?.takes_ingredient_id, each = Number(sku?.takes_amount) || 0;
    const units = Number(val('units_per_batch')) || 0, size = Number(sku?.size_value) || 0, sized = (sku?.size_unit === 'g' || sku?.size_unit === 'ml') && size > 0;
    const u = takes ? unitFamily(ing[takes]?.pack_unit) || 'unit' : sku?.size_unit;
    const wrong = !takes && sized ? mine.filter(l => unitFamily(ing[l.ingredient_id]?.pack_unit) !== u) : [];
    const blocked = !sku ? ['choose a sku'] : takes ? (units ? [] : ['units per batch']) : [!mine.length && 'a recipe on the product', !sized && 'a size in g or ml on the SKU', !units && 'units per batch',
      wrong.length && `unit mismatch: ${wrong.map(l => ing[l.ingredient_id]?.name).join(', ')} not measured in ${u}`].filter(Boolean);
    const batchOf = n => takes ? { lines: [{ ingredient_id: takes, need: n * each }], net: n * each, batch: n * each } : recipeBatch(mine, n, size, waste);
    if (!typed) forN.value = units || '';
    const full = blocked.length ? null : batchOf(units);
    const n = Number(forN.value) || 0, part = full && n > 0 ? batchOf(n) : null;
    head.replaceChildren(takes ? h('p', {}, `Made to order: each one takes ${qty(each, u)} of `, h('a', { href: `#/ingredients/${takes}` }, ing[takes]?.name ?? takes), ' · ',
        h('a', { href: `#/skus/${encodeURIComponent(sku.sku)}` }, 'change on SKU ↗')) : sku ? h('p', {}, `Unit size ${sized ? qty(size, u) : '—'} · `, h('a', { href: `#/skus/${encodeURIComponent(sku.sku)}` }, 'change on SKU ↗'),
        ` · Waste ${waste}% · `, h('a', { href: `#/products/${encodeURIComponent(prod.id)}` }, 'Edit recipe on product ↗')) : '',
      full ? takes ? '' : h('p', {}, `Batch: ${qty(full.net, u)} + ${qty(full.batch - full.net, u)} waste = `, h('b', {}, qty(full.batch, u)))
        : h('p', { class: 'warn' }, 'No amounts yet. Needed: ' + blocked.join('; ')));
    calcRow.hidden = !full;
    forTotal.textContent = part ? qty(part.batch, u) : '—';
    const drops = mine.some(l => l.drops != null);
    const row = (id, need, unit, d) => {
      const i = ing[id], short = (onHand[id] || 0) < need, buy = webUrl(i?.link);
      return h('tr', {}, h('td', {}, h('a', { href: `#/ingredients/${id}` }, i?.name ?? id)), h('td', { class: 'num' }, qty(need, unit)),
        drops ? h('td', { class: 'num' }, d ?? '') : '', h('td', { class: 'num' + (short ? ' neg' : '') }, qty(onHand[id] || 0, unit) + (short ? ' · short' : '')),
        h('td', {}, buy ? h('a', { href: buy, target: '_blank', rel: 'noopener noreferrer' }, 'Buy ↗') : ''));
    };
    const jar = Number(val('jar_ingredient_id')) || null;
    const label = Number(val('label_ingredient_id')) || cats.find(c => c.id === prod?.category_id)?.label_ingredient_id;
    const labels = Number(val('labels_per_unit')) || 0;
    const lid = Number(val('lid_ingredient_id')) || null;
    needs.replaceChildren(part ? asCards(h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Ingredient'), h('th', { class: 'num' }, 'Needed'),
      drops ? h('th', { class: 'num' }, 'Drops') : '', h('th', { class: 'num' }, 'In stock'), h('th', {}, ''))),
      h('tbody', {}, part.lines.map(l => row(l.ingredient_id, l.need, u, l.drops)), jar ? row(jar, n, '') : '', lid ? row(lid, n, '') : '', label && labels ? row(label, n * labels, '') : '')))) : '');

    const ingBatch = full ? full.lines.reduce((a, l) => a + l.need * (per[l.ingredient_id] || 0), 0) : null;
    const missing = [blocked.length && 'ingredient amounts (see above)', full && full.lines.some(l => per[l.ingredient_id] == null) && 'ingredient prices',
      !jar ? 'container' : per[jar] == null && 'container price', lid && per[lid] == null && 'lid price',
      takes && val('labels_per_unit') !== '' && !labels ? false : !label ? 'label' : per[label] == null && 'label price', // a cup with 0 labels needs no label type
      !val('labour_minutes_per_batch') && 'labour minutes', sku?.price == null && 'sale price'].filter(Boolean);
    const pu = v => units && v != null ? v / units : null;
    const ingU = pu(ingBatch), packU = (per[jar] || 0) + (per[lid] || 0) + labels * (per[label] || 0);
    const labU = pu((Number(val('labour_minutes_per_batch')) || 0) / 60 * rate);
    const total = full ? ingU + packU + labU : null, price = sku?.price == null ? null : Number(sku.price);
    const profit = total == null || price == null ? null : price - total;
    money_.replaceChildren(h('h3', {}, 'Costs as you edit ', h('small', {}, 'not saved until you press Save')),
      h('div', { class: 'stats' },
        tile('Ingredients per batch', money(ingBatch)),
        tile('Ingredients per unit', money(ingU)), tile('Packaging per unit', money(packU)), tile('Cost without labour', money(ingU == null ? null : ingU + packU)), tile('Labour per unit', money(labU)),
        tile('Total cost per unit', money(total), 'strong'), tile('Sale price', money(price)),
        tile('Profit per unit', money(profit), profit < 0 ? 'bad' : ''),
        tile('Margin', profit == null || !price ? '—' : Math.round(1000 * profit / price) / 10 + '%', profit < 0 ? 'bad' : '')),
      missing.length ? h('p', { class: 'warn' }, 'Missing: ' + missing.join(', ')) : '');
  }
  return { el, run };
}
// What a new purchase line starts from: the ingredient's current pack and price. If that price came from a line
// with VAT, start from its price without VAT (and the same VAT), so VAT is never added twice.
async function purchaseDefaults() {
  const [ings, taxed] = await Promise.all([api('/items/ingredients?limit=-1&fields=id,pack_size,pack_unit,pack_price'),
    api('/items/purchase_lines?limit=-1&sort=-id&fields=ingredient_id,pack_price,vat_pct&filter[vat_pct][_nnull]=true')]);
  return Object.fromEntries(ings.map(i => {
    const l = taxed.find(x => x.ingredient_id === i.id && Math.abs(withVat(x.pack_price, x.vat_pct) - i.pack_price) < 0.006);
    return [i.id, l ? { ...i, pack_price: l.pack_price, vat_pct: l.vat_pct } : i];
  }));
}
// every purchase, newest first, with blank totals worked out
async function purchaseList() {
  const rows = await api('/items/purchases?limit=-1&sort=-purchased_on,-id&fields=id,purchased_on,supplier,description,total,shipping_fee');
  await purchaseTotals(rows);
  return rows;
}
// Purchases with no total: the sum of their ingredient lines, other items and shipping, marked as calculated.
async function purchaseTotals(rows) {
  const [lines, extras] = await Promise.all([api('/items/purchase_lines?limit=-1&fields=purchase_id,packs,pack_price,vat_pct'),
    api('/items/purchase_extras?limit=-1&fields=purchase_id,amount,vat_pct')]);
  const sum = {}, parts = {};
  for (const l of lines) { sum[l.purchase_id] = (sum[l.purchase_id] || 0) + withVat(Number(l.packs) * Number(l.pack_price), l.vat_pct); parts[l.purchase_id] = (parts[l.purchase_id] || 0) + 1; }
  for (const x of extras) { sum[x.purchase_id] = (sum[x.purchase_id] || 0) + withVat(x.amount || 0, x.vat_pct); parts[x.purchase_id] = (parts[x.purchase_id] || 0) + 1; }
  for (const r of rows) {
    const ship = Number(r.shipping_fee) || 0;
    if (r.total != null || (!parts[r.id] && !ship)) continue;
    r.total = Math.round(((sum[r.id] || 0) + ship) * 100) / 100;
    Object.defineProperty(r, '_computed', { value: new Set(['total']) }); // not a column: hidden from the table's keys
  }
}
// The same sum while a purchase is entered: shown under the form whenever the total box is blank.
async function purchaseLive({ val, rows }) {
  const el = h('p', { class: 'calctotal', hidden: true });
  const get = (r, k) => { const i = r._fields.findIndex(f => f.k === k); return i < 0 ? '' : r._els[i].value; };
  function run() {
    const all = rows(), lines = all.filter(r => r._fields.some(f => f.k === 'packs')), extras = all.filter(r => r._fields.some(f => f.k === 'amount'));
    const ship = Number(val('shipping_fee')) || 0;
    const sum = lines.reduce((a, r) => a + withVat((Number(get(r, 'packs')) || 0) * (Number(get(r, 'pack_price')) || 0), get(r, 'vat_pct')), 0)
      + extras.reduce((a, r) => a + withVat(Number(get(r, 'amount')) || 0, get(r, 'vat_pct')), 0) + ship;
    const shown = val('total') === '' && (lines.length || extras.length || ship);
    el.hidden = !shown;
    el.textContent = shown ? `Total from lines, other items and shipping: ${eur.format(Math.round(sum * 100) / 100)}` : '';
  }
  return { el, run };
}
// The products whose recipe has this ingredient, each linked, with its share of that recipe.
// a blend we mix ourselves: mixing takes its product's recipe out of stock and puts the grams mixed in
async function blendPanel(id) {
  const { blend_product_id: from } = await api(`/items/ingredients/${encodeURIComponent(id)}?fields=blend_product_id`);
  if (!from) return '';
  const grams = h('input', { type: 'number', min: 1, step: 'any' });
  let rid = null; // the same request id until the amount changes: a retry after a lost answer mixes once
  const btn = h('button', { class: 'primary', type: 'button', onclick: async () => {
    if (!(Number(grams.value) > 0)) return note('Enter how many grams were mixed', true);
    if (btn.closest('form')?.dataset.dirty && !confirm('Your other unsaved changes on this page will be lost. Mix the blend?')) return;
    rid ||= newId(); btn.disabled = true;
    try { await api('/saulaya/make-blend', { method: 'POST', body: { ingredient_id: Number(id), grams: Number(grams.value), request_id: rid } });
      await route(); note(`Mixed ${grams.value} g`); } catch (e) { note(e.message, true); } finally { btn.disabled = false; }
  } }, 'Make');
  return h('div', { class: 'card', oninput: e => { e.stopPropagation(); rid = null; },
    onkeydown: e => { if (e.key === 'Enter' && e.target === grams) { e.preventDefault(); btn.click(); } } }, h('h3', { style: 'margin-top:0' }, 'Make blend'),
    h('p', { class: 'hint' }, 'Takes the ingredients of ', h('a', { href: `#/products/${encodeURIComponent(from)}` }, from), '’s recipe out of stock (with its waste) and adds the grams mixed. Its price per pack follows their cost.'),
    h('div', { class: 'actions' }, fieldRow({ l: 'Grams mixed', unit: 'g' }, grams), btn));
}
// Sold by the cup: the whole recipe is mixed into a blend (an ingredient in g), and a made-to-order SKU takes grams of it.
async function productBlend(id) {
  const q = encodeURIComponent(id);
  const [[blend], [line]] = await Promise.all([api(`/items/ingredients?limit=1&fields=id,name&filter[blend_product_id][_eq]=${q}`),
    api(`/items/product_recipe_lines?limit=1&fields=id&filter[product_id][_eq]=${q}`)]);
  if (blend) return h('div', {}, h('h3', {}, 'Blend'), h('p', { class: 'hint' }, 'This recipe mixed as ', linkTo('ingredients', blend.id, blend.name),
    '. To sell it by the cup, add a SKU here, set “made to order from” to the blend with the grams per cup, and give its recipe the cup as container.'), await blendPanel(blend.id));
  if (!line) return '';
  const btn = h('button', { type: 'button', onclick: async () => {
    if (btn.closest('form')?.dataset.dirty && !confirm('Your other unsaved changes on this product will be lost. Create the blend?')) return;
    btn.disabled = true;
    try { const name = (await api(`/items/product_translations?limit=1&fields=name&filter[product_id][_eq]=${q}&filter[lang][_eq]=en`))[0]?.name || id;
      await api('/items/ingredients', { method: 'POST', body: { name: `${name} blend`, kind: 'ingredient', pack_unit: 'g', pack_size: 1000, blend_product_id: id } });
      await route(); note('Blend created: mix some below'); } catch (e) { note(e.message, true); btn.disabled = false; }
  } }, 'Create a blend from this recipe');
  return h('div', {}, h('h3', {}, 'Sold by the cup?'), h('p', { class: 'hint' }, 'A cup uses a few grams of the whole recipe. Create the blend, mix it, then point the cup SKU at it.'), btn);
}
async function ingredientUse(id) {
  const [lines, products, names] = await Promise.all([api('/items/product_recipe_lines?limit=-1&fields=product_id,ingredient_id,amount'),
    api('/items/products?limit=-1&fields=id,status'), api('/items/product_translations?limit=-1&filter[lang][_eq]=en&fields=product_id,name')]);
  const name = Object.fromEntries(names.map(t => [t.product_id, t.name]));
  const sum = list => list.reduce((a, l) => a + Number(l.amount), 0);
  const used = products.map(p => { const all = lines.filter(l => l.product_id === p.id), mine = all.filter(l => l.ingredient_id === Number(id));
    return mine.length ? { ...p, name: name[p.id] || p.id, share: Math.round(1000 * sum(mine) / sum(all)) / 10 } : null; })
    .filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
  return h('div', {}, h('h3', {}, 'Used in'), used.length ? h('ul', {}, used.map(p => h('li', {},
    h('a', { href: `#/products/${encodeURIComponent(p.id)}` }, `${p.name} ↗`), ` · ${p.share}% of the recipe${p.status === 'live' ? '' : ' · ' + p.status}`)))
    : h('p', { class: 'muted' }, 'Not in any product recipe.'));
}
// Where an ingredient's stock comes from (every movement), and a way to enter what is really there.
async function ingredientStock(id) {
  const mine = `/items/ingredient_movements?limit=-1&filter[ingredient_id][_eq]=${encodeURIComponent(id)}`;
  const [moves, ing] = await Promise.all([api(mine + '&sort=movement_date,id'), api(`/items/ingredients/${encodeURIComponent(id)}?fields=pack_unit`)]);
  const base = unitFamily(ing.pack_unit) || ing.pack_unit, unit = ing.pack_unit, factor = unit === 'kg' || unit === 'l' ? 1000 : 1;
  const sum = list => list.reduce((a, m) => a + Number(m.quantity), 0), by = r => sum(moves.filter(m => m.reason === r)), total = sum(moves);
  const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + amt(Math.abs(n), base);
  const counted = h('input', { type: 'number', min: 0, step: 'any' }), why = h('input', { type: 'text', maxlength: 100, placeholder: 'optional' });
  async function saveCount() {
    if (counted.value === '' || Number(counted.value) < 0) return note('Enter how much is there now (0 or more)', true);
    if (save.closest('form').dataset.dirty && !confirm('Your other unsaved changes on this ingredient will be lost. Save the count?')) return;
    save.disabled = true;
    const d = { ingredientId: id, counted: Number(counted.value), factor, unit, why: why.value.trim(), countedAt: Offline.now() };
    try {
      if (!Offline.online()) { // kept as "the stock is this much" and turned into a difference when it syncs (Offline.kinds.count, below)
        await Offline.outbox.add({ kind: 'intent', intent: 'count', method: 'POST', path: '', body: null, data: d, madeAt: d.countedAt,
          label: `Stock count: ${document.querySelector('#main h2')?.textContent.split('›').pop().trim() || 'ingredient ' + id}` });
        await route(); return note('Stock count saved on this phone. It is added to the stock when you are back online.');
      }
      // worked out against the stock as it is now, not as it was when the page opened
      const move = countMovement(d, sum(await api(mine + '&fields=quantity')), Offline.fmtTime, new Date().toISOString());
      if (move) await api(move.path, { method: move.method, body: move.body });
      await route(); note(move ? 'Stock count saved' : 'Stock already matches that count');
    } catch (e) { note(e.message, true); save.disabled = false; }
  }
  const save = h('button', { type: 'button', class: 'primary', onclick: saveCount }, 'Save count');
  const WHAT = { purchase: 'Bought', batch: 'Used in a batch', adjustment: 'Stock count', blend: 'Blend mixed', sale: 'Sold (made to order)' };
  const from = m => { const p = m.reason === 'purchase' && /^purchase (\d+)$/.exec(m.notes || '');
    const sold = m.reason === 'sale' && /^sale (S-\d+)$/.exec(m.notes || '');
    return sold ? h('a', { href: `#/sales/${sold[1]}` }, `Sale ${sold[1]} ↗`) : p ? h('a', { href: `#/purchases/${p[1]}` }, `Purchase #${p[1]} ↗`) : m.stock_batch_id ? h('a', { href: `#/stock_batches/${m.stock_batch_id}` }, `Batch #${m.stock_batch_id} · ${m.notes || ''} ↗`) : m.notes || ''; };
  // Correcting or removing a count: a later count keeps the amount it counted, so it absorbs the difference.
  async function changeCount(m, quantity, notes) { // quantity null = delete
    if (document.querySelector('#main form')?.dataset.dirty && !confirm('Your other unsaved changes on this ingredient will be lost. Continue?')) return;
    const diff = (quantity ?? 0) - Number(m.quantity), next = moves.slice(moves.indexOf(m) + 1).find(x => x.reason === 'adjustment');
    const later = next && diff ? [{ id: next.id, quantity: Math.round((Number(next.quantity) - diff) * 1e4) / 1e4 }] : [];
    try {
      if (quantity === null) {
        await api(`/items/ingredient_movements/${m.id}`, { method: 'DELETE' });
        if (later.length) await api('/items/ingredient_movements', { method: 'PATCH', body: later });
      } else await api('/items/ingredient_movements', { method: 'PATCH', body: [{ id: m.id, quantity, notes }, ...later] }); // one transaction
      await route(); note(quantity === null ? 'Stock count removed' : 'Stock count updated');
    } catch (e) { note(e.message, true); }
  }
  function editRow(tr, m, before) {
    const was = Math.round((before + Number(m.quantity)) / factor * 1e4) / 1e4;
    const n = h('input', { type: 'number', min: 0, step: 'any', value: was, 'aria-label': 'Counted amount' });
    const text = h('input', { type: 'text', maxlength: 100, value: (m.notes || '').split(' · ').slice(1).join(' · '), placeholder: 'note (optional)', 'aria-label': 'Note' });
    const save = () => {
      if (n.value === '' || Number(n.value) < 0) return note('Enter how much was there (0 or more)', true);
      const quantity = Number(n.value) === was ? Number(m.quantity) : Math.round((Number(n.value) * factor - before) * 1e4) / 1e4;
      changeCount(m, quantity, `count: ${n.value} ${unit || ''}${text.value.trim() ? ' · ' + text.value.trim() : ''}`);
    };
    const row = h('tr', { class: 'editcount', onkeydown: e => { e.stopPropagation(); if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); save(); } } },
      h('td', {}, fmt(m.movement_date)), h('td', {}, 'Stock count'), h('td', { colspan: 2 }, h('div', { class: 'suffix' }, n, h('i', {}, unit || ''))), h('td', {}, text),
      h('td', {}, h('button', { type: 'button', class: 'primary', onclick: save }, 'Save'), ' ',
        h('button', { type: 'button', class: 'danger', onclick: () => { if (confirm('Remove this stock count?')) changeCount(m, null); } }, 'Delete'), ' ',
        h('button', { type: 'button', onclick: () => row.replaceWith(tr) }, 'Cancel')));
    tr.replaceWith(row); n.focus();
  }
  let balance = 0;
  const lines = moves.map(m => { const before = balance; balance += Number(m.quantity);
    const tr = h('tr', {}, h('td', {}, fmt(m.movement_date)), h('td', {}, WHAT[m.reason] || m.reason),
      h('td', { class: 'num' + (m.quantity < 0 ? ' neg' : '') }, signed(Number(m.quantity))), h('td', { class: 'num' + (balance < 0 ? ' neg' : '') }, amt(balance, base)), h('td', {}, from(m)),
      h('td', {}, m.reason === 'adjustment' ? h('button', { type: 'button', onclick: () => editRow(tr, m, before) }, 'Edit') : ''));
    return tr; }).reverse();
  return h('div', { oninput: e => e.stopPropagation(), onkeydown: e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); saveCount(); } } },
    h('div', { class: 'stats' }, tile('In stock now', amt(total, base), total < 0 ? 'strong bad' : 'strong'), tile('Bought', signed(by('purchase'))),
      tile('Used in batches', signed(by('batch'))), tile('Count corrections', signed(by('adjustment'))), by('blend') ? tile('Blends mixed', signed(by('blend'))) : '', by('sale') ? tile('Sold by the cup', signed(by('sale'))) : ''),
    h('p', { class: 'muted' }, 'In stock = bought on purchases − used in batches ± stock counts. Pack size and price below describe what you buy, not what you have.'),
    total < 0 ? h('p', { class: 'warn' }, 'Below zero: batches used more than was recorded as bought. Count what is there and save it below.') : '',
    h('div', { class: 'card countbox' }, fieldRow({ l: 'Counted now', unit: unit || '' }, counted), fieldRow({ l: 'Note' }, why), save),
    h('details', { open: lines.length > 0 && lines.length <= 10 }, h('summary', {}, `Stock history (${lines.length})`),
      lines.length ? asCards(h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Date'), h('th', {}, 'What'), h('th', { class: 'num' }, 'Change'), h('th', { class: 'num' }, 'Stock after'), h('th', {}, 'From'), h('th', {}, ''))),
        h('tbody', {}, lines)))) : h('p', { class: 'muted' }, 'Nothing recorded yet.')),
    h('h3', {}, 'Details'));
}
let curLang = 'en', ingCache = {}, dispCache = {}, ingDef = {};
async function loadDisplay(needed) {
  if (!needed) return;
  ingCache = Object.fromEntries((await api('/items/ingredients?limit=-1&fields=id,name,organic')).map(i => [i.id, i]));
  dispCache = {};
  for (const t of await api('/items/ingredient_translations?limit=-1&fields=ingredient_id,lang,name')) (dispCache[t.ingredient_id] ||= {})[t.lang] = t.name;
}
// read-only: what the label prints for the picked ingredient, in the language chosen in the picker
function paintRow(row) {
  const id = row._ing, i = ingCache[id];
  row._disp.textContent = i ? (dispCache[id]?.[curLang] || dispCache[id]?.en || i.name) + (i.organic ? ' · organic' : '') : '—';
}
const kidRow = (kid, row) => {
  const locked = kid.appendOnly && row;
  const fields = expand(kid.fields);
  const els = fields.map(fl => fieldInput(fl, row?.[fl.k], locked));
  const open = kid.link ? h('a', { class: 'open', title: 'Open in ' + kid.link, onclick: e => {
    if (div.closest('form')?.dataset.dirty && !confirm('You have unsaved changes. Leave without saving?')) e.preventDefault();
  } }, 'Open ↗') : '';
  const calc = kid.calc ? h('span', { class: 'calc' }) : '';
  const div = h('div', { class: 'kidrow' + (kid.order ? ' ordered' : '') + (kid.tabs ? '' : ' line'), 'data-id': row?.id ?? '' },
    kid.order ? h('span', { class: 'grip', title: 'Drag to reorder' }, '⋮⋮') : '',
    h('div', { class: 'grid' }, fields.map((fl, i) => kid.tabs ? fieldRow(fl, els[i]) : (els[i].placeholder = fl.hint || '', fieldRow({ ...fl, hint: '' }, els[i]))), calc, open),
    locked || kid.tabs ? '' : h('button', { type: 'button', class: 'x', title: 'Remove', onclick: () => { const fm = div.closest('form'); div.remove(); fm?.dispatchEvent(new Event('input')); } }, '✕'));
  div._fields = fields; div._els = els; div._calc = calc;
  kid.setup?.(els);
  if (kid.prefill) els[0].addEventListener('change', () => { // a new pack size and price per purchase: start from the ingredient's current ones
    const d = ingDef[els[0].value];
    if (d) { [els[2].value, els[3].value, els[4].value, els[5].value] = [d.pack_size ?? '', d.pack_unit ?? '', d.pack_price ?? '', d.vat_pct ?? '']; els[2].dispatchEvent(new Event('input', { bubbles: true })); }
  });
  if (kid.link) {
    const set = () => { open.hidden = !els[0].value; open.href = `#/${kid.link}/${encodeURIComponent(els[0].value)}`; };
    els[0].addEventListener('change', set); set();
  }
  return div;
};
const rowData = (kid, d, pos) => ({ ...Object.fromEntries(d._fields.map((fl, i) => [fl, d._els[i]])
  .filter(([, el]) => !el.disabled).map(([fl, el]) => [fl.k, readField(fl, el)])), ...(kid.order ? { [kid.order]: pos + 1 } : {}),
  ...(kid.tabs ? { [kid.tabs]: d.dataset.lang } : {}) });

async function syncKids(kid, pk, box, existing) {
  const rows = [...box.children].filter(d => d._els);
  if (kid.order) { // existing is sorted by position
    const { remove, add } = replaceList(rows.map((d, i) => ({ id: d.dataset.id, ...rowData(kid, d, i) })), existing, kid.fields[0].k, kid.order);
    for (const id of remove) await api(`/items/${kid.table}/${id}`, { method: 'DELETE' });
    if (remove.length) existing.length = 0; // they are gone: if the create below fails, Save again recreates the list
    if (add.length) await api(`/items/${kid.table}`, { method: 'POST', body: add.map(r => ({ ...r, [kid.fk]: pk })) });
    return;
  }
  const keep = new Set(rows.map(d => d.dataset.id).filter(Boolean));
  for (const e of existing) if (!keep.has(String(e.id))) await api(`/items/${kid.table}/${e.id}`, { method: 'DELETE' });
  const old = rows.filter(d => d.dataset.id);
  if (!kid.appendOnly) for (const d of old) await api(`/items/${kid.table}/${d.dataset.id}`, { method: 'PATCH', body: rowData(kid, d, rows.indexOf(d)) });
  // a language with nothing typed in is not saved as an empty translation
  const fresh = rows.filter(d => !d.dataset.id && (!kid.tabs || d._els.some(e => e.value.trim())) && (kid.need == null || d._els[kid.need].value.trim())).map(d => ({ ...rowData(kid, d, rows.indexOf(d)), [kid.fk]: pk }));
  if (fresh.length) await api(`/items/${kid.table}`, { method: 'POST', body: fresh }); // one request = one transaction
}

// One pane per language. The picker decides which pane shows.
function translationsBox(kid, existing) {
  const panes = LANGS.map(lang => {
    const pane = kidRow(kid, existing.find(r => r[kid.tabs] === lang) || { [kid.tabs]: lang });
    pane.dataset.lang = lang;
    return pane;
  });
  return h('div', { class: 'kids' }, h('div', {}, h('div', {}, ...panes)));
}

async function recordPage(cfg, table_, id) {
  const isNew = id === 'new', kids = cfg.kids || [], coll = cfg.collection || table_;
  if (table_ === 'suppliers' && id[0] === '~') { // a link by name (linkTo)
    const found = (await api(listUrl(cfg, table_))).find(s => s.name === id.slice(1));
    location.replace(found ? `#/suppliers/${found.id}` : '#/suppliers'); return [];
  }
  await loadRefs([...cfg.fields, ...kids.flatMap(k => k.fields)]);
  await loadDisplay(cfg.recipe);
  if (kids.some(k => k.prefill)) ingDef = await purchaseDefaults();
  let rec = {}, existing = kids.map(() => []);
  if (isNew) {
    rec = { ...(cfg.defaults?.() || {}), ...Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || '')) };
  } else {
    rec = await api(`/items/${coll}/${encodeURIComponent(id)}`);
    // a link to an ingredient that is really a supply (or the reverse) opens on its own page
    if (cfg.where && rec.kind !== cfg.where.kind) { location.replace(`#/${rec.kind === 'packaging' ? 'supplies' : 'ingredients'}/${encodeURIComponent(id)}`); return []; }
    existing = await Promise.all(kids.map(k =>
      api(`/items/${k.table}?limit=-1&sort=${k.sort || 'id'}&filter[${k.fk}][_eq]=${encodeURIComponent(id)}`)));
  }
  const els = cfg.fields.map(fl => fieldInput(fl, rec[fl.k], !isNew && fl.k === cfg.pk));
  if (isNew && cfg.newOnly) {
    const taken = new Set((await api(`/items/${coll}?limit=-1&fields=${cfg.pk}`)).map(r => String(r[cfg.pk])));
    [...els[cfg.fields.findIndex(fl => fl.k === cfg.pk)].options].forEach(o => { if (taken.has(o.value)) o.remove(); });
  }
  const boxes = kids.map((kid, i) => {
    if (kid.tabs) return translationsBox(kid, existing[i]);
    const box = h('div', {}, existing[i].map(r => kidRow(kid, r)));
    if (kid.order) new Sortable(box, { handle: '.grip', animation: 150 });
    return h('div', { class: 'kids' }, h('div', {}, box, kid.appendOnly ? h('p', { class: 'muted' }, kid.appendOnly) : ''),
      h('button', { type: 'button', onclick: () => box.append(kidRow(kid)) }, kid.add || '+ Add line'), kid.tool?.(kid, box, { lines: () => recipe.lines() }) || '');
  });
  const boxOf = i => boxes[i].firstChild.firstChild;
  const recipe = cfg.recipe ? await cfg.recipe(id, isNew) : null;
  const panel = isNew || !cfg.panel ? '' : await cfg.panel(id);
  const pluginPanels = isNew ? [] : pluginSlotLater('record.panel', { table: table_, id }); // below the form, outside it; a slow plugin does not hold the page

  const thing = cfg.title.replace(/ies$/, 'y').replace(/s$/, '').toLowerCase();
  async function onSave(ev) {
    ev.preventDefault();
    const data = {};
    cfg.fields.forEach((fl, i) => { if (!els[i].disabled) data[fl.k] = fl.when && !source(fl).value ? null : readField(fl, els[i]); });
    Object.assign(data, cfg.fixed);
    const called = data.name || data.nameen; // shown in the list of changes waiting to sync
    try {
      // one group: if a step fails when an offline save syncs, the record this save made is removed again
      await Offline.group(`${isNew ? 'New' : 'Edit'} ${thing}${called ? ': ' + String(called).slice(0, 40) : ''}`, async () => {
        let pk = id;
        if (isNew && cfg.order) { const [m] = await api(`/items/${coll}?limit=1&sort=-${cfg.order}&fields=${cfg.order}`); data[cfg.order] = (m ? m[cfg.order] : 0) + 1; }
        if (isNew) pk = (await api(`/items/${coll}`, { method: 'POST', body: data, pkField: cfg.pk }))[cfg.pk];
        else await api(`/items/${coll}/${encodeURIComponent(id)}`, { method: 'PATCH', body: data });
        try {
          for (const [i, kid] of kids.entries()) await syncKids(kid, pk, boxOf(i), existing[i]);
          await recipe?.save(pk);
        } catch (e) {
          if (isNew) await api(`/items/${coll}/${encodeURIComponent(pk)}`, { method: 'DELETE' }).catch(() => {}); // undo the half-made record
          throw e;
        }
      });
      location.hash = `#/${table_}`;
      note('Saved');
    } catch (e) { note(e.message, true); }
  }
  async function onDelete() {
    const why = await cfg.blocked?.(rec);
    if (why) return note(why, true);
    if (!confirm(`Delete this ${thing}?\n${cfg.deleteWarn || ''}`)) return;
    try { await Offline.group(`Delete ${thing}`, () => api(`/items/${coll}/${encodeURIComponent(id)}`, { method: 'DELETE' })); location.hash = `#/${table_}`; note('Deleted'); }
    catch (e) { note(e.message, true); }
  }

  // one language at a time: English by default, the picker shows the others only when chosen
  const hasLang = kids.some(k => k.tabs || expand(k.fields).some(fl => fl.lang));
  let formEl;
  const source = fl => els[cfg.fields.findIndex(x => x.k === fl.when)];
  const shownFields = cfg.fields.map((fl, i) => {
    const row = fieldRow(fl, els[i]);
    if (fl.when) { const show = () => { row.hidden = !source(fl).value; }; source(fl).addEventListener('input', show); source(fl).addEventListener('change', show); show(); }
    return row;
  });
  const setLang = lang => { curLang = lang; formEl.querySelectorAll('[data-lang]').forEach(e => { e.hidden = e.dataset.lang !== lang; }); formEl.querySelectorAll('.ing').forEach(paintRow); };
  const filled = lang => [...formEl.querySelectorAll(`[data-lang="${lang}"] input, [data-lang="${lang}"] textarea`)]
    .some(e => e.type !== 'checkbox' && e.value.trim());
  const picker = h('select', { class: 'langpick', onchange: e => setLang(e.target.value) },
    LANGS.map(l => h('option', { value: l }, LANG_NAMES[l])));
  const refreshPicker = () => [...picker.options].forEach(o => { o.textContent = LANG_NAMES[o.value] + (filled(o.value) ? '' : ' · empty'); });
  formEl = h('form', { onsubmit: onSave, oninput: () => { formEl.dataset.dirty = '1'; refreshPicker(); } },
    cfg.panelAfter ? '' : panel,
    h('div', { class: 'card' }, h('div', { class: 'grid' }, shownFields)),
    recipe ? recipe.el : '',
    kids.map((kid, i) => section(kid.title, boxes[i])),
    cfg.panelAfter ? panel : '',
    h('div', { class: 'actions' },
      h('button', { class: 'primary', type: 'submit' }, 'Save'),
      h('button', { type: 'button', onclick: () => { location.hash = `#/${table_}`; } }, 'Cancel'),
      h('span', { class: 'sp' }),
      isNew ? '' : h('button', { type: 'button', class: 'danger', onclick: onDelete }, 'Delete')));
  if (hasLang) { setLang('en'); refreshPicker(); }
  if (cfg.live) {
    const live = await cfg.live({ id, val: k => els[cfg.fields.findIndex(fl => fl.k === k)].value,
      rows: () => kids.flatMap((kid, i) => kid.tabs ? [] : [...boxOf(i).children].filter(d => d._els)) }); // rows: the sale lines
    formEl.insertBefore(live.el, formEl.querySelector('.actions'));
    formEl.addEventListener('input', live.run); formEl.addEventListener('change', live.run); live.run();
  }
  return [h('div', { class: 'bar head' }, h('h2', {}, h('a', { class: 'crumb', href: `#/${table_}` }, cfg.title), ' › ', isNew ? 'New' : rec.name || id),
    h('span', { class: 'sp' }), hasLang ? h('label', { class: 'lang' }, h('span', { class: 'muted' }, 'Language'), picker) : ''),
    formEl, pluginPanels];
}

async function overviewPage() {
  const full = isEditor(); // analysts get the sales and stock figures, not recipes or ingredients
  const [stock, lines, gaps, ing, recipes] = await Promise.all([view('sku_stock'), view('sale_line_totals'),
    full ? view('recipe_gaps') : [], full ? view('ingredient_stock') : [], full ? api('/items/recipes?limit=-1&fields=sku') : []]);
  const since = Date.now() - 30 * 864e5, recent = lines.filter(l => !l.pending && new Date(l.sold_at) >= since);
  const low = stock.filter(r => r.is_low && r.status === 'live').sort((a, b) => a.on_hand - b.on_hand);
  const have = new Set(recipes.map(r => r.sku)), sum = a => a.reduce((x, y) => x + Number(y || 0), 0);
  const stocked = ing.filter(r => Number(r.on_hand_base)), restock = ing.filter(r => r.is_low).sort((a, b) => a.name.localeCompare(b.name));
  return [h('h2', {}, 'Overview'),
    h('div', { class: 'stats' },
      tile('Sales, last 30 days', eur.format(sum(recent.map(l => l.line_total)))),
      tile('Units sold, last 30 days', sum(recent.map(l => l.quantity))),
      tile('Units in stock', sum(stock.map(r => r.on_hand))),
      tile('Low on stock', low.length, low.length ? 'bad' : ''),
      full ? tile('Items to restock', restock.length, restock.length ? 'bad' : '') : '',
      full ? tile('Recipes incomplete', gaps.length, gaps.length ? 'warnt' : '') : ''),
    section('Low on stock', low.length ? table(low.map(r => ({ sku: r.sku, on_hand: r.on_hand, low_stock_at: r.low_stock_at })), full ? r => `#/skus/${encodeURIComponent(r.sku)}` : null)
      : h('p', { class: 'muted' }, 'Every SKU is above its low-stock level.')),
    full ? [section('Ingredients and supplies to restock', [h('p', { class: 'hint' }, 'Below the level set on the item, or else less than one batch of a live SKU needs. Items ordered as needed never show.'),
      restock.length ? asCards(h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, ['Item', 'On hand', 'Warn below', 'For', 'Restock'].map((t, i) => h('th', { class: i === 1 || i === 2 ? 'num' : '' }, t)))),
        h('tbody', {}, restock.map(r => h('tr', {}, h('td', {}, linkTo('ingredients', r.id, r.name)), h('td', { class: 'num neg' }, amt(r.on_hand_base, r.unit)),
          h('td', { class: 'num' }, r.restock_at != null ? amt(r.restock_at, r.unit) : ['one batch: ', amt(r.need_base, r.unit)]),
          h('td', { class: 'wrap' }, (r.skus || []).flatMap((s, i) => [i ? ', ' : '', linkTo('skus', s)])), h('td', {}, r.supplier ? [linkTo('suppliers', r.supplier), ' · '] : '', webUrl(r.link) ? h('a', { href: webUrl(r.link), target: '_blank', rel: 'noopener noreferrer' }, 'Buy ↗')
            : h('a', { href: `#/ingredients/${r.id}` }, 'add link'))))))))
        : h('p', { class: 'muted' }, 'Nothing is low.')]),
      section('Recipes needing attention', table(gaps.map(g => ({ sku: g.sku, status: g.status, missing: g.missing })),
        r => have.has(r.sku) ? `#/recipes/${encodeURIComponent(r.sku)}` : `#/recipes/new?sku=${encodeURIComponent(r.sku)}`, { own: ['sku'], wrap: ['missing'] }))] : '',
    h('p', {}, h('a', { href: '#/stock' }, 'Stock for every SKU →')),
    full ? section('Ingredient and supply stock', table(ing.map(r => ({ id: r.id, name: r.name, on_hand: amt(r.on_hand_base, r.unit) })), r => `#/ingredients/${r.id}`, { hide: ['id'] }),
      { open: false, head: h('h3', {}, `Ingredient and supply stock (${stocked.length} of ${ing.length} have stock recorded)`) }) : ''];
}
// The recipe's "Costs as you edit" figures, side by side for every SKU, or one category and size.
async function costsPage() {
  const [costs, skus, products, cats] = await Promise.all([view('recipe_cost_per_unit'),
    api('/items/skus?limit=-1&sort=sku&fields=sku,product_id,size_value,size_unit,price,status'),
    api('/items/products?limit=-1&fields=id,category_id'), api('/items/categories?limit=-1&sort=sort_order&fields=id')]);
  const names = products.map(p => ({ id: p.id })), catNames = cats.map(c => ({ id: c.id }));
  await Promise.all([productNames(names), categoryNames(catNames)]);
  const nameOf = id => names.find(n => n.id === id)?.name || id, catOf = k => products.find(p => p.id === k.product_id)?.category_id;
  const sizeOf = k => `${Number(k.size_value)} ${k.size_unit}`;
  const asked = new URLSearchParams(location.hash.split('?')[1] || '');
  const category = h('select', {}, opt('all', 'All categories'), cats.filter(c => skus.some(k => catOf(k) === c.id)).map(c => opt(c.id, catNames.find(n => n.id === c.id).name || c.id, c.id === asked.get('category'))));
  const inCategory = k => category.value === 'all' || catOf(k) === category.value;
  const size = h('select'), out = h('div');
  const round = v => Math.round(v * 100) / 100, num = v => v == null ? null : Number(v);
  function sizes(keep) {
    const all = [...new Set(skus.filter(inCategory).sort((a, b) => a.size_value - b.size_value).map(sizeOf))];
    size.replaceChildren(opt('all', 'All sizes'), ...all.map(s => opt(s, s, s === keep)));
  }
  function draw() {
    if (location.hash.startsWith('#/costs')) history.replaceState(null, '', `${location.pathname}${location.search}#/costs?category=${encodeURIComponent(category.value)}&size=${encodeURIComponent(size.value)}`);
    const have = new Set(costs.map(c => c.sku));
    const rows = skus.filter(k => inCategory(k) && (size.value === 'all' || sizeOf(k) === size.value) && k.status !== 'discontinued').map(k => {
      const c = costs.find(x => x.sku === k.sku) || {};
      const ing = num(c.ingredients_per_unit), pack = num(c.packaging_per_unit), units = num(c.units_per_batch);
      return { sku: k.sku, product: nameOf(k.product_id), size: sizeOf(k), recipe: recipeLink(k.sku, have.has(k.sku)),
        units_per_batch: units, ingredients_per_batch: ing == null || !units ? null : ing * units, // from the rounded per-unit figure: off by cents at most
        ingredients: ing, packaging: pack, cost_without_labour: ing == null || pack == null ? null : round(ing + pack),
        labour: num(c.labour_per_unit), cost: num(c.total_cost_per_unit), price: num(k.price), profit: num(c.profit_per_unit), margin_pct: num(c.margin_pct) };
    });
    const toRecipe = r => `#/recipes/${have.has(r.sku) ? encodeURIComponent(r.sku) : 'new?sku=' + encodeURIComponent(r.sku)}`;
    out.replaceChildren(rows.length ? table(rows, toRecipe, { hide: ['sku'], links: { product: r => ['products', skus.find(k => k.sku === r.sku).product_id] } }) : h('p', { class: 'muted' }, 'No SKU of this size.'));
  }
  category.addEventListener('change', () => { sizes(size.value); draw(); });
  size.addEventListener('change', draw);
  sizes(asked.get('size'));
  draw();
  return [h('h2', {}, 'Costs and margin per unit'), h('p', { class: 'muted' }, 'Per unit unless it says per batch, from the saved recipes and today’s prices. Blank cells mean the recipe is missing something. Click a column to sort.'),
    h('div', { class: 'card period' }, fieldRow({ l: 'Category' }, category), fieldRow({ l: 'Size' }, size)), out];
}
// Admin only: every change with who made it, and a button to put it back.
async function historyPage() {
  const rows = await api('/saulaya/history?limit=300');
  const show = v => v == null ? '∅' : String(typeof v === 'object' ? JSON.stringify(v) : v).slice(0, 40);
  const basket = v => v ? [...v.lines.map(l => `${l.quantity}× ${l.sku}${l.unit_price == null ? '' : ' @ ' + eur.format(l.unit_price)}`),
    ...v.gifts.map(g => `${g.quantity}× ${g.sku} gift`), v.discount_pct ? `${v.discount_pct}% off` : '', v.channel, v.date].filter(Boolean).join(', ') : '';
  const what = r => r.calculator ? (r.op === 'c' ? 'sold · ' + basket(r.new) : r.op === 'd' ? 'deleted · ' + basket(r.old) : `${basket(r.old)} → ${basket(r.new)}`)
    : r.op === 'c' ? 'created' : r.op === 'd' ? 'deleted · ' + Object.entries(r.old).filter(([, v]) => v != null).slice(0, 5).map(([k, v]) => `${lbl(k)} ${show(v)}`).join(', ')
    : Object.keys(r.old).map(k => `${lbl(k)}: ${show(r.old[k])} → ${show(r.new[k])}`).join(' · ');
  async function undo(r) {
    if (!confirm(`Put this back?\n${r.tbl} ${r.pk}: ${what(r)}`)) return;
    const url = `/items/${r.tbl}/${encodeURIComponent(r.pk)}`;
    try {
      if (r.op === 'u') await api(url, { method: 'PATCH', body: r.old });
      else if (r.op === 'd') await api(`/items/${r.tbl}`, { method: 'POST', body: r.old }); // rows that went with it (a purchase's lines) are not restored
      else await api(url, { method: 'DELETE' });
      note('Reverted'); route();
    } catch (e) { note(e.message, true); }
  }
  const tr = r => h('tr', {}, h('td', {}, when(new Date(r.at))), h('td', {}, r.who), h('td', {}, r.tbl.replace(/_/g, ' ')),
    h('td', {}, TABLES[r.tbl] && r.op !== 'd' ? h('a', { href: `#/${r.tbl}/${encodeURIComponent(r.pk)}` }, r.pk) : r.pk),
    h('td', { class: 'wrap' }, what(r)), h('td', {}, r.calculator ? '' : h('button', { onclick: () => undo(r) }, 'Revert')));
  const body = h('tbody', {}, rows.map(tr));
  const search = h('input', { type: 'search', placeholder: 'Filter by person, table or value…', oninput: e => {
    const q = e.target.value.toLowerCase(); [...body.children].forEach(t => { t.hidden = !t.textContent.toLowerCase().includes(q); }); } });
  return [h('div', { class: 'bar' }, h('h2', { style: 'margin:0' }, 'History'), search),
    h('p', { class: 'muted' }, 'The latest 300 changes. Revert puts the old values back (and is itself recorded). Sales from Sell have no Revert: open the sale to change it.'),
    rows.length ? asCards(h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, ['When', 'Who', 'Table', 'Record', 'Change', ''].map(t => h('th', {}, t)))), body))) : h('p', { class: 'muted' }, 'No changes recorded yet.')];
}

// ---------- shell and routing ----------
let navId = 0; // only the newest navigation may draw: a slow page must not overwrite the one clicked after it
async function route() {
  const mine = ++navId;
  Offline.beginPage();
  const [page, rawId] = location.hash.slice(2).split('?')[0].split('/');
  const id = rawId && decodeURIComponent(rawId), name = page || landing();
  if (!canOpen(name)) { location.hash = '#/' + landing(); return; }
  if (name === 'batch') { location.replace('#/plans?do=make'); return; } // old address
  if (name === 'compare') { location.replace(location.hash.replace('compare', 'costs')); return; } // old address
  if (id === 'new' && TABLES[name]?.newHref) { location.replace(TABLES[name].newHref); return; }
  document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', a.dataset.p === (name === 'plugins' ? location.hash.slice(2).split('?')[0]
    : name === 'web' ? 'web/pages' : name)));
  const here = document.querySelector('nav a.on')?.closest('details');
  if (here) here.open = true;
  refCache = {};
  const main = $('#main');
  main.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
  try {
    await loadNames();
    const cfg = TABLES[name];
    const out = name === 'overview' ? await overviewPage() : name === 'costs' ? await costsPage() : name === 'plans' ? await plansPage(id)
      : name === 'web' ? await webPage(id, location.hash.slice(2).split('?')[0].split('/')[2]) : name === 'sell' ? await sellPage() : name === 'report' ? await reportPage() : name === 'stock' ? await stockPage() : name === 'users' ? await usersPage(id) : name === 'library' ? await libraryPage(id) : name === 'history' ? await historyPage() : name === 'plugins' ? await pluginsPage(location.hash.slice(2).split('?')[0].split('/').slice(1).map(decodeURIComponent)) : name === 'settings' && !id ? await settingsPage()
      : cfg ? (id ? await (cfg.page ? cfg.page(id) : recordPage(cfg, name, id)) : await listPage(cfg, name)) : [h('p', {}, 'Page not found')];
    if (mine === navId) { main.replaceChildren(...out.flat(Infinity)); Offline.pageDone(); // pages may nest groups of elements
      const asked = hashParam('section');
      if (asked) { history.replaceState(null, '', location.hash.split('?')[0]); jumpTo(asked, mine); } // once: a later redraw must not jump again
    }
  } catch (e) { if (mine === navId) main.replaceChildren(h('p', { class: 'note err' }, e.message)); }
}

// opens and scrolls to the section the search asked for; some are drawn a moment after the page (the report)
function jumpTo(title, mine, tries = 30) {
  if (mine !== navId) return;
  const head = [...document.querySelectorAll('#main h3')].find(e => e.textContent.trim().startsWith(title));
  // some sections are drawn only when they hold something (a day's sales, completed plans)
  if (!head) { // the time only runs out once the page has stopped loading; a failed load already says why
    const loading = [...document.querySelectorAll('#main .msg')].some(m => m.textContent === 'Loading…');
    if (loading || tries) setTimeout(() => jumpTo(title, mine, loading ? tries : tries - 1), 150);
    else if (!document.querySelector('#main .msg.err')) note(`Nothing to show under “${title}” right now`);
    return;
  }
  for (let d = head.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
  head.scrollIntoView({ block: 'start' });
}
// A result of the search. On the page already shown it only scrolls: redrawing would drop what is typed and not saved.
function openFound(href) {
  const page = hash => hash.split('?')[0].replace(/^(#\/?)?$/, '#/' + landing());
  if (page(href) !== page(location.hash)) { scrollTo(0, 0); location.hash = href; return; }
  const title = new URLSearchParams(href.split('?')[1]).get('section');
  if (title) jumpTo(title, navId); else scrollTo(0, 0);
}
// what the search can find: the pages this person may open, their sections, and for editors every SKU
async function searchEntries(groups, early) {
  const name = {}, entries = [];
  const add = (page, label, sub) => { name[page] = label; entries.push({ label, sub, href: '#/' + page }); };
  for (const [group, items] of groups) for (const [p, label] of items) add(p, label, items.length === 1 ? 'Page' : group);
  for (const [p, label] of [['sales', 'Sales'], ['skus', 'SKUs'], ['adjustments', 'Adjustments']]) if (canOpen(p)) add(p, label, 'Page');
  if (canOpen('web')) for (const [p, label] of [['web/posts', 'Posts'], ['web/calendar', 'Calendar'], ['web/media', 'Media'], ['web/menus', 'Menus'], ['web/site', 'Look & publish']]) add(p, label, 'Website');
  for (const [page, title, editors] of SECTIONS)
    if (canOpen(page.split('/')[0]) && (!editors || isEditor())) entries.push({ label: title, sub: name[page], href: `#/${page}?section=${encodeURIComponent(title)}` });
  early([...entries]); // pages and sections are found at once, while the SKUs are still on their way
  if (canOpen('skus')) {
    try { // offline: the copies kept from the lists; without them, pages and sections are still found
      const skus = await api(listUrl(TABLES.skus, 'skus'));
      const products = await api(PRODUCT_NAMES).catch(() => []);
      const called = Object.fromEntries(products.map(t => [t.product_id, t.name]));
      for (const s of skus) entries.push({ label: `${called[s.product_id] || s.product_id} (${fmt(s.size_value)} ${s.size_unit})`, sub: `SKU · ${s.sku}`, href: `#/skus/${encodeURIComponent(s.sku)}` });
    } catch { /* not available offline */ }
  }
  return entries;
}
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
// ⌘← ⌘→ (also ⌘[ ⌘] and Alt+arrows) go back and forward in the installed app, unless the key is for a field; Escape closes the menu
function navKeys(e) {
  if (e.key === 'Escape') document.body.classList.remove('navopen');
  if (!installed() || e.target.closest?.('input, textarea, select') || e.target.isContentEditable) return;
  const mod = e.metaKey || e.ctrlKey, k = e.key;
  const dir = (mod && (k === 'ArrowLeft' || k === '[')) || (e.altKey && k === 'ArrowLeft') ? -1 : (mod && (k === 'ArrowRight' || k === ']')) || (e.altKey && k === 'ArrowRight') ? 1 : 0;
  if (dir) { e.preventDefault(); history.go(dir); }
}
async function shell() {
  try { me = await api('/saulaya/me'); }
  catch (e) {
    if (/^Not available offline/.test(e.message)) return noConnectionScreen(); // no connection and nothing saved yet: stay logged in
    return logout(e.message === 'Not allowed' ? 'This account has no role yet. Ask an admin.' : e.message);
  }
  Offline.init({ userId: me.id }); // from here on the cache and the queue are this user's
  await loadPlugins();
  const groups = [...NAV.map(([group, items]) => [group, [...items.filter(([p]) => canOpen(p.split('/')[0])),
    ...(group === 'Admin' && pluginsOverview() ? [['plugins', 'Plugins']] : [])]]), ['Plugins', pluginNav()]].filter(([, items]) => items.length);
  // one menu everywhere: a sidebar on a wide screen, a drawer behind ☰ on a phone. A group of one page is a link to it.
  const closeNav = () => document.body.classList.remove('navopen');
  const link = ([p, l], cls) => h('a', { href: '#/' + p, 'data-p': p, class: cls, onclick: () => { closeNav(); scrollTo(0, 0); } }, l);
  const menu = groups.map(([group, items]) => items.length === 1 ? link([items[0][0], group], 'ng solo')
    : h('details', { class: 'ngroup' }, h('summary', { class: 'ng' }, group), items.map(i => link(i))));
  // back and forward: an installed app has no browser buttons for them
  const hist = () => installed() ? h('span', { class: 'hist' }, h('button', { type: 'button', 'aria-label': 'Back', title: 'Back (⌘←)', onclick: () => history.back() }, '‹'),
    h('button', { type: 'button', 'aria-label': 'Forward', title: 'Forward (⌘→)', onclick: () => history.forward() }, '›')) : '';
  const search = () => searchBox({ load: early => searchEntries(groups, early), go: href => { closeNav(); openFound(href); } });
  $('#app').replaceChildren(h('div', { class: 'shell' },
    h('header', { class: 'top' }, h('button', { type: 'button', class: 'burger', 'aria-label': 'Menu', onclick: () => document.body.classList.toggle('navopen') }, '☰'),
      h('b', {}, 'Saulaya'), hist(), search()),
    h('div', { class: 'backdrop', onclick: closeNav }),
    h('nav', {}, h('div', { class: 'navhead' }, h('h1', {}, 'Saulaya'), hist()), search(), menu,
      h('div', { class: 'who' }, h('span', {}, me.name.split(' ')[0]), h('small', {}, me.role)),
      h('button', { onclick: askLogout }, 'Log out')),
    h('main', { id: 'main' }), h('div', { id: 'msg' })));
  addEventListener('keydown', navKeys); // the same function each time: added once
  mountOfflineBar();
  route();
  Offline.prefetch([...Object.entries(TABLES).filter(([n, c]) => Array.isArray(c.list) && canOpen(n)).map(([n, c]) => listUrl(c, n)),
    ...(canOpen('skus') ? NAME_URLS : [])]).catch(() => {}); // the names the search shows for SKUs
}
function noConnectionScreen() {
  $('#app').replaceChildren(h('div', { class: 'card login' }, h('h2', {}, 'Saulaya'),
    h('p', {}, 'No connection, and nothing is saved on this phone yet. Connect once and open the app to use it offline.'),
    h('button', { class: 'primary', type: 'button', onclick: () => location.reload() }, 'Try again')));
}

function loginScreen(problem) {
  const email = h('input', { type: 'email', required: true, autocomplete: 'username' });
  const pass = h('input', { type: 'password', required: true, autocomplete: 'current-password' });
  const msg = h('div', { id: 'msg', style: 'position:static' }, problem ? h('div', { class: 'note err' }, problem) : '');
  $('#app').replaceChildren(h('form', { class: 'card login', onsubmit: async ev => {
    ev.preventDefault();
    try {
      const r = await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.value, password: pass.value, mode: 'json' }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.errors?.[0]?.message || 'Login failed');
      setTokens(j.data); shell();
    } catch (e) { msg.replaceChildren(h('div', { class: 'note err' }, e.message)); }
  } }, h('h2', {}, 'Saulaya'), fieldRow({ k: 'email' }, email), fieldRow({ k: 'password' }, pass),
  h('button', { class: 'primary', type: 'submit' }, 'Log in'), msg));
}

function start(problem) { if (tok) shell(); else loginScreen(problem); }
addEventListener('hashchange', () => { if ($('#main')) route(); });
start();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {}); // the app opens without a connection (sw.js)
