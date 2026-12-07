'use strict';
// Offline support in the browser: the data cache, the queue of changes made offline (on IndexedDB), and the one place that decides
// whether a write goes out now or waits. Loaded after offline-core.js and outbox.js, before app.js. Tested by `node offline.test.js`.
// app.js hands it the real sender (`Offline.init({ send, loggedIn })`); a cached answer or a queued change belongs to one logged-in user.

// Read paths fetched in the background after login so the main screens work offline without opening them first.
// app.js adds the list of every table page (so the keys match what the pages ask for). A role that may not read one just gets a 403, ignored.
const PREFETCH = ['/saulaya/me', '/saulaya/plugins', '/saulaya/sell/skus', '/saulaya/sell/stock', '/saulaya/sell/recent', '/saulaya/plans', '/saulaya/batch-ref-pattern',
  ...['ingredient_stock', 'ingredient_costs', 'sku_stock', 'sale_line_totals', 'recipe_gaps', 'recipe_cost_per_unit', 'recipe_lines_effective', 'product_ingredients']
    .map(v => '/saulaya/view/' + v)];

const Offline = (() => {
  const CACHEABLE = /^\/(items|saulaya)\//;
  const ls = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };

  // ---- storage: IndexedDB, or plain memory when it is not available (private mode) ----
  let memory = { cache: new Map(), outbox: new Map() };
  const memKv = {
    all: async n => [...memory[n].values()].map(v => JSON.parse(JSON.stringify(v))),
    get: async (n, k) => { const v = memory[n].get(k); return v === undefined ? null : JSON.parse(JSON.stringify(v)); },
    put: async (n, v) => { memory[n].set(v.k ?? v.id, JSON.parse(JSON.stringify(v))); },
    del: async (n, k) => { memory[n].delete(k); },
  };
  const idbKv = (() => {
    let db = null;
    const open = () => db ||= new Promise((res, rej) => {
      const r = indexedDB.open('saulaya-offline', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('cache', { keyPath: 'k' }); r.result.createObjectStore('outbox', { keyPath: 'id' }); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    const run = async (n, mode, fn) => { const s = (await open()).transaction(n, mode).objectStore(n); return new Promise((res, rej) => { const q = fn(s); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); };
    return { all: n => run(n, 'readonly', s => s.getAll()), get: async (n, k) => (await run(n, 'readonly', s => s.get(k))) ?? null,
      put: (n, v) => run(n, 'readwrite', s => s.put(v)), del: (n, k) => run(n, 'readwrite', s => s.delete(k)) };
  })();
  const kv = typeof indexedDB !== 'undefined' ? idbKv : memKv;

  // ---- state ----
  let user = ls.get('offlineUser'), send = null, loggedIn = () => true, outbox = null, offset = 0, netDown = false, group = null, ready = Promise.resolve();
  const marks = {}, usedAt = [], listeners = new Set(), notes = [], kinds = {};
  const notify = () => listeners.forEach(f => { try { f(); } catch { /* a listener must not stop the rest */ } });
  const fmtTime = at => (at ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(new Date(at)) : '');
  const isOffline = () => (typeof navigator !== 'undefined' && navigator.onLine === false) || netDown;

  const outStore = { all: async () => (await kv.all('outbox')).filter(e => e.user === user), put: e => kv.put('outbox', { ...e, user }), del: id => kv.del('outbox', id) };
  async function sendOut(req) {
    let body = req.body;
    if (req.method === 'PUT' && /^\/saulaya\/plans\/[^/]+$/.test(req.path) && body && 'version' in body) { // a plan edited offline wins: it is sent against the version the server has now
      body = { ...body, version: (await send(req.path, { method: 'GET' })).version };
    }
    return send(req.path, { method: req.method, body, headers: req.key && wantsKey(req.method, req.path) ? { 'Idempotency-Key': req.key } : undefined });
  }
  const check = q => send('/saulaya/changed-since', { method: 'POST', body: q });

  function init(o = {}) {
    if (o.send) send = o.send;
    if (o.loggedIn) loggedIn = o.loggedIn;
    if (o.userId != null) {
      user = String(o.userId); ls.set('offlineUser', user);
      ready = (async () => { for (const c of await kv.all('cache')) if (c.user !== user) await kv.del('cache', c.k); })(); // nobody else's data stays readable
    }
    outbox = createOutbox({ store: outStore, send: sendOut, check, onChange: notify, kinds, fmtTime });
    notify();
  }

  // ---- data cache ----
  const keyOf = (path, u = user) => u + '|' + path;
  async function cachePut(path, data) {
    if (!CACHEABLE.test(path)) return;
    const u = path === '/saulaya/me' && data?.id ? String(data.id) : user; // /me says who it is
    if (!u) return;
    await ready;
    await kv.put('cache', { k: keyOf(path, u), user: u, path, data, at: Date.now() });
  }
  async function cachedGet(path) {
    await ready;
    const c = user ? await kv.get('cache', keyOf(path)) : null;
    if (!c) return null;
    const cachedAt = new Date(c.at).toISOString();
    usedAt.push(cachedAt);
    return { data: c.data, cachedAt };
  }
  // the last copy of one record, however it was asked for (any ?fields=...), merged
  async function cachedRow(tbl, pk) {
    const prefix = keyOf(`/items/${tbl}/${encodeURIComponent(pk)}`);
    const rows = (await kv.all('cache')).filter(c => c.k === prefix || c.k.startsWith(prefix + '?')).map(c => c.data).filter(d => d && !Array.isArray(d));
    return rows.length ? Object.assign({}, ...rows) : null;
  }

  // what a queued change would look like: the cached lists and record copies show it at once, as if it were saved
  const isRow = (r, pk) => r && typeof r === 'object' && [r.id, r.sku].some(v => v != null && String(v) === String(pk));
  async function localEcho(kind, tbl, pk, fields) {
    const here = `/items/${tbl}/${encodeURIComponent(pk)}`;
    for (const c of await kv.all('cache')) {
      if (c.user !== user || !(c.path === `/items/${tbl}` || c.path.startsWith(`/items/${tbl}?`) || c.path.startsWith(`/items/${tbl}/`))) continue;
      if (c.path.startsWith(`/items/${tbl}/`)) { // a record copy: only this record's
        if (c.path.split('?')[0] !== here || !c.data || Array.isArray(c.data)) continue;
        if (kind === 'delete') { await kv.del('cache', c.k); continue; }
        c.data = { ...c.data, ...fields };
      } else if (Array.isArray(c.data)) { // a list: the columns it has
        c.data = kind === 'delete' ? c.data.filter(r => !isRow(r, pk))
          : c.data.map(r => (isRow(r, pk) ? { ...r, ...Object.fromEntries(Object.entries(fields).filter(([k]) => k in r)) } : r));
      } else continue;
      await kv.put('cache', c);
    }
  }

  // ---- writes ----
  const WORD = { create: 'New', edit: 'Edit', delete: 'Delete' };
  async function write(method, path, opts = {}, label) {
    const reason = blockedReason(method, path), kind = writeKind(method, path), item = parseItemPath(path), pkField = opts.pkField || 'id';
    const key = newTmp().slice(4); // made before the first try: a retry after a dropped connection must carry the same key
    if (opts.noQueue || !isOffline()) {
      try {
        const data = await send(path, { method, body: opts.body, signal: opts.signal, headers: wantsKey(method, path) ? { 'Idempotency-Key': key } : undefined });
        netDown = false;
        if (kind === 'create' && group && data?.[pkField] != null) (marks[group.id] ||= []).push(`${path}/${encodeURIComponent(data[pkField])}`);
        return data;
      } catch (e) {
        if (!(e instanceof TypeError) || opts.noQueue) throw e;
        netDown = true; notify();
      }
    }
    if (reason) throw new Error(reason);
    const g = group || { id: newTmp(), label: label || `${WORD[kind]} ${item ? item.tbl.replace(/_/g, ' ') : path}` };
    const e = { group: g.id, kind, method, path, body: opts.body, key, label: label || g.label, madeAt: madeAt(offset) };
    if (kind === 'create') Object.assign(e, { tmp: newTmp(), pkField });
    if (kind === 'edit' && item?.pk != null && e.body && !Array.isArray(e.body)) {
      Object.assign(e, { tbl: item.tbl, pk: item.pk, body: changedFields(await cachedRow(item.tbl, item.pk), e.body) });
      if (!Object.keys(e.body).length) return null; // nothing differs from what was loaded
    }
    for (const p of marks[g.id] || []) await outbox.noteCreated(g.id, p); // what this save already made on the server, in case the rest fails
    delete marks[g.id];
    await outbox.add(e);
    if (item?.pk != null && (kind === 'delete' || e.tbl)) await localEcho(kind, item.tbl, item.pk, e.body);
    return kind === 'create' ? { [pkField]: e.tmp } : null;
  }
  // everything written inside fn is one save: if a step fails when it syncs, the records the save made are removed again
  async function inGroup(label, fn) {
    group = { id: newTmp(), label };
    try { return await fn(); } finally { delete marks[group.id]; group = null; }
  }

  async function sync() {
    if (!outbox || !send || !loggedIn() || (typeof navigator !== 'undefined' && navigator.onLine === false)) return null;
    const r = await outbox.run();
    if (!r.paused) netDown = false;
    else netDown = true; // the server could not be reached or is down: the bar says so until the next try works
    notes.push(...r.notes); notify();
    return r;
  }
  async function probe() { try { await send('/server/ping', { method: 'GET' }); } catch { /* still down */ } } // any answer clears the offline flag (see authFetch)
  async function wipe() { for (const c of await kv.all('cache')) await kv.del('cache', c.k); }
  async function prefetch(extra = []) {
    for (const p of [...PREFETCH, ...extra]) {
      if (isOffline() || !loggedIn()) return;
      try { await cachePut(p, await send(p, { method: 'GET' })); } catch (e) { if (e instanceof TypeError) return; /* a 403 or 404: not for this role */ }
    }
  }

  return {
    init, kinds, now: () => madeAt(offset), cachePut, cachedGet, write, group: inGroup, sync, wipe, prefetch, probe, pageDone: notify,
    get outbox() { return outbox; }, notes, on: f => listeners.add(f),
    online: () => !isOffline(), alive: () => { if (netDown) { netDown = false; notify(); } },
    noteServerDate: h => { offset = serverOffset(h, Date.now()); },
    beginPage: () => { usedAt.length = 0; }, cacheAges: () => (usedAt.length ? usedAt.reduce((a, b) => (a < b ? a : b)) : null),
    userId: () => user, fmtTime,
    _memory: () => memory, _useMemory: m => { memory = m; },
  };
})();
