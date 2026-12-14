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
const round2 = n => Math.round(+(n * 100).toFixed(6)) / 100; // toFixed first: 1.275 must round up, as the database does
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
// Sell's own queue is kept on the phone (pendingOrders:<user>); these let the offline bar count it and send it when the connection is back.
function sellWaiting() {
  let orders = []; try { orders = JSON.parse(lsGet('pendingOrders:' + me?.id) || '[]'); } catch { /* unreadable: nothing to count */ }
  return { waiting: orders.filter(o => o.state === 'queued' || o.state === 'sending').length, attention: orders.filter(o => o.state === 'error').length };
}
async function resumeSell() { if (!me) return; const n = sellWaiting(); if (n.waiting) { sellState ||= makeSell(); await sellState.pump(); } }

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
  return [sellState.el];
}

// A saved sale, read-only: changes go through Sell, so there is one set of rules and one log.
async function salePage(id) {
  const [sale, stock, selling] = await Promise.all([api('/saulaya/sell/order/' + encodeURIComponent(id)), api('/saulaya/sell/stock'), api('/saulaya/sell/skus')]);
  const d = sale.data, names = Object.fromEntries([...stock, ...selling].map(s => [s.sku, skuLabel(s)])); // made-to-order items are not on the stock list
  const total = l => l.gift || l.price == null ? null : round2(l.quantity * l.price * (1 - d.discount / 100));
  const costs = d.items.some(l => l.materials !== undefined); // the API sends costs to editors only
  const made = costs ? d.items.map(l => lineProfit(l, total(l))) : [];
  const sum = k => made.some(Boolean) ? eur.format(round2(made.reduce((a, m) => a + (m ? m[k] : 0), 0))) : '—';
  const money = (m, k) => h('td', { class: 'num' + (m && m[k] < 0 ? ' neg' : '') }, m ? eur.format(round2(m[k])) : '—');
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
      costs ? [tile('Profit before labour', sum('profit')), tile('Profit after labour', sum('after'))] : '',
      tile('Date', d.date, 'nowrap'), tile('Channel', d.channel), d.discount ? tile('Discount', d.discount + '%') : ''),
    asCards(h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Product'), h('th', { class: 'num' }, 'Qty'), h('th', { class: 'num' }, 'Unit price'), h('th', { class: 'num' }, 'Line total'),
      costs ? ['Materials', 'Profit', 'After labour'].map(t => h('th', { class: 'num' }, t)) : '')),
      h('tbody', {}, d.items.map((l, i) => h('tr', {}, h('td', {}, l.sku == null ? l.description : linkTo('skus', l.sku, names[l.sku] || l.sku)), h('td', { class: 'num' }, l.quantity),
        h('td', { class: 'num' }, l.gift ? 'gift' : l.price == null ? 'no price' : eur.format(l.price)), h('td', { class: 'num' }, total(l) == null ? '' : eur.format(total(l))),
        costs ? [money(made[i], 'materials'), money(made[i], 'profit'), money(made[i], 'after')] : '')))))),
    costs ? h('p', { class: 'hint' }, 'Materials are what the ingredients, jar and label cost when it was sold. After labour also takes off the making time.'
      + (made.includes(null) ? ' Lines shown as — have no price or an incomplete recipe, and are left out.' : '')) : '',
    d.notes ? h('p', {}, d.notes) : '',
    h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'button', onclick: () => { location.hash = '#/sell?edit=' + encodeURIComponent(sale.sale_id); } }, 'Edit in Sell'),
      h('span', { class: 'sp' }), h('button', { class: 'danger', type: 'button', onclick: del }, 'Delete'))];
}

