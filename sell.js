'use strict';
// Sales calculator: Sell, Report and Stock. Ported from the old sales form (Apps Script) onto the Saulaya API.
// Loaded before app.js; it uses h(), api(), fieldRow(), eur and `me` from there, only after the page has started.

// ---------- dates (always France time, like the server) ----------
const PARIS = 'Europe/Paris';
const parisToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: PARIS, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const parisNowHM = () => new Intl.DateTimeFormat('en-GB', { timeZone: PARIS, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(new Date());
const addDays = (ymd, n) => { const d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function presetRange(name) {
  const t = parisToday(), monday = addDays(t, -((new Date(t + 'T00:00:00Z').getUTCDay() + 6) % 7));
  const first = t.slice(0, 8) + '01', prevLast = addDays(first, -1), prevFirst = prevLast.slice(0, 8) + '01';
  return { today: [t, t], yesterday: [addDays(t, -1), addDays(t, -1)], thisweek: [monday, t], lastweek: [addDays(monday, -7), addDays(monday, -1)],
    thismonth: [first, t], lastmonth: [prevFirst, prevLast], last7: [addDays(t, -6), t], last30: [addDays(t, -29), t], thisyear: [t.slice(0, 4) + '-01-01', t],
    all: [ALL_TIME, t] }[name] || null;
}
const ALL_TIME = '2000-01-01'; // before the first sale
const round2 = n => Math.round(n * 100) / 100;
const newId = () => crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2) + '00000000';
const clone = o => JSON.parse(JSON.stringify(o));
const lsGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode: the queue just is not kept */ } };
const skuLabel = s => `${s.name} (${s.size})`;
const msgEl = () => h('div', { class: 'msg' });
const say = (el, text, cls = '') => { el.className = 'msg ' + cls; el.textContent = text; };
const opt = (value, text, selected) => h('option', { value, selected: !!selected }, text);

let sellState = null; // built once per login so the cart and the queue survive moving between pages
function resetSell() { sellState = null; }

// ---------- Sell ----------
const hashParam = k => new URLSearchParams(location.hash.split('?')[1]).get(k);
async function sellPage() {
  const edit = hashParam('edit'); // "Edit in Sell" on a sale's page
  const [skus, recent, sale] = await Promise.all([api('/saulaya/sell/skus'),
    api('/saulaya/sell/recent').catch(() => null), // selling must not depend on it
    edit ? api('/saulaya/sell/order/' + encodeURIComponent(edit)).catch(e => (note(e.message, true), null)) : null]);
  sellState ||= makeSell();
  sellState.setSkus(skus);
  if (recent) sellState.setRecent(recent);
  if (edit) history.replaceState(null, '', '#/sell'); // a reload must not load it into the cart again
  if (sale) sellState.openSale(sale);
  return [h('h2', {}, 'Sell'), sellState.el];
}

// A saved sale, read-only: changes go through Sell, so there is one set of rules and one log.
async function salePage(id) {
  const [sale, skus] = await Promise.all([api('/saulaya/sell/order/' + encodeURIComponent(id)), api('/saulaya/sell/stock')]);
  const d = sale.data, names = Object.fromEntries(skus.map(s => [s.sku, skuLabel(s)]));
  const total = l => l.gift || l.price == null ? null : round2(l.quantity * l.price * (1 - d.discount / 100));
  const requestId = newId();
  const del = async () => {
    if (!confirm(`Delete ${sale.sale_id}? It is removed from the sales and logged.`)) return;
    try {
      await api('/saulaya/sell/delete-order', { method: 'POST', body: { sale_id: sale.sale_id, request_id: requestId } });
      location.hash = '#/sales'; note('Deleted');
    } catch (e) { note(e.message, true); }
  };
  const doneId = newId();
  const done = async () => {
    try {
      await api('/saulaya/sell/done-order', { method: 'POST', body: { sale_id: sale.sale_id, request_id: doneId } });
      await route(); note('Marked done: it counts as a sale of today');
    } catch (e) { note(e.message, true); }
  };
  return [h('h2', {}, h('a', { class: 'crumb', href: '#/sales' }, 'Sales'), ' › ', sale.sale_id),
    d.pending ? h('div', { class: 'banner' }, h('span', {}, 'Pending order: stock held, not in the sales figures yet.'), h('button', { class: 'primary', type: 'button', onclick: done }, 'Mark done')) : '',
    h('div', { class: 'stats' }, tile('Total', eur.format(round2(d.items.reduce((a, l) => a + (total(l) || 0), 0))), 'strong'),
      tile('Date', d.date), tile('Channel', d.channel), d.discount ? tile('Discount', d.discount + '%') : ''),
    h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Product'), h('th', { class: 'num' }, 'Qty'), h('th', { class: 'num' }, 'Unit price'), h('th', { class: 'num' }, 'Line total'))),
      h('tbody', {}, d.items.map(l => h('tr', {}, h('td', {}, names[l.sku] || l.sku), h('td', { class: 'num' }, l.quantity),
        h('td', { class: 'num' }, l.gift ? 'gift' : l.price == null ? 'no price' : eur.format(l.price)), h('td', { class: 'num' }, total(l) == null ? '' : eur.format(total(l)))))))),
    d.notes ? h('p', {}, d.notes) : '',
    h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'button', onclick: () => { location.hash = '#/sell?edit=' + encodeURIComponent(sale.sale_id); } }, 'Edit in Sell'),
      h('span', { class: 'sp' }), h('button', { class: 'danger', type: 'button', onclick: del }, 'Delete'))];
}

