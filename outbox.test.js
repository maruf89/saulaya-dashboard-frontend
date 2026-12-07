// node outbox.test.js
const assert = require('assert');
const { createOutbox } = require('./outbox.js');
const { newTmp } = require('./offline-core.js');

const memory = () => { const m = new Map(); return { all: async () => [...m.values()].map(e => JSON.parse(JSON.stringify(e))), put: async e => { m.set(e.id, JSON.parse(JSON.stringify(e))); }, del: async id => { m.delete(id); } }; };
const net = () => new TypeError('Failed to fetch');
const http = (status, message) => Object.assign(new Error(message), { status });
// a send that answers from a script: (req) => data, or throws
function rig(handler, extra = {}) {
  const calls = [], checks = [];
  const send = async req => { calls.push(JSON.parse(JSON.stringify(req))); return handler(req, calls.length); };
  const check = async q => { checks.push(q); return extra.check ? extra.check(q) : { logged: true, stale: [], deleted: false }; };
  const ob = createOutbox({ store: memory(), send, check, kinds: extra.kinds || {} });
  return { ob, calls, checks };
}
const edit = (o = {}) => ({ kind: 'edit', method: 'PATCH', path: '/items/ingredients/3', body: { price: 5 }, tbl: 'ingredients', pk: 3, label: 'Edit ingredient', madeAt: '2026-12-07T10:00:00.000Z', ...o });
const create = (o = {}) => ({ kind: 'create', method: 'POST', path: '/items/products', body: { name: 'x' }, tmp: newTmp(), pkField: 'id', label: 'New product', ...o });
const left = async ob => (await ob.list()).map(e => [e.label, e.state]);
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('runs entries in order', async () => {
  const { ob, calls } = rig(() => ({}));
  for (const n of ['a', 'b', 'c']) await ob.add(edit({ label: n, path: '/items/ingredients/' + n, body: { x: n } }));
  await ob.run();
  assert.deepStrictEqual(calls.map(c => c.path), ['/items/ingredients/a', '/items/ingredients/b', '/items/ingredients/c']);
  assert.deepStrictEqual(await ob.list(), []); // done entries are cleared
});

test('"already running" from the server waits and resends with the same key, it does not fail the save', async () => {
  let busy = true;
  const { ob, calls } = rig((req, n) => { if (n === 1 && busy) { busy = false; throw Object.assign(http(409, 'Try again shortly'), { code: 'REQUEST_IN_PROGRESS' }); } return {}; });
  await ob.add(edit({ label: 'a' }));
  await ob.run();
  assert.deepStrictEqual(await left(ob), [['a', 'waiting']]);
  await ob.run();
  assert.strictEqual(calls[0].key, calls[1].key);
  assert.deepStrictEqual(await ob.list(), []);
});

test('a network error pauses and leaves the rest waiting; the retry reuses the same key', async () => {
  let fail = true;
  const { ob, calls } = rig((req, n) => { if (n === 2 && fail) { fail = false; throw net(); } return {}; });
  for (const n of ['a', 'b', 'c']) await ob.add(edit({ label: n, body: { x: n } }));
  await ob.run();
  assert.deepStrictEqual(await left(ob), [['b', 'waiting'], ['c', 'waiting']]);
  await ob.run();
  assert.strictEqual(calls.length, 4);
  assert.strictEqual(calls[1].key, calls[2].key); // b twice, one key
  assert.deepStrictEqual(await ob.list(), []);
});

test('a server error (5xx) pauses like a network error', async () => {
  const { ob } = rig(() => { throw http(503, 'down'); });
  await ob.add(edit({ label: 'a' }));
  await ob.run();
  assert.deepStrictEqual(await left(ob), [['a', 'waiting']]);
});

test('a refused change (500) is set aside with its reason, and the rest still goes out', async () => {
  const { ob, calls } = rig(req => { if (req.path.endsWith('/a')) throw http(500, 'still in use'); return {}; });
  for (const n of ['a', 'b']) await ob.add(edit({ label: n, path: '/items/ingredients/' + n }));
  await ob.run();
  assert.deepStrictEqual(await left(ob), [['a', 'failed']]);
  assert.strictEqual(calls.filter(c => c.method !== 'GET').length, 2);
});

