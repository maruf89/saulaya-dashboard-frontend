// node offline.test.js: loads the real offline-core.js, outbox.js and offline.js into a fake browser (no IndexedDB, so the memory store is used)
const vm = require('vm'), fs = require('fs'), assert = require('assert');
const mem = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };

function boot({ online = true, user = 'u1', shared } = {}) {
  const sandbox = { navigator: { onLine: online }, localStorage: shared?.localStorage || mem(), sessionStorage: mem(), console, setTimeout, clearTimeout,
    crypto: require('crypto').webcrypto, addEventListener() {}, document: { addEventListener() {}, visibilityState: 'visible' } };
  const ctx = vm.createContext(sandbox);
  for (const f of ['offline-core.js', 'outbox.js', 'offline.js']) vm.runInContext(fs.readFileSync(__dirname + '/' + f, 'utf8'), ctx, { filename: f });
  const net = () => vm.runInContext("new TypeError('Failed to fetch')", ctx);
  const O = vm.runInContext('Offline', ctx);
  const sent = [], answers = {};
  let down = false;
  const send = async (path, opts = {}) => {
    sent.push({ path, method: opts.method || 'GET', body: opts.body, headers: opts.headers });
    if (down) throw net();
    const a = answers[(opts.method || 'GET') + ' ' + path];
    return typeof a === 'function' ? a(opts) : a === undefined ? null : a;
  };
  O.init({ userId: user, send, loggedIn: () => true });
  return { O, sent, answers, setDown: (v, flag = true) => { down = v; if (flag) sandbox.navigator.onLine = !v; }, net, sandbox }; // setDown(true, false): the browser still says online, the requests just fail
}
const plain = v => JSON.parse(JSON.stringify(v));
const tests = [];
const test = (n, f) => tests.push([n, f]);

test('a GET answer is cached and served when the network fails', async () => {
  const { O } = boot();
  await O.cachePut('/items/ingredients?limit=-1', [{ id: 1 }]);
  const c = await O.cachedGet('/items/ingredients?limit=-1');
  assert.deepStrictEqual(plain(c.data), [{ id: 1 }]);
  assert.ok(c.cachedAt.endsWith('Z'));
  assert.strictEqual(await O.cachedGet('/items/never-seen'), null);
});

test('an offline edit is queued with only the changed fields', async () => {
  const { O, sent } = boot({ online: false });
  await O.cachePut('/items/ingredients/3?fields=price,name', { price: 5, name: 'Honey' });
  const r = await O.write('PATCH', '/items/ingredients/3', { body: { price: '5', name: 'Wild honey' } }, 'Edit ingredient: Honey');
  assert.strictEqual(r, null);
  assert.strictEqual(sent.length, 0);
  const [e] = plain(await O.outbox.list());
  assert.deepStrictEqual([e.kind, e.tbl, e.pk, e.body, e.label, e.state], ['edit', 'ingredients', '3', { name: 'Wild honey' }, 'Edit ingredient: Honey', 'waiting']);
  assert.ok(e.madeAt.endsWith('Z'));
});

test('an offline edit that changes nothing queues nothing', async () => {
  const { O } = boot({ online: false });
  await O.cachePut('/items/ingredients/3', { price: 5 });
  await O.write('PATCH', '/items/ingredients/3', { body: { price: 5 } });
  assert.strictEqual((await O.outbox.list()).length, 0);
});

test('an offline create returns a placeholder id that a later write can use', async () => {
  const { O } = boot({ online: false });
  const made = await O.group('New product: Lavender', async () => {
    const r = await O.write('POST', '/items/products', { body: { name: 'Lavender' }, pkField: 'id' });
    await O.write('POST', '/items/product_recipe_lines', { body: { product_id: r.id, amount: 3 } });
    return r;
  });
  assert.match(made.id, /^tmp-[0-9a-f]{32}$/);
  const l = plain(await O.outbox.list());
  assert.deepStrictEqual(l.map(e => e.group === l[0].group), [true, true]);
  assert.strictEqual(l[1].body.product_id, made.id);
  assert.strictEqual(l[0].label, 'New product: Lavender');
});

test('a blocked write offline says it needs a connection', async () => {
  const { O } = boot({ online: false });
  await assert.rejects(O.write('POST', '/saulaya/plans/4/make', { body: {} }), /Needs a connection/);
  await assert.rejects(O.write('POST', '/files', {}), /Needs a connection/);
});

test('online, a create goes straight out with an Idempotency-Key and nothing is queued', async () => {
  const { O, sent, answers } = boot();
  answers['POST /items/products'] = { id: 9 };
  const r = await O.write('POST', '/items/products', { body: { name: 'x' } });
  assert.deepStrictEqual(plain(r), { id: 9 });
  assert.match(sent[0].headers['Idempotency-Key'], /^[\w-]{8,64}$/);
  assert.strictEqual((await O.outbox.list()).length, 0);
});

test('online, an edit goes straight out with no key', async () => {
  const { O, sent } = boot();
  await O.write('PATCH', '/items/ingredients/3', { body: { price: 6 } });
  assert.strictEqual(sent[0].headers, undefined);
});

test('a network failure mid-send queues the create under the same key', async () => {
  const { O, sent, setDown } = boot();
  setDown(true, false);
  const r = await O.write('POST', '/items/products', { body: { name: 'x' } });
  assert.match(r.id, /^tmp-/);
  const [e] = plain(await O.outbox.list());
  assert.strictEqual(e.key, sent[0].headers['Idempotency-Key']);
});