function makeSell() {
  const STORE = 'pendingOrders:' + me.id;
  let skus = [], serverStock = {}, cart = [], editingId = null, orders = [], sending = false;
  try { orders = JSON.parse(lsGet(STORE) || '[]').map(o => o.state === 'sending'
    ? { ...o, state: 'error', retry: true, error: 'The page closed before a reply arrived. Retry is safe.' } : o); } catch { orders = []; }

  const find = sku => skus.find(s => s.sku === sku);
  const label = sku => { const s = find(sku); return s ? skuLabel(s) : sku; };
  const qtyOf = (data, sku) => data ? data.items.filter(i => i.sku === sku).reduce((t, i) => t + i.quantity, 0) : 0;
  // stock shown = last known server value minus whatever is still waiting to be sent
  const pendingDelta = sku => orders.reduce((d, o) => {
    if (o.state !== 'queued' && o.state !== 'sending') return d;
    return d + (o.op === 'delete' ? 0 : qtyOf(o.data, sku)) - (o.op === 'create' ? 0 : qtyOf(o.confirmed, sku));
  }, 0);
  const shown = sku => (serverStock[sku] || 0) - pendingDelta(sku);
  function calc(data) {
    let sub = 0, total = 0, unpriced = false;
    for (const l of data.items) {
      if (l.gift) continue;
      if (l.price == null) { unpriced = true; continue; }
      sub += l.quantity * l.price; total += round2(l.quantity * l.price * (1 - data.discount / 100));
    }
    return { sub: round2(sub), total: round2(total), disc: round2(sub - total), unpriced };
  }
  const persist = () => lsSet(STORE, JSON.stringify(orders.filter(o => o.state !== 'ok')));

  // ----- add item -----
  const pickers = h('div', { class: 'pickers' }); // one dropdown per category; choosing in one clears the others
  let picked = '';
  function drawPickers() {
    const groups = new Map();
    for (const s of skus) { const c = s.category || 'Other'; if (!groups.has(c)) groups.set(c, []); groups.get(c).push(s); }
    if (!find(picked)) picked = '';
    pickers.replaceChildren(...[...groups].map(([category, list]) => {
      const el = h('select', { onchange: () => { picked = el.value; pickers.querySelectorAll('select').forEach(o => { if (o !== el) o.value = ''; }); say(addMsg, ''); refreshProduct(); } },
        opt('', 'Choose…'), list.map(s => opt(s.sku, skuLabel(s), s.sku === picked)));
      return fieldRow({ l: category }, el);
    }));
  }
  const stockHint = h('div', { class: 'hint' });
  const qty = h('input', { type: 'number', min: 1, step: 1, value: 1, inputmode: 'numeric' });
  const price = h('input', { type: 'number', min: 0, step: 'any', inputmode: 'decimal', placeholder: 'catalogue price' });
  const gift = h('input', { type: 'checkbox', onchange: () => { price.disabled = gift.checked; refreshProduct(); } });
  const addMsg = msgEl();
  const current = () => find(picked);
  function refreshProduct() {
    const s = current();
    if (!s) { price.value = ''; stockHint.textContent = ''; return drawQuick(); }
    price.value = gift.checked || s.price == null ? '' : s.price;
    const n = shown(s.sku), low = n <= s.low_stock_at;
    stockHint.textContent = `In stock: ${n}${low ? ' (low)' : ''}`;
    stockHint.className = 'hint' + (low ? ' warnText' : '');
    drawQuick();
  }
  // what the "Add item" fields say, or null with the reason shown
  function readLine() {
    const s = current(), bad = text => { say(addMsg, text, 'err'); return null; };
    say(addMsg, '');
    if (!s) return bad('Choose a product.');
    const q = Number(qty.value);
    if (!Number.isInteger(q) || q < 1) return bad('Quantity must be a whole number.');
    const isGift = gift.checked, p = isGift || price.value === '' ? null : Number(price.value);
    if (p !== null && (isNaN(p) || p < 0)) return bad('Invalid price.');
    return { sku: s.sku, quantity: q, price: p, gift: isGift };
  }
  const clearItem = () => { qty.value = 1; gift.checked = false; price.disabled = false; }; // gifting never carries over by accident
  function addToCart() {
    const line = readLine();
    if (!line) return;
    const same = cart.find(l => l.sku === line.sku && !!l.gift === line.gift && l.price === line.price);
    if (same) same.quantity += line.quantity; else cart.push(line);
    clearItem(); refreshProduct(); renderCart();
  }
  // one tap: the item above, saved at once as a paid sale of today, with no discount; the cart is left alone
  const quick = h('button', { type: 'button', class: 'quick', onclick: quickSale });
  function drawQuick() {
    const q = Number(qty.value), p = price.value === '' ? null : Number(price.value);
    quick.disabled = !current() || gift.checked;
    quick.textContent = quick.disabled ? 'Quick sale' : p == null ? 'Quick sale · no price' : `Quick sale · ${eur.format(round2(q * p))}`;
  }
  function quickSale() {
    const line = readLine();
    if (!line || line.gift) return;
    const data = { items: [line], discount: 0, date: parisToday(), channel: editingId ? 'Market' : readChannel(), notes: '', pending: false };
    // the product is unpicked, so a second tap cannot sell it twice
    picked = ''; pickers.querySelectorAll('select').forEach(o => { o.value = ''; }); clearItem();
    queueNew(data);
    note(`Quick sale: ${line.quantity} × ${label(line.sku)}${line.price == null ? '' : ', ' + eur.format(round2(line.quantity * line.price))}`);
  }

  // ----- cart -----
  const cartList = h('ul', { class: 'cart' });
  const emptyNote = h('p', { class: 'muted' }, 'Nothing added yet.');
  const discount = h('select', { onchange: () => renderCart() }, opt('0', 'No discount'), opt('10', '10%'), opt('15', '15%'), opt('20', '20%'));
  const date = h('input', { type: 'date', required: true, value: parisToday() });
  const channel = h('select', { onchange: () => { otherWrap.hidden = channel.value !== 'Other'; } },
    ['Market', 'Organic', 'Online', 'Other'].map(c => opt(c, c)));
  const other = h('input', { type: 'text', maxlength: 50, placeholder: 'e.g. friends, gift shop' });
  const otherWrap = h('div', { hidden: true }, fieldRow({ l: 'Other channel' }, other));
  const notes = h('textarea', { rows: 2, placeholder: 'optional' });
  const submit = h('button', { class: 'primary', type: 'submit', disabled: true }, 'Save sale');
  const order = h('input', { type: 'checkbox', onchange: () => renderCart() }); // unticked = an ordinary sale
  const tSub = h('b', {}, '€0.00'), tDisc = h('b', {}, '−€0.00'), tTotal = h('b', {}, '€0.00');
  const unpricedNote = h('p', { class: 'hint', hidden: true }, 'Items without a price are not counted in the total.');
  const bannerText = h('span');
  const banner = h('div', { class: 'banner', hidden: true }, bannerText, h('button', { type: 'button', onclick: () => resetCart() }, 'Cancel'));
  const lineText = l => `${l.quantity} × ${label(l.sku)}${l.gift ? ' — gift' : l.price == null ? ' — no price' : ' @ ' + eur.format(l.price)}`;

  function renderCart() {
    cartList.replaceChildren(...cart.map((l, i) => h('li', {}, h('span', {}, lineText(l)),
      h('button', { type: 'button', title: 'Remove', onclick: () => { cart.splice(i, 1); renderCart(); } }, '✕'))));
    emptyNote.hidden = cart.length > 0;
    const c = calc({ items: cart, discount: Number(discount.value) });
    tSub.textContent = eur.format(c.sub); tDisc.textContent = '−' + eur.format(c.disc); tTotal.textContent = eur.format(c.total);
    unpricedNote.hidden = !c.unpriced;
    submit.disabled = !cart.length;
    submit.textContent = editingId ? 'Save changes' : order.checked ? 'Save pending order' : 'Save sale';
  }
  const readChannel = () => channel.value === 'Other' ? other.value.trim() || 'Other' : channel.value;
  const readForm = () => ({ items: clone(cart), discount: Number(discount.value), date: date.value, channel: readChannel(), notes: notes.value, pending: order.checked });
  function setChannel(ch) {
    if (['Market', 'Organic', 'Online'].includes(ch)) { channel.value = ch; other.value = ''; }
    else { channel.value = 'Other'; other.value = ch === 'Other' ? '' : ch || ''; }
    otherWrap.hidden = channel.value !== 'Other';
  }
  function loadIntoCart(data) {
    // an older sale may have a discount the list does not offer: keep it rather than silently dropping it
    if (![...discount.options].some(o => o.value === String(data.discount))) discount.append(h('option', { value: String(data.discount), 'data-extra': '' }, data.discount + '%'));
    cart = clone(data.items); discount.value = String(data.discount); date.value = data.date; setChannel(data.channel);
    notes.value = data.notes || ''; notes.closest('details').open = !!notes.value; order.checked = !!data.pending; renderCart();
  }
  function resetCart() {
    if (editingId) { date.value = parisToday(); setChannel('Market'); } // the edited sale's date must not carry over to the next one
    cart = []; editingId = null; discount.value = '0'; notes.value = ''; notes.closest('details').open = false; order.checked = false; other.value = ''; banner.hidden = true;
    discount.querySelectorAll('[data-extra]').forEach(o => o.remove()); renderCart();
  }
  const confirmReplace = () => !cart.length || confirm('Replace what is in the cart?');

  const form = h('form', { class: 'card', onsubmit: ev => {
    ev.preventDefault();
    if (!cart.length) return;
    const data = readForm();
    if (editingId) {
      const o = orders.find(x => x.id === editingId);
      if (!o || o.state !== 'ok') return resetCart();
      Object.assign(o, { data, op: 'edit', state: 'queued', reqId: newId(), error: null, warn: null });
      resetCart(); persist(); renderOrders(); refreshProduct(); pump();
    } else { resetCart(); queueNew(data); }
  } },
  banner, h('h3', { style: 'margin-top:0' }, 'Cart'), emptyNote, cartList,
  fieldRow({ l: 'Discount' }, discount),
  h('div', { class: 'stats tight' },
    h('div', { class: 'stat' }, h('span', {}, 'Subtotal'), tSub), h('div', { class: 'stat' }, h('span', {}, 'Discount'), tDisc),
    h('div', { class: 'stat strong' }, h('span', {}, 'Total'), tTotal)),
  unpricedNote,
  h('div', { class: 'grid two' }, fieldRow({ l: 'Date' }, date), fieldRow({ l: 'Channel' }, channel)),
  otherWrap, fieldRow({ k: 'notes', l: 'Notes' }, notes), h('label', { class: 'chk' }, order, ' Order, still pending (holds the stock; counts as a sale once marked done)'),
  h('div', { class: 'actions' }, submit));

  // ----- background queue: a sale is kept in the browser until the server confirms it -----
  function queueNew(data) {
    orders.unshift({ id: newId(), op: 'create', state: 'queued', reqId: newId(), data, confirmed: null, saleId: null, error: null, retry: false, warn: null });
    persist(); renderOrders(); refreshProduct(); pump();
  }
  // a sale the server already has
  const saved = ({ sale_id, data }) => ({ id: sale_id, op: 'create', state: 'ok', reqId: null, data, confirmed: clone(data), saleId: sale_id, error: null, retry: false, warn: null });
  function setRecent(list) {
    const here = new Map(orders.filter(o => o.saleId).map(o => [o.saleId, o]));
    // saved ones the server no longer lists were deleted elsewhere or are more than a day old
    orders = orders.filter(o => o.state !== 'ok' || o.op === 'delete' || o.id === editingId || list.some(s => s.sale_id === o.saleId));
    for (const s of list) {
      const o = here.get(s.sale_id);
      if (!o) orders.push(saved(s));
      else if (o.state === 'ok' && o.op !== 'delete') Object.assign(o, { data: s.data, confirmed: clone(s.data) });
    }
    const no = o => o.saleId ? Number(o.saleId.slice(2)) : Number.MAX_SAFE_INTEGER; // unsent first, then newest
    orders.sort((a, b) => no(b) - no(a));
    renderOrders();
  }
  function openSale(sale) {
    let o = orders.find(x => x.saleId === sale.sale_id);
    if (o && o.state !== 'ok') return note(`${sale.sale_id} still has a change waiting: see Recent sales.`, true);
    if (!o) orders.push(o = saved(sale)); else Object.assign(o, { data: sale.data, confirmed: clone(sale.data), op: 'create' });
    renderOrders(); startEdit(o);
  }
  function payloadFor(o) {
    const body = { request_id: o.reqId,
      items: o.data.items.filter(l => !l.gift).map(l => ({ sku: l.sku, quantity: l.quantity, unit_price: l.price == null ? '' : l.price })),
      gifts: o.data.items.filter(l => l.gift).map(l => ({ sku: l.sku, quantity: l.quantity })),
      discount_pct: o.data.discount, date: o.data.date, channel: o.data.channel, notes: o.data.notes, pending: !!o.data.pending };
    if (o.op === 'create') return ['/saulaya/sell/order', body];
    if (o.op === 'edit') return ['/saulaya/sell/edit-order', { ...body, sale_id: o.saleId }];
    if (o.op === 'done') return ['/saulaya/sell/done-order', { sale_id: o.saleId, request_id: o.reqId }];
    return ['/saulaya/sell/delete-order', { sale_id: o.saleId, request_id: o.reqId }];
  }
  async function send(o) {
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 25000);
    const [path, body] = payloadFor(o);
    let r;
    try { r = await api(path, { method: 'POST', body, signal: ctrl.signal }); }
    catch (e) {
      const transient = e.name === 'AbortError' || e instanceof TypeError || e.message === 'Server error';
      Object.assign(o, { state: 'error', retry: transient, error: e.name === 'AbortError' ? 'Timed out. It may or may not have been saved. Retry is safe.'
        : e instanceof TypeError ? 'No connection. Retry is safe.' : transient ? 'Server error. Retry is safe.' : 'Not saved: ' + e.message });
      return;
    } finally { clearTimeout(timer); }
    Object.assign(serverStock, r.on_hand || {});
    Object.assign(o, { state: 'ok', error: null, retry: false, warn: r.warnings?.length ? r.warnings.join(' ') : null });
    if (o.op === 'create') { o.saleId = r.sale_id; orders = orders.filter(x => x === o || x.saleId !== r.sale_id); } // it may have arrived with the recent list too
    if (o.op === 'done') Object.assign(o, { op: 'create', data: { ...o.data, pending: false, date: parisToday() } });
    if (o.op !== 'delete') o.confirmed = clone(o.data);
  }
  async function pump() {
    if (sending) return;
    const o = orders.find(x => x.state === 'queued');
    if (!o) return;
    sending = true; o.state = 'sending'; persist(); renderOrders(); refreshProduct();
    try { await send(o); } finally { sending = false; }
    if (o.state === 'error') note(o.error, true); // the list of sales may be off screen on a phone
    persist(); renderOrders(); refreshProduct(); pump();
  }
  const retry = o => { o.state = 'queued'; o.error = null; persist(); renderOrders(); pump(); };
  function revert(o) {
    if (o.state === 'error' && o.retry && !confirm('This change may already have been saved. Check the sales list. Revert anyway?')) return;
    if (!o.confirmed) orders = orders.filter(x => x !== o);
    else Object.assign(o, { data: clone(o.confirmed), op: 'create', state: 'ok', error: null, warn: null });
    persist(); renderOrders(); refreshProduct();
  }
  function recreate(o) {
    if (o.state === 'error' && o.retry && !confirm('This sale may already be saved. Check the sales list first. Continue?')) return;
    if (!confirmReplace()) return;
    orders = orders.filter(x => x !== o); resetCart(); loadIntoCart(o.data); persist(); renderOrders(); refreshProduct();
  }
  function startEdit(o) {
    if (!confirmReplace()) return;
    editingId = o.id; loadIntoCart(o.data); bannerText.textContent = 'Editing ' + o.saleId; banner.hidden = false;
    setTimeout(() => form.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0); // the page may not be drawn yet
  }
  function markDone(o) {
    if (editingId === o.id) resetCart();
    Object.assign(o, { op: 'done', state: 'queued', reqId: newId(), error: null, warn: null });
    persist(); renderOrders(); pump();
  }
  function del(o) {
    if (!confirm(`Delete ${o.saleId}? It is removed from the sales and logged.`)) return;
    if (editingId === o.id) resetCart();
    Object.assign(o, { op: 'delete', state: 'queued', reqId: newId(), error: null, warn: null });
    persist(); renderOrders(); refreshProduct(); pump();
  }
  const statusText = o => o.state === 'queued' ? (o.op === 'create' ? 'Waiting to send' : o.op === 'edit' ? 'Changes waiting to send' : o.op === 'done' ? 'Done, waiting to send' : 'Delete waiting to send')
    : o.state === 'sending' ? 'Sending…' : o.state === 'ok' ? (o.op === 'delete' ? 'Deleted' : 'Saved') : o.error || 'Failed';

  const ordersBox = h('div'), sessionCard = h('div', { class: 'card', hidden: true }, h('h3', { style: 'margin-top:0' }, 'Recent sales'),
    h('p', { class: 'hint' }, 'Yours from the last 24 hours, and anything still waiting to be sent.'), ordersBox);
  function renderOrders() {
    sessionCard.hidden = !orders.length;
    ordersBox.replaceChildren(...orders.map(o => {
      const deleted = o.op === 'delete' && o.state === 'ok';
      const acts = [];
      if (o.state === 'queued') acts.push(o.op === 'create' ? ['Edit', () => recreate(o)] : ['Cancel change', () => revert(o)]);
      if (o.state === 'ok' && o.op !== 'delete' && o.data.pending) acts.push(['Mark done', () => markDone(o)]);
      if (o.state === 'ok' && o.op !== 'delete') acts.push(['Edit', () => startEdit(o)], ['Delete', () => del(o)]);
      if (o.state === 'error') { if (o.retry) acts.push(['Retry', () => retry(o)]); acts.push(o.op === 'create' ? ['Recreate in cart', () => recreate(o)] : ['Revert change', () => revert(o)]); }
      const paid = o.data.items.some(i => !i.gift);
      return h('div', { class: 'order ' + (o.state === 'error' ? 'failed' : o.state === 'ok' ? 'done' : 'pending') + (deleted ? ' deleted' : '') },
        h('div', { class: 'top' }, h('span', {}, `${o.saleId || 'New sale'} · ${paid ? eur.format(calc(o.data).total) : 'gift only'}`), h('span', { class: 'status' }, statusText(o))),
        h('div', { class: 'lines' }, o.data.items.map(i => `${i.quantity} × ${label(i.sku)}${i.gift ? ' — gift' : i.price == null ? '' : ' @ ' + eur.format(i.price)}`).join('\n')),
        h('div', { class: 'meta' }, [o.data.date, o.data.channel, o.data.discount ? o.data.discount + '% off' : '', o.data.pending ? 'pending order' : ''].filter(Boolean).join(' · ')),
        o.warn ? h('div', { class: 'meta warnText' }, o.warn) : '',
        acts.length ? h('div', { class: 'acts' }, acts.map(([t, fn]) => h('button', { type: 'button', onclick: fn }, t))) : '');
    }));
  }

  addEventListener('beforeunload', ev => { if (sellState && orders.some(o => o.state !== 'ok')) { ev.preventDefault(); ev.returnValue = ''; } });

  const el = h('div', { class: 'sellgrid' },
    h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Add item'),
      pickers, stockHint,
      h('div', { class: 'grid two' },
        fieldRow({ l: 'Quantity' }, h('div', { class: 'qty' },
          h('button', { type: 'button', 'aria-label': 'Less', onclick: () => { qty.value = Math.max(1, (Number(qty.value) || 1) - 1); drawQuick(); } }, '−'), qty,
          h('button', { type: 'button', 'aria-label': 'More', onclick: () => { qty.value = (Number(qty.value) || 0) + 1; drawQuick(); } }, '+'))),
        fieldRow({ l: 'Unit price' }, h('div', { class: 'suffix' }, price, h('i', {}, '€')))),
      h('label', { class: 'chk' }, gift, ' Gift (free: logged as a stock adjustment, not a sale)'),
      h('div', { class: 'selladd' }, h('button', { type: 'button', onclick: addToCart }, 'Add to cart'), quick),
      h('p', { class: 'hint' }, 'Quick sale saves this one item at once: paid, today, no discount.'), addMsg),
    form, sessionCard);
  qty.addEventListener('input', drawQuick); price.addEventListener('input', drawQuick); drawQuick();

  return { el, setRecent, openSale, setSkus(list) {
    skus = list; serverStock = Object.fromEntries(list.map(s => [s.sku, s.on_hand]));
    drawPickers(); refreshProduct(); renderCart(); renderOrders(); pump();
  } };
}