test('a 500 while the database is down (every request fails) waits, nothing is set aside', async () => {
  let down = true;
  const { ob } = rig(() => { if (down) throw http(500, 'getaddrinfo ENOTFOUND postgres'); return {}; });
  for (const n of ['a', 'b']) await ob.add(edit({ label: n, path: '/items/ingredients/' + n }));
  await ob.run();
  assert.deepStrictEqual(await left(ob), [['a', 'waiting'], ['b', 'waiting']]);
  down = false;
  await ob.run();
  assert.deepStrictEqual(await ob.list(), []);
});

test('an outage while undoing a failed save does not forget what still has to be removed', async () => {
  let down = false;
  const { ob, calls } = rig(req => {
    if (down) throw http(500, 'no database');
    if (req.method === 'PATCH') throw http(400, 'bad value');
    if (req.method === 'DELETE') { down = true; throw http(500, 'no database'); } // it goes down just here
    return { id: 9 };
  });
  await ob.add(create({ group: 'g' }));
  await ob.add(edit({ group: 'g' }));
  await ob.run();
  down = false;
  const before = calls.length;
  await ob.run().catch(() => {});
  assert.ok(calls.slice(before).some(c => c.method === 'DELETE'), 'the delete is tried again');
});

test('a history check that breaks (500) waits instead of overwriting blindly', async () => {
  const { ob, calls } = rig(() => ({}), { check: () => { throw http(500, 'boom'); } });
  await ob.add(edit({ label: 'a' }));
  await ob.run();
  assert.deepStrictEqual(await left(ob), [['a', 'waiting']]);
  assert.strictEqual(calls.length, 0);
});

test('a sign-out pauses the queue instead of failing the group', async () => {
  const { ob } = rig(() => { throw Object.assign(new Error('Signed out, please log in again'), { auth: true }); });
  await ob.add(edit({ label: 'a' }));
  await ob.add(edit({ label: 'b' }));
  await ob.run();
  assert.deepStrictEqual(await left(ob), [['a', 'waiting'], ['b', 'waiting']]); // nothing lost, nothing marked failed
});

test('a create placeholder is swapped in the next request', async () => {
  const T = newTmp();
  const { ob, calls } = rig(req => (req.method === 'POST' && req.path === '/items/products' ? { id: 42 } : {}));
  await ob.add({ kind: 'create', group: 'g', method: 'POST', path: '/items/products', body: { name: 'Lavender' }, pkField: 'id', tmp: T, label: 'New product' });
  await ob.add({ kind: 'create', group: 'g', method: 'POST', path: '/items/product_images', body: { product_id: T, rows: [{ p: T }] }, label: 'New product pictures' });
  await ob.add({ kind: 'edit', group: 'g', method: 'PATCH', path: `/items/products/${T}`, body: { sort: 1 }, label: 'Order' });
  await ob.run();
  assert.deepStrictEqual(calls[1].body, { product_id: 42, rows: [{ p: 42 }] });
  assert.strictEqual(calls[2].path, '/items/products/42');
});

test('a failed step deletes what its group created and holds dependent groups only', async () => {
  const T = newTmp();
  const { ob, calls } = rig(req => {
    if (req.path === '/items/product_lines') throw http(400, 'Missing amount');
    return req.path === '/items/products' ? { id: 42 } : {};
  });
  await ob.add({ kind: 'create', group: 'g1', method: 'POST', path: '/items/products', body: { name: 'L' }, pkField: 'id', tmp: T, label: 'g1 parent' });
  await ob.add({ kind: 'create', group: 'g1', method: 'POST', path: '/items/product_lines', body: { product_id: T }, label: 'g1 line' });
  await ob.add({ kind: 'edit', group: 'g1', method: 'PATCH', path: '/items/products/' + T, body: { sort: 1 }, label: 'g1 after' });
  await ob.add(edit({ group: 'g2', label: 'g2 independent' }));
  await ob.add({ kind: 'create', group: 'g3', method: 'POST', path: '/items/notes', body: { product_id: T }, label: 'g3 uses g1 id' });
  await ob.run();
  assert.ok(calls.some(c => c.method === 'DELETE' && c.path === '/items/products/42')); // the parent is removed again
  const list = await ob.list();
  assert.deepStrictEqual(list.map(e => [e.label, e.state]), [['g1 parent', 'blocked'], ['g1 line', 'failed'], ['g1 after', 'blocked'], ['g3 uses g1 id', 'blocked']]);
  assert.strictEqual(list[1].error, 'Missing amount');
  assert.ok(calls.some(c => c.path === '/items/ingredients/3')); // g2 still went through
});

