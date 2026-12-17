// node offline-core.test.js
const assert = require('assert');
const { countMovement, mergeSales, changedFields, blockedReason, serverOffset, madeAt, newTmp, swapTmp, isTmp, parseItemPath, writeKind, wantsKey, saleFailure } = require('./offline-core.js');

// changedFields
assert.deepStrictEqual(changedFields({ a: 1, b: 'x', c: null }, { a: 1, b: 'y', c: null }), { b: 'y' }); // unchanged dropped
assert.deepStrictEqual(changedFields({ price: 5 }, { price: '5' }), {}); // "5" equals 5
assert.deepStrictEqual(changedFields({ price: 5 }, { price: '5.5' }), { price: '5.5' });
assert.deepStrictEqual(changedFields({ note: null }, { note: '' }), {}); // empty box equals nothing
assert.deepStrictEqual(changedFields(null, { a: 1, b: 2 }), { a: 1, b: 2 }); // no cached copy: send everything
assert.deepStrictEqual(changedFields({ a: 1 }, { a: 1, extra: 'new' }), { extra: 'new' }); // a field the copy never had

// blockedReason
for (const [m, p] of [['POST', '/files'], ['POST', '/saulaya/plans/12/make'], ['POST', '/saulaya/plans/12/complete'], ['POST', '/saulaya/users'],
  ['PATCH', '/saulaya/users/abc'], ['POST', '/saulaya/site/publish'], ['POST', '/saulaya/site/preview'], ['PUT', '/saulaya/plugins/label-layout/settings'],
  ['POST', '/saulaya/rebuild-batches'], ['POST', '/saulaya/sell/report'], ['POST', '/auth/login'],
  ['POST', '/saulaya/plans'], ['POST', '/saulaya/make-batch'], ['POST', '/saulaya/make-blend'], ['PUT', '/saulaya/site/menus'], ['POST', '/saulaya/site/entries'],
  ['POST', '/saulaya/social/posts'], ['POST', '/saulaya/social/posts/4/retry'], ['PUT', '/saulaya/social/posts/4'], ['DELETE', '/saulaya/media/abc'], ['POST', '/saulaya/social/connect'],
  ['POST', '/saulaya/sell/delete-order'], ['POST', '/saulaya/sell/done-order'], ['POST', '/saulaya/sell/edit-order'], ['POST', '/saulaya/sell/order']]) assert.strictEqual(blockedReason(m, p), 'Needs a connection', m + ' ' + p);
for (const [m, p] of [['PATCH', '/items/ingredients/3'], ['POST', '/items/products'], ['DELETE', '/items/products/4'], ['PUT', '/saulaya/plans/12'],
  ['GET', '/files/abc'], ['PUT', '/saulaya/plans/12'], ['POST', '/saulaya/plans/12/notes'], ['GET', '/saulaya/users'], ['GET', '/saulaya/media'], ['GET', '/saulaya/social/posts'], ['POST', '/saulaya/sell/adjust'], ['POST', '/saulaya/sell/add-stock']]) assert.strictEqual(blockedReason(m, p), null, m + ' ' + p);

// server clock
const dev = Date.parse('2026-12-07T10:00:00Z');
assert.strictEqual(serverOffset('Mon, 07 Dec 2026 10:05:00 GMT', dev), 5 * 60 * 1000); // server is 5 minutes ahead
assert.strictEqual(serverOffset('nonsense', dev), 0);
assert.strictEqual(madeAt(5 * 60 * 1000, dev), '2026-12-07T10:05:00.000Z');
assert.ok(madeAt(0, dev).endsWith('Z'));
assert.strictEqual(madeAt(0, dev), new Date(dev).toISOString()); // never online: the phone's own clock

// placeholders
const a = newTmp(), b = newTmp();
assert.ok(isTmp(a) && a !== b && !isTmp('tmp-short') && !isTmp(5));
const swapped = swapTmp({ path: `/items/products/${a}`, rows: [{ product_id: a, other: b, n: 3 }], deep: { id: a }, keep: 'x', num: 7, nil: null }, { [a]: '42' });
assert.deepStrictEqual(swapped, { path: '/items/products/42', rows: [{ product_id: '42', other: b, n: 3 }], deep: { id: '42' }, keep: 'x', num: 7, nil: null });
assert.strictEqual(swapTmp(`/x/${a}/y`, { [a]: '9' }), '/x/9/y');