test('a network failure on a blocked write throws', async () => {
  const { O, setDown } = boot();
  setDown(true, false);
  await assert.rejects(O.write('POST', '/saulaya/site/publish', { body: {} }), /Needs a connection/);
});

test('noQueue rethrows a network failure instead of queueing', async () => {
  const { O, setDown } = boot();
  setDown(true, false);
  await assert.rejects(O.write('POST', '/saulaya/sell/order', { body: {}, noQueue: true }), e => e.name === 'TypeError');
  assert.strictEqual((await O.outbox.list()).length, 0);
});

test('sync sends the queued change with its key once the connection is back', async () => {
  const { O, sent, answers, setDown } = boot({ online: false });
  answers['POST /items/products'] = { id: 5 };
  const r = await O.write('POST', '/items/products', { body: { name: 'x' } });
  await O.write('PATCH', `/items/products/${r.id}`, { body: { sort: 2 } });
  setDown(false);
  await O.sync();
  assert.deepStrictEqual(sent.filter(s => s.method !== 'GET').map(s => [s.method, s.path]), [['POST', '/items/products'], ['PATCH', '/items/products/5']]);
  assert.ok(sent[0].headers['Idempotency-Key']);
  assert.strictEqual((await O.outbox.list()).length, 0);
});

test('a different user cannot read or send the first user\'s data', async () => {
  const shared = { localStorage: mem() };
  const a = boot({ online: false, user: 'A', shared });
  await a.O.cachePut('/items/ingredients', [{ id: 1 }]);
  await a.O.write('PATCH', '/items/ingredients/3', { body: { price: 1 } });
  const dbs = a.O._memory(); // the memory store is shared with the next user of this fake browser
  const b = boot({ online: true, user: 'B', shared });
  b.O._useMemory(dbs);
  b.O.init({ userId: 'B', send: async () => null, loggedIn: () => true });
  assert.strictEqual(await b.O.cachedGet('/items/ingredients'), null);
  assert.strictEqual((await b.O.outbox.list()).length, 0);
  assert.strictEqual(plain(await a.O.outbox.list()).length, 1); // still there for A
});

test('wipe clears the cache and keeps the queue', async () => {
  const { O } = boot({ online: false });
  await O.cachePut('/items/ingredients', [{ id: 1 }]);
  await O.write('PATCH', '/items/ingredients/3', { body: { price: 1 } });
  await O.wipe();
  assert.strictEqual(await O.cachedGet('/items/ingredients'), null);
  assert.strictEqual((await O.outbox.list()).length, 1);
});

test('an offline edit also updates the cached copies, so the lists show it', async () => {
  const { O } = boot({ online: false });
  await O.cachePut('/items/ingredients?limit=-1&fields=id,name,price', [{ id: 3, name: 'Honey', price: 5 }, { id: 4, name: 'Wax', price: 2 }]);
  await O.cachePut('/items/ingredients/3', { id: 3, name: 'Honey', price: 5, notes: null });
  await O.write('PATCH', '/items/ingredients/3', { body: { price: 9, notes: 'x' } });
  const list = (await O.cachedGet('/items/ingredients?limit=-1&fields=id,name,price')).data;
  assert.deepStrictEqual(plain(list), [{ id: 3, name: 'Honey', price: 9 }, { id: 4, name: 'Wax', price: 2 }]); // only the columns the list has
  assert.deepStrictEqual(plain((await O.cachedGet('/items/ingredients/3')).data), { id: 3, name: 'Honey', price: 9, notes: 'x' });
});

test('an offline delete removes the row from the cached list', async () => {
  const { O } = boot({ online: false });
  await O.cachePut('/items/ingredients?limit=-1', [{ id: 3 }, { id: 4 }]);
  await O.write('DELETE', '/items/ingredients/3', {});
  assert.deepStrictEqual(plain((await O.cachedGet('/items/ingredients?limit=-1')).data), [{ id: 4 }]);
  assert.strictEqual(await O.cachedGet('/items/ingredients/3'), null);
});

test('a queued plan save goes out with the version the server has now', async () => {
  const { O, sent, answers, setDown } = boot({ online: false });
  answers['GET /saulaya/plans/12'] = { id: 12, version: 7 };
  await O.write('PUT', '/saulaya/plans/12', { body: { name: 'May', data: {}, version: 3 } });
  setDown(false);
  await O.sync();
  const put = sent.find(x => x.method === 'PUT');
  assert.strictEqual(put.body.version, 7);
  assert.strictEqual(put.body.name, 'May');
});

test('the clock offset from a Date header shifts madeAt', async () => {
  const { O } = boot({ online: false });
  O.noteServerDate(new Date(Date.now() + 3600e3).toUTCString());
  await O.write('PATCH', '/items/ingredients/3', { body: { price: 1 } });
  const [e] = plain(await O.outbox.list());
  const hoursAhead = (new Date(e.madeAt) - Date.now()) / 3600e3;
  assert.ok(hoursAhead > 0.99 && hoursAhead < 1.01, 'madeAt is an hour ahead: ' + hoursAhead);
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); } catch (e) { console.error('FAIL: ' + name + '\n', e); process.exit(1); }
  }
  console.log(`offline ok (${tests.length} checks)`);
})();