test('a retry re-sends the group with new keys for creates', async () => {
  const T = newTmp();
  let failLines = true;
  const { ob, calls } = rig(req => {
    if (req.path === '/items/product_lines' && failLines) { failLines = false; throw http(400, 'nope'); }
    return req.path === '/items/products' ? { id: calls_id++ } : {};
  });
  let calls_id = 42;
  await ob.add({ kind: 'create', group: 'g1', method: 'POST', path: '/items/products', body: { name: 'L' }, pkField: 'id', tmp: T, label: 'parent' });
  const line = await ob.add({ kind: 'create', group: 'g1', method: 'POST', path: '/items/product_lines', body: { product_id: T }, label: 'line' });
  await ob.run();
  const firstKey = calls[0].key;
  await ob.retry(line.id);
  await ob.run();
  const parents = calls.filter(c => c.path === '/items/products' && c.method === 'POST');
  assert.strictEqual(parents.length, 2);
  assert.notStrictEqual(parents[1].key, firstKey); // the first record was deleted; a replayed answer would point at it
  assert.strictEqual(calls[calls.length - 1].body.product_id, 43); // the second parent's id
  assert.deepStrictEqual(await ob.list(), []);
});

test('a rolled-back delete is retried after a network error', async () => {
  const T = newTmp();
  let down = false;
  const { ob, calls } = rig(req => {
    if (down && req.method === 'DELETE') throw net();
    if (req.path === '/items/product_lines') { down = true; throw http(400, 'bad'); }
    return req.path === '/items/products' ? { id: 42 } : {};
  });
  await ob.add({ kind: 'create', group: 'g', method: 'POST', path: '/items/products', body: {}, pkField: 'id', tmp: T, label: 'parent' });
  await ob.add({ kind: 'create', group: 'g', method: 'POST', path: '/items/product_lines', body: { product_id: T }, label: 'line' });
  await ob.run();
  down = false;
  await ob.run();
  assert.ok(calls.filter(c => c.method === 'DELETE').length >= 2);
  assert.strictEqual(calls[calls.length - 1].method, 'DELETE');
});

test('a create sent straight from the screen is still removed when its group fails', async () => {
  const { ob, calls } = rig(req => { if (req.path === '/items/product_lines') throw http(400, 'bad'); return {}; });
  await ob.noteCreated('g', '/items/products/77');
  await ob.add({ kind: 'create', group: 'g', method: 'POST', path: '/items/product_lines', body: { product_id: 77 }, label: 'line' });
  await ob.run();
  assert.ok(calls.some(c => c.method === 'DELETE' && c.path === '/items/products/77'));
});

test('a create sent straight from the screen stays when the rest of its save goes through later', async () => {
  let offline = true;
  const { ob, calls } = rig(() => { if (offline) throw net(); return { id: 5 }; });
  await ob.noteCreated('g', '/items/products/77'); // saved, then the connection dropped
  await ob.add({ kind: 'create', group: 'g', method: 'POST', path: '/items/skus', body: { product_id: 77 }, label: 'sku' });
  await ob.run(); // still no connection
  offline = false;
  await ob.run();
  assert.deepStrictEqual(calls.filter(c => c.method === 'DELETE'), []);
  assert.deepStrictEqual(await ob.list(), []);
});

test('stale fields are dropped and noted', async () => {
  const { ob, calls } = rig(() => ({}), { check: async () => ({ logged: true, stale: ['price'], deleted: false, by: 'Anna', at: '2026-12-07T12:00:00.000Z' }) });
  await ob.add(edit({ body: { price: 5, name: 'Honey' } }));
  const { notes } = await ob.run();
  assert.deepStrictEqual(calls[0].body, { name: 'Honey' });
  assert.ok(notes.some(n => n.includes('price') && n.includes('Anna')));
});

test('an edit with every field stale sends nothing', async () => {
  const { ob, calls } = rig(() => ({}), { check: async () => ({ logged: true, stale: ['price'], deleted: false, by: 'Anna', at: '2026-12-07T12:00:00.000Z' }) });
  await ob.add(edit({ body: { price: 5 } }));
  await ob.run();
  assert.strictEqual(calls.length, 0);
});