// ---------- Report ----------
async function reportPage() {
  let last = null;
  const preset = h('select', { onchange: () => { if (preset.value !== 'custom') { applyPreset(); run(); } } },
    [['today', 'Today'], ['yesterday', 'Yesterday'], ['thisweek', 'This week (Mon–now)'], ['lastweek', 'Last week'], ['thismonth', 'This month'],
      ['lastmonth', 'Last month'], ['last7', 'Last 7 days'], ['last30', 'Last 30 days'], ['thisyear', 'This year'], ['all', 'All time'], ['custom', 'Custom']].map(([v, t]) => opt(v, t)));
  const mk = type => h('input', { type, oninput: () => { preset.value = 'custom'; } });
  const [from, to, fromT, toT] = [mk('date'), mk('date'), mk('time'), mk('time')];
  const out = h('div'), msg = msgEl();
  function applyPreset() { const r = presetRange(preset.value); if (r) { [from.value, to.value] = r; fromT.value = toT.value = ''; } }
  async function run() {
    say(msg, 'Loading…');
    try {
      const [report, bought] = await Promise.all([
        api('/saulaya/sell/report', { method: 'POST', body: { from: from.value, to: to.value, from_time: fromT.value, to_time: toT.value } }),
        isEditor() ? purchaseList() : null]); // analysts have no access to purchases
      last = report; say(msg, ''); render(last, bought);
    } catch (e) { say(msg, e.message, 'err'); }
  }
  const grid = (head, rows) => h('div', { class: 'tw', style: 'margin-top:6px' }, h('table', {}, h('thead', {}, h('tr', {}, head.map((t, i) => h('th', { class: i ? 'num' : '' }, t)))),
    h('tbody', {}, rows.map(r => h('tr', {}, r.map((c, i) => h('td', { class: i ? 'num' : '' }, String(c))))))));
  // Money in against money out for the same dates, then the purchases themselves.
  function spending(r, bought) {
    const all = r.from === ALL_TIME, list = bought.filter(p => all || inPeriod(p.purchased_on, r.from, r.to));
    const spent = sumTotals(list), left = round2(r.summary.net - spent);
    return [h('h3', { style: 'margin-top:0' }, 'Sales against spending'),
      h('div', { class: 'stats' }, tile('Sales (net)', eur.format(r.summary.net)), tile('Spent on purchases', eur.format(spent)),
        tile(left < 0 ? 'Still to earn back' : 'Ahead by', eur.format(Math.abs(left)), left < 0 ? 'bad' : 'strong')),
      h('p', { class: 'hint' }, 'Sales minus everything bought in these dates, including stock not yet used. Labour is not counted.'
        + (r.mode === 'time_entered' ? ' Purchases are matched by date only.' : '')),
      h('details', { open: list.length > 0 && list.length <= 10 }, h('summary', {}, `Purchases (${list.length})`),
        list.length ? table(list, p => `#/purchases/${p.id}`, { hide: ['id', 'shipping_fee'] }) : h('p', { class: 'muted' }, 'No purchases in this period.'))];
  }
  function render(r, bought) {
    const s = r.summary, notes = [];
    if (r.mode === 'time_entered') notes.push('Matched by time entered, not sale date.');
    if (s.unpriced_lines) notes.push(`${s.unpriced_lines} line(s) have no price: counted in units, not in revenue.`);
    if (r.truncated) notes.push('Very large period: the CSV holds the first 20,000 lines only.');
    out.replaceChildren(...[bought ? h('div', { class: 'card' }, spending(r, bought)) : '', h('div', { class: 'card' },
      h('h3', { style: 'margin-top:0' }, (r.from === ALL_TIME ? 'All time → ' + r.to : r.from + (r.to !== r.from ? ' → ' + r.to : '')) + (r.from_time || r.to_time ? ` (${r.from_time || '00:00'}–${r.to_time || '23:59'})` : '')),
      h('div', { class: 'stats' }, tile('Net revenue', eur.format(s.net)), tile('Orders', s.orders), tile('Units', s.units), tile('Average order', eur.format(s.avg_order)),
        tile('Before discounts', eur.format(s.gross)), tile('Discounts given', eur.format(s.discount)), s.gifted_units == null ? '' : tile('Gifted units', s.gifted_units)),
      notes.map(n => h('p', { class: 'hint' }, n)),
      !s.orders ? h('p', { class: 'muted' }, 'No sales in this period.') : [
        h('h3', {}, 'By product'), grid(['Product', 'Units', 'Net'], r.by_product.map(p => [`${p.name} (${p.size})`, p.units, eur.format(p.net)])),
        h('h3', {}, 'By channel'), grid(['Channel', 'Orders', 'Net'], r.by_channel.map(c => [c.channel, c.orders, eur.format(c.net)])),
        h('h3', {}, 'By day'), grid(['Day', 'Orders', 'Net'], r.by_day.map(d => [d.day, d.orders, eur.format(d.net)])),
        h('div', { class: 'actions' }, h('button', { type: 'button', onclick: () => downloadCsv(last) }, 'Download CSV'))])].filter(Boolean));
  }
  applyPreset();
  const form = h('div', { class: 'card' }, fieldRow({ l: 'Period' }, preset),
    h('div', { class: 'grid two' }, fieldRow({ l: 'From' }, from), fieldRow({ l: 'Until' }, to)),
    h('details', {}, h('summary', { class: 'muted' }, 'Time of day (optional)'),
      h('div', { class: 'grid two' }, fieldRow({ l: 'From time' }, fromT), fieldRow({ l: 'Until time' }, toT)),
      h('div', { class: 'actions' }, h('button', { type: 'button', onclick: () => { to.value = parisToday(); toT.value = parisNowHM(); preset.value = 'custom'; run(); } }, 'Until now')),
      h('p', { class: 'hint' }, 'With a time set, sales are matched by when they were entered, not by their sale date.')),
    h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'button', onclick: run }, 'Run report')), msg);
  setTimeout(run, 0);
  return [h('h2', {}, 'Report'), h('div', { class: 'reportgrid' }, form, out)];
}