// which request is which
assert.deepStrictEqual(parseItemPath('/items/ingredients/3?fields=a,b'), { tbl: 'ingredients', pk: '3' });
assert.deepStrictEqual(parseItemPath('/items/skus/HNY%2F1'), { tbl: 'skus', pk: 'HNY/1' });
assert.deepStrictEqual(parseItemPath('/items/products?limit=1'), { tbl: 'products', pk: null });
assert.strictEqual(parseItemPath('/saulaya/plans/12'), null);
assert.strictEqual(writeKind('POST', '/items/products'), 'create');
assert.strictEqual(writeKind('PATCH', '/items/products/4'), 'edit');
assert.strictEqual(writeKind('PUT', '/saulaya/plans/12'), 'edit');
assert.strictEqual(writeKind('POST', '/saulaya/plans/12/notes'), 'edit'); // a custom POST changes something, it does not make a keyed record
assert.strictEqual(writeKind('DELETE', '/items/products/4'), 'delete');
assert.strictEqual(wantsKey('POST', '/items/products'), true); // the server remembers these keys
assert.strictEqual(wantsKey('POST', '/items/products/4'), false);
assert.strictEqual(wantsKey('PATCH', '/items/products/4'), false);
assert.strictEqual(wantsKey('POST', '/saulaya/sell/order'), false); // Sell has its own request_id

// a stock count: worked out against the stock as it is when it is sent
const hhmm = iso => iso.slice(11, 16);
const c0 = { ingredientId: '7', counted: 12, factor: 1000, unit: 'kg', why: '', countedAt: '2026-12-07T10:00:00Z' };
assert.deepStrictEqual(countMovement(c0, 10000, hhmm, '2026-12-07T10:01:00Z'),
  { method: 'POST', path: '/items/ingredient_movements', body: { ingredient_id: 7, quantity: 2000, reason: 'adjustment', notes: 'count: 12 kg' } });
assert.strictEqual(countMovement({ ...c0, counted: 10 }, 10000, hhmm, '2026-12-07T10:01:00Z'), null); // already matches
assert.strictEqual(countMovement({ ...c0, counted: 0.1, factor: 1 }, 0.0333, hhmm, '2026-12-07T10:01:00Z').body.quantity, 0.0667); // rounded to 4 places
assert.strictEqual(countMovement({ ...c0, counted: 5 }, 10000, hhmm, '2026-12-07T10:01:00Z').body.quantity, -5000); // a lower count removes stock
assert.strictEqual(countMovement({ ...c0, why: 'shelf recount' }, 0, hhmm, '2026-12-07T14:05:00Z').body.notes, 'count: 12 kg · shelf recount · counted 10:00, synced 14:05');
assert.strictEqual(countMovement({ ...c0, unit: '' }, 0, hhmm, '2026-12-07T10:01:00Z').body.notes, 'count: 12 '); // as the page always wrote it

// two open copies of the app share the list of unsent sales
const sale = (id, state, extra) => ({ id, state, ...extra });
const ids = list => list.map(o => `${o.id}:${o.state}`);
assert.deepStrictEqual(ids(mergeSales([sale('a', 'queued')], [sale('b', 'queued'), sale('a', 'queued')])), ['b:queued', 'a:queued']); // the other copy's sale is taken in
assert.deepStrictEqual(ids(mergeSales([sale('a', 'queued'), sale('s', 'ok')], [])), ['s:ok']); // it sent or cancelled ours; saved ones stay on screen
const mine = sale('a', 'sending');
assert.strictEqual(mergeSales([mine], [sale('a', 'queued')], 'a')[0], mine); // what this copy is sending right now is left alone
assert.deepStrictEqual(ids(mergeSales([mine], [], 'a')), ['a:sending']);
assert.deepStrictEqual(mergeSales([mine], [], null), []); // the OTHER copy's "sending", since saved there, does not stick here
assert.deepStrictEqual(ids(mergeSales([], [sale('a', 'sending')], null)), ['a:queued']); // and if that copy is closed mid-send, this one can still send it

// a sale that may only need to wait, or may already be saved, is never written off as "Not saved"
const fail = (o) => saleFailure(Object.assign(new Error(o.message || 'x'), o));
for (const e of [new TypeError('fetch'), { status: 401 }, { status: 502 }, { status: 503 }, { status: 504 }, { auth: true, message: 'Signed out' }, { code: 'REQUEST_IN_PROGRESS' }])
  assert.strictEqual((e instanceof Error ? saleFailure(e) : fail(e)).state, 'queued', JSON.stringify(e));
assert.strictEqual(saleFailure(new TypeError('fetch')).retry, true); // it may have arrived: editing it must ask first
assert.deepStrictEqual([fail({ name: 'AbortError' }).state, fail({ name: 'AbortError' }).retry], ['error', true]);
assert.deepStrictEqual([fail({ status: 500, message: 'Server error' }).state, fail({ status: 500, message: 'Server error' }).retry], ['error', true]);
assert.deepStrictEqual(fail({ status: 400, message: 'Choose a sku' }), { state: 'error', retry: false, error: 'Not saved: Choose a sku' });

assert.strictEqual(saleFailure(new TypeError('fetch'), true).retry, false); // the phone was offline before sending: it never left
assert.strictEqual(mergeSales([], [sale('a', 'sending')], null)[0].retry, true); // another copy was mid-send: it may have arrived

console.log('offline core ok');