test('a record deleted since is skipped with a note', async () => {
  const { ob, calls } = rig(() => ({}), { check: async () => ({ logged: true, stale: [], deleted: true, by: 'Bo', at: '2026-12-07T12:00:00.000Z' }) });
  await ob.add(edit());
  const { notes } = await ob.run();
  assert.strictEqual(calls.length, 0);
  assert.ok(notes.some(n => /deleted/i.test(n)));
});

test('a table without history is sent whole, with a note', async () => {
  const { ob, calls } = rig(() => ({}), { check: async () => ({ logged: false }) });
  await ob.add(edit({ body: { a: 1, b: 2 } }));
  const { notes } = await ob.run();
  assert.deepStrictEqual(calls[0].body, { a: 1, b: 2 });
  assert.ok(notes.some(n => /no change history/i.test(n)));
});

test('the check asks about the edit time and the changed fields', async () => {
  const { ob, checks } = rig(() => ({}));
  await ob.add(edit({ body: { price: 5, name: 'x' }, madeAt: '2026-12-07T09:30:00.000Z' }));
  await ob.run();
  assert.deepStrictEqual(checks, [{ tbl: 'ingredients', pk: 3, fields: ['price', 'name'], since: '2026-12-07T09:30:00.000Z' }]);
});

test('a network error during the check pauses without sending', async () => {
  const { ob, calls } = rig(() => ({}), { check: async () => { throw net(); } });
  await ob.add(edit());
  await ob.run();
  assert.strictEqual(calls.length, 0);
  assert.deepStrictEqual(await left(ob), [['Edit ingredient', 'waiting']]);
});

test('discard removes a failed group and what depended on it', async () => {
  const T = newTmp();
  const { ob } = rig(req => { if (req.path === '/items/product_lines') throw http(400, 'bad'); return req.path === '/items/products' ? { id: 1 } : {}; });
  await ob.add({ kind: 'create', group: 'g1', method: 'POST', path: '/items/products', body: {}, pkField: 'id', tmp: T, label: 'parent' });
  const line = await ob.add({ kind: 'create', group: 'g1', method: 'POST', path: '/items/product_lines', body: { product_id: T }, label: 'line' });
  await ob.add({ kind: 'create', group: 'g3', method: 'POST', path: '/items/notes', body: { product_id: T }, label: 'depends' });
  await ob.add(edit({ group: 'g2', label: 'other' }));
  await ob.run();
  await ob.discard(line.id);
  assert.deepStrictEqual(await left(ob), []); // g2 already went through
});

test('an intent is resolved just before sending; null sends nothing', async () => {
  const kinds = { count: async e => (e.data.counted === 0 ? null : { method: 'POST', path: '/items/ingredient_movements', body: { quantity: e.data.counted } }) };
  const { ob, calls } = rig(() => ({}), { kinds });
  await ob.add({ kind: 'intent', intent: 'count', method: 'POST', path: '', body: null, data: { counted: 3 }, label: 'Count' });
  await ob.add({ kind: 'intent', intent: 'count', method: 'POST', path: '', body: null, data: { counted: 0 }, label: 'Count none' });
  await ob.run();
  assert.deepStrictEqual(calls.map(c => c.body), [{ quantity: 3 }]);
  assert.deepStrictEqual(await ob.list(), []);
});

test('counts report waiting and need-attention separately', async () => {
  const { ob } = rig(req => { if (req.path === '/items/x') throw http(400, 'bad'); return {}; });
  await ob.add(edit({ group: 'a', path: '/items/x', label: 'bad one' }));
  await ob.add(edit({ group: 'b', label: 'fine' }));
  await ob.run();
  assert.deepStrictEqual(await ob.counts(), { waiting: 0, attention: 1 });
});

test('two runs at once do not send twice', async () => {
  const { ob, calls } = rig(async () => { await new Promise(r => setTimeout(r, 5)); return {}; });
  await ob.add(edit());
  await Promise.all([ob.run(), ob.run()]);
  assert.strictEqual(calls.length, 1);
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); } catch (e) { console.error('FAIL: ' + name + '\n', e); process.exit(1); }
  }
  console.log(`outbox ok (${tests.length} checks)`);
})();