// Semicolon-separated, comma decimals, UTF-8 with BOM: opens correctly in French Excel
function downloadCsv(r) {
  if (!r) return;
  const cols = ['sale_id', 'date', 'created_at', 'sku', 'product', 'size', 'quantity', 'unit_price', 'discount_pct', 'line_total', 'channel', 'notes'];
  const cell = v => {
    let s = typeof v === 'number' ? String(v).replace('.', ',') : String(v ?? '');
    if (/^[=+\-@]/.test(s) && typeof v !== 'number') s = "'" + s; // a cell that starts like a formula stays text
    return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [cols.join(';'), ...r.rows.map(row => cols.map(c => cell(row[c])).join(';'))];
  const a = h('a', { href: URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })), download: `sales_${r.from}_${r.to}.csv` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------- Stock ----------
async function stockPage(batchOnly) { // true: the Make a batch page (the form and every batch)
  const canEdit = isEditor();
  const [rows, batches] = await Promise.all([api('/saulaya/sell/stock'),
    canEdit && batchOnly ? api('/items/stock_batches?limit=-1&sort=-made_at,-id&fields=id,sku,made_at,quantity,batch_ref,from_plan') : []]);
  const reqIds = {};
  const shownRows = rows.filter(s => s.status === 'live' || (s.status === 'discontinued' ? s.on_hand > 0 : s.on_hand !== 0)); // draft, or discontinued with nothing left, stay out of the list
  // grouped by category; the Stock heading sorts within each group: first click low to high, next high to low, and so on
  let order = 0; // 0 = as listed, 1 = low first, -1 = high first
  const sortBtn = h('button', { type: 'button', onclick: () => { order = order === 1 ? -1 : 1; draw(); } });
  const body = h('div');
  const skuRow = s => h('div', { class: 'sk' },
    h('div', {}, h('div', {}, skuLabel(s), s.status !== 'live' ? h('span', { class: 'tag' }, s.status) : '', s.on_hand <= s.low_stock_at ? (s.status === 'live' ? h('span', { class: 'tag low' }, 'low') : s.status === 'discontinued' ? h('span', { class: 'tag last' }, 'last units') : '') : ''),
      h('small', {}, `in ${s.in} · sold ${s.sold} · adjusted ${s.adjusted}`)),
    h('div', { class: 'n' }, String(s.on_hand)));
  function draw() {
    sortBtn.textContent = 'Stock ' + (order === 1 ? '▲ low first' : order === -1 ? '▼ high first' : '(click to sort)');
    const groups = new Map();
    shownRows.forEach(s => { const k = s.category || 'Other'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(s); });
    body.replaceChildren(...[...groups].map(([cat, items]) => h('div', {}, h('h4', {}, cat),
      (order ? [...items].sort((a, b) => order * (Number(a.on_hand) - Number(b.on_hand))) : items).map(skuRow))));
  }
  draw();
  const list = h('div', { class: 'card' }, h('div', { style: 'display:flex;justify-content:space-between;align-items:center' }, h('h3', { style: 'margin-top:0' }, 'Stock on hand'), sortBtn),
    rows.length > shownRows.length ? h('p', { class: 'hint' }, `${rows.length - shownRows.length} draft or discontinued item(s) with no stock are hidden.`) : '', body);
  const skuSelect = () => h('select', {}, rows.map(s => opt(s.sku, skuLabel(s))));
  function stockForm(key, title, hint, path, fields, body, okText) {
    const msg = msgEl(), btn = h('button', { class: 'primary', type: 'submit' }, 'Save');
    const f = h('form', { class: 'card', oninput: () => { reqIds[key] = null; }, onsubmit: async ev => {
      ev.preventDefault();
      reqIds[key] ||= newId(); btn.disabled = true; say(msg, 'Saving…');
      try {
        const r = await api(path, { method: 'POST', body: { request_id: reqIds[key], ...body() } });
        reqIds[key] = null; await route(); note(okText(r)); // the page is redrawn: only a toast survives it
      } catch (e) { say(msg, 'Not saved: ' + e.message, 'err'); } finally { btn.disabled = false; }
    } }, h('h3', { style: 'margin-top:0' }, title), hint ? h('p', { class: 'hint' }, hint) : '', fields, h('div', { class: 'actions' }, btn), msg);
    return f;
  }
  if (!canEdit) return [h('h2', {}, 'Stock'), list];
  const planBtn = h('button', { class: 'primary', type: 'button', onclick: async () => {
    planBtn.disabled = true;
    try { await planDialog(rows); } catch (e) { note(e.message, true); } finally { planBtn.disabled = false; }
  } }, 'Plan batch');
  const today = () => h('input', { type: 'date', required: true, value: parisToday() });
  const [aSku, aQty, aDate, aBatch, aNotes] = [skuSelect(), h('input', { type: 'number', min: 1, step: 1, required: true }), today(), h('input', { type: 'text', maxlength: 50 }), h('input', { type: 'text', maxlength: 300 })];
  const [jSku, jQty, jDate, jReason] = [skuSelect(), h('input', { type: 'number', step: 1, required: true }), today(), h('input', { type: 'text', list: 'reasons', maxlength: 100, required: true, placeholder: 'e.g. Gift' })];
  const mSku = h('select', { required: true }, opt('', 'Choose…'), rows.map(s => opt(s.sku, skuLabel(s))));
  const mQty = h('input', { type: 'number', min: 1, step: 1, required: true }), mRef = h('input', { type: 'text', maxlength: 50 });
  const cards = {
    make: stockForm('make', 'Make a batch', 'Takes the ingredients (waste included), containers and labels for the units made out of stock. Refused if the recipe is incomplete (see Overview).', '/saulaya/make-batch',
      [fieldRow({ l: 'Product' }, mSku), h('div', { class: 'grid two' }, fieldRow({ l: 'Units made' }, mQty), fieldRow({ l: 'Batch ref (optional)' }, mRef))],
      () => ({ sku: mSku.value, units: Number(mQty.value), ref: mRef.value || null }), r => `Batch #${r.id} recorded: stock added, ingredients taken out`),
    add: stockForm('add', 'Add stock', 'For stock that was not made from a recipe: it does not take ingredients out. For a batch you made, use Make a batch.', '/saulaya/sell/add-stock',
      [fieldRow({ l: 'Product' }, aSku), h('div', { class: 'grid two' }, fieldRow({ l: 'Quantity' }, aQty), fieldRow({ l: 'Date' }, aDate)),
        fieldRow({ l: 'Batch ref (optional)' }, aBatch), fieldRow({ k: 'notes', l: 'Notes (optional)' }, aNotes)],
      () => ({ sku: aSku.value, quantity: Number(aQty.value), date: aDate.value, batch_ref: aBatch.value, notes: aNotes.value }), r => `Added. On hand now: ${r.on_hand}`),
    adjust: stockForm('adj', 'Adjust stock', 'Gifts, samples, breakage, recounts. Use a minus to remove.', '/saulaya/sell/adjust',
      [fieldRow({ l: 'Product' }, jSku), h('div', { class: 'grid two' }, fieldRow({ l: 'Change (+/−)' }, jQty), fieldRow({ l: 'Date' }, jDate)),
        fieldRow({ l: 'Reason' }, jReason), h('datalist', { id: 'reasons' }, ['Gift', 'Sample', 'Breakage', 'Recount'].map(r => h('option', { value: r })))],
      () => ({ sku: jSku.value, quantity_change: Number(jQty.value), date: jDate.value, reason: jReason.value }), r => `Saved. On hand now: ${r.on_hand}`),
  };
  if (batchOnly) return [h('h2', {}, 'Make a batch'), cards.make, h('h3', {}, 'Batches made'),
    h('p', { class: 'hint' }, 'Includes those marked as made on a plan. Click one to correct or remove it.'),
    table(batches.map(({ from_plan, ...b }) => ({ ...b, source: from_plan ? 'plan' : '' })), r => `#/stock_batches/${r.id}`, { hide: ['id'] })];
  const show = key => cards[key]?.scrollIntoView({ behavior: 'smooth', block: 'start' }); // below the list on a phone
  if (cards[hashParam('do')]) setTimeout(() => show(hashParam('do')), 0);
  return [h('div', { class: 'bar' }, h('h2', { style: 'margin:0' }, 'Stock'), h('span', { class: 'sp' }),
    h('button', { type: 'button', onclick: () => { location.hash = '#/batch'; } }, 'Make a batch'), planBtn),
    h('div', { class: 'sellgrid' }, list, h('div', {}, cards.add, cards.adjust))];
}