function makeSell() {
  const STORE = 'pendingOrders:' + me.id;
  let skus = [], serverStock = {}, cart = [], editingId = null, orders = [], sending = false;
  let held = false; // a send found no connection: nothing is tried again until the phone is online
  let inFlight = null; // the id this copy of the app is sending
  let view = 'sell', draft = null, delId = null, lastSold = null; // which screen, the sale edited in place, the one asked about, the last new one
  try { orders = JSON.parse(lsGet(STORE) || '[]').map(o => o.state === 'sending'
    ? { ...o, state: 'error', retry: true, error: 'The page closed before a reply arrived. Retry is safe.' } : o); } catch { orders = []; }

  const find = sku => skus.find(s => s.sku === sku);
  const label = line => { if (line.sku == null) return line.description; const s = find(line.sku); return s ? skuLabel(s) : line.sku; }; // a one-off has no sku, only a name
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
  // another open copy of the app changed the unsent sales: take its list in, or the next save here would wipe them
  addEventListener('storage', e => {
    if (e.key !== STORE) return;
    try { orders = mergeSales(orders, JSON.parse(e.newValue || '[]'), inFlight); } catch { return; }
    renderOrders(); refreshProduct();
  });

  const money = n => eur.format(n);
  const btn = (cls, text, onclick, attrs = {}) => h('button', { type: 'button', class: cls, onclick, ...attrs }, text);

  // ----- product: category chips, product tiles, size switch -----
  const cats = h('div', { class: 'chipsrow', role: 'group', 'aria-label': 'Product types' });
  const tiles = h('div', { class: 'opts', role: 'group', 'aria-label': 'Product' });
  const sizes = h('div', { class: 'seg', role: 'group', 'aria-label': 'Size' });
  let category = '', picked = ''; // picked is a sku; nothing is picked until tapped, so nothing sells by accident
  const ONE_OFF = ' one-off'; // picked for a one-off: sold with a name and price, not a product in stock (only in an internal category, like Market)
  const catOf = s => s.category || 'Other';
  const productOf = s => s.product_id ?? s.name;
  function pick(sku) {
    if (sku === ONE_OFF) { gift.checked = false; price.disabled = false; } // its gift box is hidden: a tick left from the last product must not block the price
    picked = sku; say(addMsg, ''); refreshProduct(); drawPicker();
  }
  function drawPicker() {
    const names = [...new Set(skus.map(catOf))];
    if (!names.includes(category)) category = names[0] || '';
    if (!find(picked) && picked !== ONE_OFF) picked = '';
    const internal = skus.some(s => catOf(s) === category && s.internal);
    if (picked === ONE_OFF && !internal) picked = '';
    cats.replaceChildren(...names.map(c => btn('cc' + (c === category ? ' on' : ''), c, () => { category = c; pick(''); }, { 'aria-pressed': String(c === category) })));
    const products = new Map();
    for (const s of skus.filter(s => catOf(s) === category)) { const k = productOf(s); if (!products.has(k)) products.set(k, []); products.get(k).push(s); }
    const cur = current();
    tiles.replaceChildren(...[...products].map(([k, list]) => {
      const on = !!cur && productOf(cur) === k;
      return btn('opt' + (on ? ' on' : ''), [h('span', {}, list[0].name), h('i', { 'aria-hidden': 'true' }, on ? '●' : '○')],
        () => { if (!on) pick(list[0].sku); }, { 'aria-pressed': String(on) });
    }), internal ? btn('opt oneoff' + (picked === ONE_OFF ? ' on' : ''), [h('span', {}, 'One-off item…'), h('i', { 'aria-hidden': 'true' }, picked === ONE_OFF ? '●' : '○')],
      () => pick(ONE_OFF), { 'aria-pressed': String(picked === ONE_OFF) }) : '');
    const same = cur ? products.get(productOf(cur)) || [] : [];
    sizes.parentNode.hidden = same.length < 2;
    sizes.replaceChildren(...same.map(s => btn(s.sku === picked ? 'on' : '', s.size, () => pick(s.sku), { 'aria-pressed': String(s.sku === picked) })));
  }

  // ----- the picked item: units, price, gift -----
  const itemName = h('b', { class: 'itemname' });
  const stockHint = h('div', { class: 'hint' });
  const qty = h('input', { type: 'number', min: 1, step: 1, value: 1, inputmode: 'numeric', 'aria-label': 'Units', oninput: () => drawFoot() });
  const price = h('input', { type: 'number', min: 0, step: 'any', inputmode: 'decimal', placeholder: 'no price', 'aria-label': 'Unit price in euro', oninput: () => drawFoot() });
  const gift = h('input', { type: 'checkbox', onchange: () => { price.disabled = gift.checked; refreshProduct(); } });
  const stepQty = d => { qty.value = Math.max(1, (Number(qty.value) || 0) + d); drawFoot(); };
  const stepPrice = d => { if (gift.checked) return; price.value = Math.max(0, round2((Number(price.value) || 0) + d)); drawFoot(); };
  const addMsg = msgEl();
  const current = () => picked === ONE_OFF ? { sku: null, oneOff: true } : find(picked);
  const oneOffName = h('input', { type: 'text', maxlength: 100, list: 'oneoffs', placeholder: 'e.g. Decorative sack', 'aria-label': 'What is sold' });
  const oneOffNames = h('datalist', { id: 'oneoffs' }); // names sold before, from the recent sales
  const oneOffRow = h('div', { hidden: true }, fieldRow({ l: 'What is sold' }, oneOffName), oneOffNames);
  const giftRow = h('label', { class: 'chk' }, gift, ' Gift');
  const itemCard = h('div', { class: 'itemcard', hidden: true }, itemName, oneOffRow, stockHint,
    h('div', { class: 'row' }, h('b', {}, 'Units'), h('div', { class: 'stepper' },
      btn('round', '−', () => stepQty(-1), { 'aria-label': 'Fewer units' }), qty, btn('round', '+', () => stepQty(1), { 'aria-label': 'More units' }))),
    h('div', { class: 'row line' }, h('b', {}, 'Price €'), h('div', { class: 'stepper' },
      btn('pill', '−€1', () => stepPrice(-1), { 'aria-label': 'Lower price by 1 euro' }), price, btn('pill', '+€1', () => stepPrice(1), { 'aria-label': 'Raise price by 1 euro' }))),
    giftRow);
  const pickHint = h('p', { class: 'muted' }, 'Tap a product to sell it.');
  function refreshProduct() {
    const s = current();
    itemCard.hidden = !s; pickHint.hidden = !!s;
    if (!s) { price.value = ''; return drawFoot(); }
    const key = s.sku + (gift.checked ? ' gift' : ''); // a redraw (stock changed) must not undo a typed price
    if (itemCard.dataset.key !== key) price.value = gift.checked || s.price == null ? '' : s.price;
    itemCard.dataset.key = key;
    // a one-off: its name and price are typed; it is never a gift (a gift is stock given away)
    itemName.hidden = !!s.oneOff; oneOffRow.hidden = !s.oneOff; giftRow.hidden = !!s.oneOff;
    if (s.oneOff) {
      oneOffNames.replaceChildren(...[...new Set(orders.flatMap(o => o.data.items).filter(i => i.sku == null).map(i => i.description))].map(d => h('option', { value: d })));
      stockHint.textContent = 'Not taken from stock'; stockHint.className = 'hint'; return drawFoot();
    }
    itemName.textContent = skuLabel(s);
    if (s.made_to_order) { stockHint.textContent = 'Made to order'; stockHint.className = 'hint'; return drawFoot(); }
    const n = shown(s.sku), low = n <= s.low_stock_at;
    stockHint.textContent = `In stock: ${n}${low ? ' (low)' : ''}`;
    stockHint.className = 'hint' + (low ? ' warnText' : '');
    drawFoot();
  }
  // what the item fields say, or null with the reason shown
  function readLine() {
    const s = current(), bad = text => { say(addMsg, text, 'err'); return null; };
    say(addMsg, '');
    if (!s) return bad('Choose a product.');
    const q = Number(qty.value);
    if (!Number.isInteger(q) || q < 1) return bad('Quantity must be a whole number.');
    const isGift = gift.checked && !s.oneOff, p = isGift || price.value === '' ? null : Number(price.value);
    if (p !== null && (isNaN(p) || p < 0)) return bad('Invalid price.');
    if (s.oneOff) {
      const name = oneOffName.value.trim();
      if (!name) return bad('Write what is sold.');
      if (p === null) return bad('A one-off needs a price.');
      return { sku: null, description: name.slice(0, 100), quantity: q, price: p, gift: false };
    }
    return { sku: s.sku, quantity: q, price: p, gift: isGift };
  }
  const clearItem = () => { qty.value = 1; gift.checked = false; price.disabled = false; oneOffName.value = ''; delete itemCard.dataset.key; }; // gifting never carries over by accident
  const merged = (list, line) => {
    const out = clone(list), same = out.find(l => l.sku === line.sku && l.description === line.description && !!l.gift === line.gift && l.price === line.price);
    if (same) same.quantity += line.quantity; else out.push(line);
    return out;
  };
  function addToCart() {
    const line = readLine();
    if (!line) return;
    cart = merged(cart, line); lastSold = null;
    picked = ''; clearItem(); drawPicker(); refreshProduct(); renderCart();
  }

  // ----- the two buttons pinned under the thumb -----
  const addSum = h('small'), quickSum = h('small'), quickLabel = h('span', {}, 'Quick sell');
  const add = btn('addbtn', [h('span', {}, 'Add to cart'), addSum], addToCart);
  const quick = btn('quick', [quickLabel, quickSum], quickSale);
  // after adding, with nothing picked, the two buttons make way for the cart's own Sell
  const footSell = btn('footsell', '', () => form.requestSubmit(), { hidden: true });
  // Quick sell takes the cart along, except while a saved sale is being changed
  const withCart = () => cart.length > 0 && !editingId;
  function drawFoot() {
    const s = current(), q = Number(qty.value), p = price.value === '' ? null : Number(price.value);
    footSell.hidden = !!s || !cart.length; add.hidden = quick.hidden = !footSell.hidden;
    footSell.textContent = submit.textContent;
    add.disabled = !s; quick.disabled = !s || gift.checked;
    addSum.textContent = !s ? '' : gift.checked ? 'gift' : p == null ? 'no price' : money(round2(q * p));
    quickLabel.textContent = withCart() ? 'Quick sell all' : 'Quick sell';
    const items = [...(withCart() ? cart : []), { quantity: q, price: p, gift: false }];
    quickSum.textContent = quick.disabled ? '' : !withCart() && p == null ? 'no price' : money(calc({ items, discount: withCart() ? Number(discount.value) : 0 }).total);
  }
  // one tap. Alone: this item, paid, today, no discount. With a cart: the cart plus this item, with the cart's settings.
  function quickSale() {
    const line = readLine();
    if (!line || line.gift) return;
    const all = withCart();
    if (all && !date.value) return note('The cart has no date.', true);
    const data = all ? { ...readForm(), items: merged(cart, line) }
      : { items: [line], discount: 0, date: parisToday(), channel: editingId ? 'Market' : readChannel(), notes: '', pending: false };
    // the product is unpicked, so a second tap cannot sell it twice
    picked = ''; clearItem();
    if (all) resetCart();
    queueNew(data); drawPicker();
    note(`Quick sell: ${data.items.map(i => `${i.quantity} × ${label(i)}`).join(', ')}${data.items.some(i => !i.gift && i.price != null) ? ', ' + money(calc(data).total) : ''}`);
  }

  // ----- cart -----
  const cartList = h('ul', { class: 'cartlines' });
  const emptyNote = h('p', { class: 'empty' }, 'Nothing added yet. Pick a product and press Add to cart.');
  const cartCount = h('span', { class: 'muted' });
  const discount = h('select', { onchange: () => renderCart() }, opt('0', 'No discount'), opt('10', '10%'), opt('15', '15%'), opt('20', '20%'));
  const date = h('input', { type: 'date', required: true, value: parisToday() });
  const channel = h('select', { onchange: () => { otherWrap.hidden = channel.value !== 'Other'; } },
    ['Market', 'Organic', 'Online', 'Other'].map(c => opt(c, c)));
  const other = h('input', { type: 'text', maxlength: 50, placeholder: 'e.g. friends, gift shop' });
  const otherWrap = h('div', { hidden: true }, fieldRow({ l: 'Other channel' }, other));
  const notes = h('textarea', { rows: 2, placeholder: 'optional' });
  const submit = h('button', { class: 'sellbtn', type: 'submit' }, 'Sell');
  const order = h('input', { type: 'checkbox', onchange: () => renderCart() }); // unticked = an ordinary sale
  const tSub = h('b'), tDisc = h('b'), tTotal = h('b', { class: 'big' });
  const unpricedNote = h('p', { class: 'hint', hidden: true }, 'Items without a price are not counted in the total.');
  const bannerText = h('span');
  const banner = h('div', { class: 'banner', hidden: true }, bannerText, btn('', 'Cancel', () => resetCart()));
  const soldText = h('span');
  const soldBox = h('div', { class: 'sold', role: 'status', hidden: true }, soldText, btn('pill', 'OK', () => { lastSold = null; drawSold(); }));

  function renderCart() {
    cartList.replaceChildren(...cart.map((l, i) => h('li', {},
      h('div', {}, h('b', {}, label(l)), h('small', {}, `${l.quantity} × ${l.gift ? 'gift' : l.price == null ? 'no price' : money(l.price)}`)),
      h('b', {}, l.gift ? 'gift' : l.price == null ? '' : money(round2(l.quantity * l.price))),
      btn('rm', '×', () => { cart.splice(i, 1); renderCart(); }, { 'aria-label': `Remove ${label(l)} from cart` }))));
    emptyNote.hidden = cart.length > 0;
    cartCount.textContent = cart.length === 1 ? '1 line' : `${cart.length} lines`;
    inSale.textContent = `${cart.length} in sale`;
    const c = calc({ items: cart, discount: Number(discount.value) });
    tSub.textContent = money(c.sub); tDisc.textContent = '−' + money(c.disc); tTotal.textContent = money(c.total);
    unpricedNote.hidden = !c.unpriced;
    checkout.hidden = !cart.length;
    submit.textContent = `${editingId ? 'Save changes' : order.checked ? 'Save pending order' : 'Sell'} · ${money(c.total)}`;
    drawFoot();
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

  const checkout = h('div', { class: 'checkout', hidden: true },
    fieldRow({ l: 'Discount' }, discount),
    h('div', { class: 'grid two' }, fieldRow({ l: 'Date' }, date), fieldRow({ l: 'Channel' }, channel)),
    otherWrap, fieldRow({ k: 'notes', l: 'Notes' }, notes), h('label', { class: 'chk' }, order, ' Order, still pending (holds the stock; counts as a sale once marked done)'),
    h('div', { class: 'row' }, h('span', {}, 'Subtotal'), tSub), h('div', { class: 'row' }, h('span', {}, 'Discount'), tDisc),
    h('div', { class: 'row' }, h('b', {}, 'Total'), tTotal), unpricedNote, submit);

  const form = h('form', { class: 'cartbox', onsubmit: ev => {
    ev.preventDefault();
    if (!cart.length) return;
    const data = readForm();
    if (editingId) {
      const o = orders.find(x => x.id === editingId);
      if (!o || o.state !== 'ok') return resetCart();
      resetCart(); change(o, data);
    } else { resetCart(); queueNew(data); }
  } },
  banner, h('div', { class: 'row' }, h('h3', {}, 'Cart'), cartCount), soldBox, emptyNote, cartList, checkout);

  // ----- background queue: a sale is kept in the browser until the server confirms it -----
  function queueNew(data) {
    lastSold = { id: newId(), op: 'create', state: 'queued', reqId: newId(), data, confirmed: null, saleId: null, error: null, retry: false, warn: null, at: new Date().toISOString() };
    orders.unshift(lastSold);
    persist(); renderOrders(); refreshProduct(); pump();
  }
  function change(o, data) {
    Object.assign(o, { data, op: 'edit', state: 'queued', reqId: newId(), error: null, warn: null });
    persist(); renderOrders(); refreshProduct(); pump();
  }
  // a sale the server already has
  const saved = ({ sale_id, data, at }) => ({ id: sale_id, op: 'create', state: 'ok', reqId: null, data, confirmed: clone(data), saleId: sale_id, error: null, retry: false, warn: null, at });
  function setRecent(list) {
    const here = new Map(orders.filter(o => o.saleId).map(o => [o.saleId, o]));
    // saved ones the server no longer lists were deleted elsewhere or are more than a day old
    orders = orders.filter(o => o.state !== 'ok' || o.op === 'delete' || o.id === editingId || list.some(s => s.sale_id === o.saleId));
    for (const s of list) {
      const o = here.get(s.sale_id);
      if (!o) orders.push(saved(s));
      else if (o.state === 'ok' && o.op !== 'delete') Object.assign(o, { data: s.data, confirmed: clone(s.data), at: s.at });
    }
    const no = o => o.saleId ? Number(o.saleId.slice(2)) : Number.MAX_SAFE_INTEGER; // unsent first, then newest
    orders.sort((a, b) => no(b) - no(a));
    renderOrders();
  }
  function openSale(sale) {
    let o = orders.find(x => x.saleId === sale.sale_id);
    if (o && o.state !== 'ok') return note(`${sale.sale_id} still has a change waiting: see Today.`, true);
    if (!o) orders.push(o = saved(sale)); else Object.assign(o, { data: sale.data, confirmed: clone(sale.data), op: 'create' });
    renderOrders(); startEdit(o);
  }
  function payloadFor(o) {
    const body = { request_id: o.reqId,
      items: o.data.items.filter(l => !l.gift).map(l => ({ ...(l.sku == null ? { description: l.description } : { sku: l.sku }), quantity: l.quantity, unit_price: l.price == null ? '' : l.price })),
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
    try { r = await api(path, { method: 'POST', body, signal: ctrl.signal, noQueue: true }); }
    catch (e) {
      if (e instanceof TypeError) { Object.assign(o, { state: 'queued', error: null }); held = true; return; } // no connection: it waits and goes out when the phone is back online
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
    if (held && !Offline.online()) return;
    held = false;
    const o = orders.find(x => x.state === 'queued');
    if (!o) return;
    sending = true; inFlight = o.id; o.state = 'sending'; persist(); renderOrders(); refreshProduct();
    try { await send(o); } finally { sending = false; inFlight = null; }
    if (o.state === 'error') note(o.error, true); // the list of sales may be off screen on a phone
    persist(); renderOrders(); refreshProduct(); if (!held) pump();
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
    orders = orders.filter(x => x !== o); resetCart(); loadIntoCart(o.data); persist(); renderOrders(); refreshProduct(); show('sell', form);
  }
  // the whole sale in the cart: add products, change the discount, date, channel or notes
  function startEdit(o) {
    if (!confirmReplace()) return false;
    draft = null; editingId = o.id; loadIntoCart(o.data); bannerText.textContent = 'Editing ' + o.saleId; banner.hidden = false;
    show('sell', form);
    return true;
  }
  function markDone(o) {
    if (editingId === o.id) resetCart();
    Object.assign(o, { op: 'done', state: 'queued', reqId: newId(), error: null, warn: null });
    persist(); renderOrders(); pump();
  }
  function del(o) {
    if (editingId === o.id) resetCart();
    delId = null;
    Object.assign(o, { op: 'delete', state: 'queued', reqId: newId(), error: null, warn: null });
    persist(); renderOrders(); refreshProduct(); pump();
  }
  // quick edit in place: units, price and lines of a saved sale
  function quickEdit(o) {
    if (editingId === o.id) resetCart();
    delId = null; draft = { id: o.id, data: clone(o.data) }; renderOrders();
    setTimeout(() => ordersBox.querySelector('.editing')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 0);
  }
  function finishEdit(o) {
    const data = draft.data; draft = null;
    if (JSON.stringify(data) === JSON.stringify(o.data)) return renderOrders();
    change(o, data);
  }
  function editor(o) {
    const set = fn => { fn(draft.data); renderOrders(); };
    return h('div', { class: 'sale editing' },
      h('div', { class: 'row' }, h('b', {}, `Edit ${o.saleId}`), h('b', {}, money(calc(draft.data).total))),
      draft.data.items.map((l, i) => h('div', { class: 'editline' },
        h('div', { class: 'row' }, h('span', {}, label(l)),
          btn('rm', '×', () => set(d => d.items.splice(i, 1)), { 'aria-label': `Remove ${label(l)} from this sale`, disabled: draft.data.items.length < 2 })),
        h('div', { class: 'row' },
          h('div', { class: 'stepper' }, btn('pill', '−', () => set(d => { d.items[i].quantity = Math.max(1, l.quantity - 1); }), { 'aria-label': `Fewer ${label(l)}` }),
            h('b', {}, l.quantity), btn('pill', '+', () => set(d => { d.items[i].quantity = l.quantity + 1; }), { 'aria-label': `More ${label(l)}` })),
          l.gift ? h('span', { class: 'muted' }, 'gift') : h('div', { class: 'stepper' },
            btn('pill', '−€1', () => set(d => { d.items[i].price = Math.max(0, round2((l.price || 0) - 1)); }), { 'aria-label': `Lower price of ${label(l)} by 1 euro` }),
            h('b', {}, l.price == null ? '—' : money(l.price)),
            btn('pill', '+€1', () => set(d => { d.items[i].price = round2((l.price || 0) + 1); }), { 'aria-label': `Raise price of ${label(l)} by 1 euro` }))))),
      h('div', { class: 'acts' }, btn('primary', 'Done', () => finishEdit(o)), btn('', 'Discard changes', () => { draft = null; renderOrders(); }),
        btn('', 'More (add items, date…)', () => { const { data } = draft; if (startEdit(o)) loadIntoCart(data); })));
  }
  const statusText = o => o.state === 'queued' ? (o.op === 'create' ? 'Waiting to send' : o.op === 'edit' ? 'Changes waiting to send' : o.op === 'done' ? 'Done, waiting to send' : 'Delete waiting to send')
    : o.state === 'sending' ? 'Sending…' : o.state === 'ok' ? (o.op === 'delete' ? 'Deleted' : 'Saved') : o.error || 'Failed';
  const timeOf = o => {
    if (o.data.date !== parisToday()) return o.data.date;
    return o.at ? new Intl.DateTimeFormat('en-GB', { timeZone: PARIS, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(new Date(o.at)) : 'Today';
  };

  function saleCard(o) {
    if (draft?.id === o.id && o.state === 'ok') return editor(o);
    const deleted = o.op === 'delete' && o.state === 'ok';
    const acts = [];
    if (o.state === 'queued') acts.push(o.op === 'create' ? btn('', 'Edit', () => recreate(o)) : btn('', 'Cancel change', () => revert(o)));
    if (o.state === 'ok' && !deleted && o.data.pending) acts.push(btn('primary', 'Mark done', () => markDone(o)));
    if (o.state === 'ok' && !deleted) acts.push(btn('', 'Edit', () => quickEdit(o), { 'aria-label': `Edit sale ${o.saleId}` }),
      btn('danger', 'Delete', () => { delId = o.id; draft = null; renderOrders(); }, { 'aria-label': `Delete sale ${o.saleId}` }));
    if (o.state === 'error') { if (o.retry) acts.push(btn('primary', 'Retry', () => retry(o))); acts.push(o.op === 'create' ? btn('', 'Recreate in cart', () => recreate(o)) : btn('', 'Revert change', () => revert(o))); }
    const asking = delId === o.id && o.state === 'ok' && !deleted;
    const paid = o.data.items.some(i => !i.gift);
    return h('div', { class: 'sale ' + (o.state === 'error' ? 'failed' : o.state === 'ok' ? 'done' : 'pending') + (deleted ? ' deleted' : '') },
      h('div', { class: 'row' }, h('span', {}, h('b', {}, timeOf(o)), h('small', {}, ' ' + (o.saleId || 'New sale'))), h('b', { class: 'tot' }, paid ? money(calc(o.data).total) : 'gift only')),
      h('div', { class: 'lines' }, o.data.items.map(i => `${i.quantity} × ${label(i)}${i.gift ? ' — gift' : i.price == null ? '' : ' @ ' + money(i.price)}`).join('\n')),
      h('div', { class: 'meta' }, [o.data.channel, o.data.discount ? o.data.discount + '% off' : '', o.data.pending ? 'pending order' : '', statusText(o)].filter(Boolean).join(' · ')),
      o.data.notes ? h('div', { class: 'meta' }, o.data.notes) : '',
      o.warn ? h('div', { class: 'meta warnText' }, o.warn) : '',
      asking ? [h('b', {}, `Delete ${o.saleId}? It is removed from the sales and logged.`),
        h('div', { class: 'acts' }, btn('confirm', 'Delete', () => del(o)), btn('', 'Keep', () => { delId = null; renderOrders(); }))]
        : acts.length ? h('div', { class: 'acts' }, acts) : '');
  }

  // today's figures: what the server has, plus what is still on its way; pending orders do not count yet
  function dayTotals() {
    let total = 0, sales = 0, items = 0;
    for (const o of orders) {
      const d = o.state === 'error' ? o.confirmed : o.op === 'delete' ? null : o.data;
      if (!d || d.pending || d.date !== parisToday()) continue;
      const paid = d.items.filter(i => !i.gift);
      if (!paid.length) continue;
      total += calc(d).total; sales++; items += paid.reduce((t, i) => t + i.quantity, 0);
    }
    return { total: round2(total), sales, items };
  }
  function drawSold() {
    const o = lastSold;
    soldBox.hidden = !o || !orders.includes(o);
    if (soldBox.hidden) return;
    const n = o.data.items.reduce((t, i) => t + i.quantity, 0), what = `${n} item${n === 1 ? '' : 's'} for ${money(calc(o.data).total)}`;
    soldBox.classList.toggle('bad', o.state === 'error');
    soldText.textContent = o.state === 'error' ? `Not saved yet: ${what}. See Today.` : o.state !== 'ok' ? `Sending ${what}…`
      : o.data.pending ? `Pending order saved: ${what}. See Today.` : `Sold ${what}. Saved under Today.`;
  }

  const hero = h('div', { class: 'hero' });
  const ordersBox = h('div', { class: 'salelist' });
  function renderOrders() {
    const t = dayTotals(), failed = orders.filter(o => o.state === 'error').length;
    hero.replaceChildren(h('div', {}, h('span', {}, 'Your sales today'), h('b', {}, money(t.total))),
      h('div', {}, h('span', {}, `${t.sales} sale${t.sales === 1 ? '' : 's'}`), h('span', {}, `${t.items} item${t.items === 1 ? '' : 's'}`)));
    ordersBox.replaceChildren(...(orders.length ? orders.map(saleCard) : [h('p', { class: 'empty' }, 'No sales yet today.')]));
    todayBtn.textContent = view === 'today' ? 'Back to sale' : failed ? `Today · ${failed} failed` : 'Today';
    todayBtn.classList.toggle('bad', view !== 'today' && failed > 0);
    drawSold();
  }

  addEventListener('beforeunload', ev => { if (sellState && orders.some(o => o.state !== 'ok')) { ev.preventDefault(); ev.returnValue = ''; } });

  // ----- the two screens -----
  const title = h('h2', {}, 'Sale');
  const todayBtn = btn('cc', 'Today', () => show(view === 'today' ? 'sell' : 'today'));
  const inSale = btn('cc on', '0 in sale', () => show('sell', form));
  const sellView = h('div', { class: 'saleview' },
    h('div', { class: 'picker' }, cats, tiles, h('div', { hidden: true }, h('b', { class: 'label' }, 'Size'), sizes), pickHint, itemCard, addMsg),
    form,
    h('div', { class: 'salefoot' }, add, quick, footSell));
  const todayView = h('div', { class: 'todayview', hidden: true }, hero,
    h('p', { class: 'hint' }, 'Below: your sales from the last 24 hours, and anything still waiting to be sent.'), ordersBox);
  function show(name, target) {
    view = name;
    sellView.hidden = name !== 'sell'; todayView.hidden = name === 'sell'; inSale.hidden = name !== 'sell';
    title.textContent = name === 'sell' ? 'Sale' : 'Today';
    renderOrders();
    if (target) setTimeout(() => target.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0); // the page may not be drawn yet
  }
  const el = h('div', { class: 'pos' }, h('div', { class: 'poshead' }, title, h('span', { class: 'sp' }), todayBtn, inSale), sellView, todayView);

  return { el, setRecent, openSale, pump, setSkus(list) {
    skus = list; serverStock = Object.fromEntries(list.map(s => [s.sku, s.on_hand]));
    drawPicker(); refreshProduct(); renderCart(); renderOrders(); pump();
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
  const grid = (head, rows) => asCards(h('div', { class: 'tw', style: 'margin-top:6px' }, h('table', {}, h('thead', {}, h('tr', {}, head.map((t, i) => h('th', { class: i ? 'num' : '' }, t)))),
    h('tbody', {}, rows.map(r => h('tr', {}, r.map((c, i) => h('td', { class: i ? 'num' : '' }, c instanceof Node ? c : String(c)))))))));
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
  function salesList(r) {
    const sales = salesOf(r.rows);
    return h('details', { class: 'fold', open: sales.length > 0 && sales.length <= 10 }, h('summary', {}, `Sales in this period (${sales.length})`),
      r.truncated ? h('p', { class: 'hint' }, 'Only the sales in the first 20,000 lines are listed.') : '',
      table(sales, canOpen('sales') ? s => `#/sales/${encodeURIComponent(s.sale_id)}` : null));
  }
  function render(r, bought) {
    const s = r.summary, notes = [], costs = 'profit' in s; // editors only
    const head = h_ => costs ? [...h_, 'Profit', 'After labour'] : h_;
    const worth = v => v == null ? '—' : eur.format(v);
    const line = (cells, o) => costs ? [...cells, worth(o.profit), worth(o.after_labour)] : cells;
    if (costs) notes.push('Profit is what was paid less materials at their cost when sold; “after labour” also takes off the making time.'
      + (r.mode === 'time_entered' ? ' Gifts are not counted with a time of day.' : ' What was given away is taken off the totals.'));
    const fill = async () => {
      try { await api('/saulaya/fill-costs', { method: 'POST', body: {} }); await run(); note('Filled in where the recipe is now complete'); } catch (e) { note(e.message, true); }
    };
    const uncosted = s.uncosted_lines ? [h('p', { class: 'hint' }, `${s.uncosted_lines} line(s) were sold or given while their recipe was incomplete, so they are left out of the profit. Once the recipe is complete, fill them in.`),
      h('p', {}, h('button', { type: 'button', onclick: fill }, 'Fill in at today’s costs'))] : '';
    if (r.mode === 'time_entered') notes.push('Matched by time entered, not sale date.');
    if (s.unpriced_lines) notes.push(`${s.unpriced_lines} line(s) have no price: counted in units, not in revenue.`);
    if (r.truncated) notes.push('Very large period: the CSV holds the first 20,000 lines only.');
    out.replaceChildren(...[bought ? h('div', { class: 'card' }, spending(r, bought)) : '', h('div', { class: 'card' },
      h('h3', { style: 'margin-top:0' }, (r.from === ALL_TIME ? 'All time → ' + r.to : r.from + (r.to !== r.from ? ' → ' + r.to : '')) + (r.from_time || r.to_time ? ` (${r.from_time || '00:00'}–${r.to_time || '23:59'})` : '')),
      h('div', { class: 'stats' }, tile('Net revenue', eur.format(s.net)), tile('Orders', s.orders), tile('Units', s.units), tile('Average order', eur.format(s.avg_order)),
        costs ? [tile('Profit before labour', worth(s.profit), s.profit < 0 ? 'bad' : 'strong'), tile('Profit after labour', worth(s.after_labour), s.after_labour < 0 ? 'bad' : 'strong')] : '',
        tile('Before discounts', eur.format(s.gross)), tile('Discounts given', eur.format(s.discount)), s.gifted_units == null ? '' : tile('Gifted units', s.gifted_units)),
      notes.map(n => h('p', { class: 'hint' }, n)), uncosted,
      !s.orders ? h('p', { class: 'muted' }, 'No sales in this period.') : [
        section('By product', grid(head(['Product', 'Units', 'Net']), r.by_product.map(p => line([linkTo('skus', p.sku, p.size ? `${p.name} (${p.size})` : p.name), p.units, eur.format(p.net)], p)))),
        section('By channel', grid(head(['Channel', 'Orders', 'Net']), r.by_channel.map(c => line([c.channel, c.orders, eur.format(c.net)], c)))),
        section('By day', grid(head(['Day', 'Orders', 'Net']), r.by_day.map(d => line([d.day, d.orders, eur.format(d.net)], d)))),
        salesList(r),
        h('div', { class: 'actions' }, h('button', { type: 'button', onclick: () => downloadCsv(last) }, 'Download CSV'))],
      canOpen('sales') ? h('p', {}, h('a', { href: '#/sales' }, 'All sales, including pending orders →')) : '')].filter(Boolean));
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
  return [h('h2', {}, 'Report'), canOpen('costs') ? h('p', {}, h('a', { href: '#/costs' }, 'Costs and margin by category and size ↗')) : '', h('div', { class: 'reportgrid' }, form, out)];
}

// Semicolon-separated, comma decimals, UTF-8 with BOM: opens correctly in French Excel
function downloadCsv(r) {
  if (!r) return;
  const cols = ['sale_id', 'date', 'created_at', 'sku', 'product', 'size', 'quantity', 'unit_price', 'discount_pct', 'line_total', 'channel', 'notes',
    ...('profit' in r.summary ? ['cost_materials', 'cost_labour', 'profit', 'profit_after_labour'] : [])];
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
async function stockPage(batchOnly) { // true: only the make-a-batch form and the batches made, as folds for the Batches page
  const canEdit = isEditor();
  const [rows, batches, adjusted] = await Promise.all([api('/saulaya/sell/stock'),
    canEdit && batchOnly ? api('/items/stock_batches?limit=-1&sort=-made_at,-id&fields=id,sku,made_at,quantity,batch_ref,from_plan').catch(() => null) : [],
    canEdit && !batchOnly ? api('/items/adjustments?limit=20&sort=-adjusted_at&fields=id,adjusted_at,sku,quantity_change,reason').catch(() => null) : []]);
  const reqIds = {};
  const shownRows = rows.filter(s => s.status === 'live' || (s.status === 'discontinued' ? s.on_hand > 0 : s.on_hand !== 0)); // draft, or discontinued with nothing left, stay out of the list
  // grouped by category; the Stock heading sorts within each group: first click low to high, next high to low, and so on
  let order = 0; // 0 = as listed, 1 = low first, -1 = high first
  const sortBtn = h('button', { type: 'button', onclick: e => { e.preventDefault(); order = order === 1 ? -1 : 1; draw(); } }); // preventDefault: it sits in the fold's head
  const body = h('div');
  const skuRow = s => h('div', { class: 'sk' },
    h('div', {}, h('div', {}, canOpen('skus') ? h('a', { href: `#/skus/${encodeURIComponent(s.sku)}` }, skuLabel(s)) : skuLabel(s), s.status !== 'live' ? h('span', { class: 'tag' }, s.status) : '', s.on_hand <= s.low_stock_at ? (s.status === 'live' ? h('span', { class: 'tag low' }, 'low') : s.status === 'discontinued' ? h('span', { class: 'tag last' }, 'last units') : '') : ''),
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
  const list = section('Stock on hand', [rows.length > shownRows.length ? h('p', { class: 'hint' }, `${rows.length - shownRows.length} draft or discontinued item(s) with no stock are hidden.`) : '', body],
    { cls: 'card', head: [h('h3', {}, 'Stock on hand'), h('span', { class: 'sp' }), sortBtn] });
  const skuSelect = () => h('select', {}, rows.map(s => opt(s.sku, skuLabel(s))));
  function stockForm(key, title, hint, path, fields, body, okText) {
    const msg = msgEl(), btn = h('button', { class: 'primary', type: 'submit' }, 'Save');
    const f = h('form', { class: 'card', oninput: () => { reqIds[key] = null; }, onsubmit: async ev => {
      ev.preventDefault();
      reqIds[key] ||= newId(); btn.disabled = true; say(msg, 'Saving…');
      try {
        const r = await api(path, { method: 'POST', body: { request_id: reqIds[key], ...body() } });
        reqIds[key] = null; await route(); note(r ? okText(r) : 'Saved on this phone: it is sent when you are back online'); // the page is redrawn: only a toast survives it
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
  // − and + beside the signed change; the input event tells the form it is a new request
  const stepJ = (d, label, text) => h('button', { type: 'button', class: 'pill', 'aria-label': label, onclick: () => { d > 0 ? jQty.stepUp() : jQty.stepDown(); jQty.dispatchEvent(new Event('input', { bubbles: true })); } }, text);
  const jQtyRow = h('div', { class: 'f' }, h('span', {}, 'Change (+/−)'), h('div', { class: 'stepper' }, stepJ(-1, 'One less', '−'), jQty, stepJ(1, 'One more', '+')));
  jQty.setAttribute('aria-label', 'Change');
  const cards = {
    make: stockForm('make', 'Make a batch', 'Takes the ingredients (waste included), containers and labels for the units made out of stock. Refused if the recipe is incomplete (see Overview).', '/saulaya/make-batch',
      [fieldRow({ l: 'Product' }, mSku), h('div', { class: 'grid two' }, fieldRow({ l: 'Units made' }, mQty), fieldRow({ l: 'Batch ref (optional)' }, mRef))],
      () => ({ sku: mSku.value, units: Number(mQty.value), ref: mRef.value || null }), r => `Batch #${r.id} recorded: stock added, ingredients taken out`),
    add: stockForm('add', 'Add stock without a recipe', 'For stock that was not made from a recipe (bought in, or found in a count): it does not take ingredients out.', '/saulaya/sell/add-stock',
      [fieldRow({ l: 'Product' }, aSku), h('div', { class: 'grid two' }, fieldRow({ l: 'Quantity' }, aQty), fieldRow({ l: 'Date' }, aDate)),
        fieldRow({ l: 'Batch ref (optional)' }, aBatch), fieldRow({ k: 'notes', l: 'Notes (optional)' }, aNotes)],
      () => ({ sku: aSku.value, quantity: Number(aQty.value), date: aDate.value, batch_ref: aBatch.value, notes: aNotes.value }), r => `Added. On hand now: ${r.on_hand}`),
    adjust: stockForm('adj', 'Adjust stock', 'Gifts, samples, breakage, recounts. Use a minus to remove.', '/saulaya/sell/adjust',
      [fieldRow({ l: 'Product' }, jSku), h('div', { class: 'grid two' }, jQtyRow, fieldRow({ l: 'Date' }, jDate)),
        fieldRow({ l: 'Reason' }, jReason), h('datalist', { id: 'reasons' }, ['Gift', 'Sample', 'Breakage', 'Recount'].map(r => h('option', { value: r })))],
      () => ({ sku: jSku.value, quantity_change: Number(jQty.value), date: jDate.value, reason: jReason.value }), r => `Saved. On hand now: ${r.on_hand}`),
  };
  const asked = hashParam('do'), fold = (key, title) => section(title, cards[key], { open: false, asked: asked === key });
  const makeFold = batchOnly ? fold('make', 'Make a batch without a plan') : null, addFold = batchOnly ? fold('add', 'Add stock without a recipe') : null;
  if (batchOnly && cards[asked]) setTimeout(() => (asked === 'add' ? addFold : makeFold).scrollIntoView({ block: 'start' }), 0); // below the plans
  if (batchOnly) return [makeFold, addFold,
    section('Batches made', batches ? [h('p', { class: 'hint' }, 'Includes those marked as made on a plan. Click one to correct or remove it.'),
        table(batches.map(({ from_plan, ...b }) => ({ ...b, source: from_plan ? 'plan' : '' })), r => `#/stock_batches/${r.id}`, { hide: ['id'] })]
        : h('p', { class: 'muted' }, 'Needs a connection.'), { open: false, head: h('h3', {}, batches ? `Batches made (${batches.length})` : 'Batches made') })];
  const show = key => cards[key]?.scrollIntoView({ behavior: 'smooth', block: 'start' }); // below the list on a phone
  if (cards[hashParam('do')]) setTimeout(() => show(hashParam('do')), 0);
  return [h('div', { class: 'bar' }, h('h2', { style: 'margin:0' }, 'Stock'), h('span', { class: 'sp' }), planBtn),
    h('div', { class: 'sellgrid' }, list, h('div', {}, cards.adjust,
      h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Made or bought stock?'),
        h('p', { class: 'hint' }, 'Stock comes in on the Batches page: a batch takes its ingredients out, stock without a recipe does not.'),
        h('p', {}, h('a', { href: '#/plans?do=make' }, 'Make a batch →'), ' · ', h('a', { href: '#/plans?do=add' }, 'Add stock without a recipe →'))),
      section('Recent adjustments', [adjusted ? table(adjusted, r => `#/adjustments/${r.id}`, { hide: ['id'] }) : h('p', { class: 'muted' }, 'Needs a connection.'),
        h('p', {}, h('a', { href: '#/adjustments' }, 'All adjustments →'))], { open: false })))];
}
