'use strict';
// The queue of changes made offline: sends them in order when the connection is back, and keeps a failed save from leaving half a record.
// No browser parts: the storage, the network and the history check are passed in (see createOutbox), so `node outbox.test.js` can run it.
// An entry is { id, seq, group, kind: 'edit'|'create'|'delete'|'intent'|'sell', method, path, body, key, label, madeAt, state, error, notes, ... }.
// State: waiting -> sending -> done (then cleared once its whole group is done) | failed | blocked (held behind a failed entry of its group,
// or one that uses a placeholder id of a failed group).
(function (core) {
  const { swapTmp, hasTmp, newTmp } = core;
  const uid = () => 'ob-' + newTmp().slice(4);
  const retryable = e => e instanceof TypeError || (e && ([502, 503, 504].includes(e.status) || e.auth || e.code === 'REQUEST_IN_PROGRESS')); // no connection, the server is down, the login ran out, or the first try of this save is still running: try again later
  // A 500 is not in that list: it is the database refusing (a rule or trigger), where waiting would hold the whole queue for ever,
  // or the database being unreachable. `later` below asks the server which.
  const LIVE = ['waiting', 'sending', 'failed', 'blocked'];

  // store: { all(), put(entry), del(id) }
  // send({ method, path, body, key }) resolves with the answer's data; throws a TypeError without a connection, or an Error with .status for an HTTP failure
  // check({ tbl, pk, fields, since }) -> { logged, stale, deleted, by, at }
  // kinds: { [intent]: async entry -> { method, path, body } | null }, run just before an 'intent' entry is sent
  function createOutbox({ store, send, check, onChange = () => {}, kinds = {}, fmtTime = at => String(at || '').slice(11, 16) }) {
    let running = null;
    // /saulaya/me reads the database: if that fails too, the 500 was an outage and everything waits
    const databaseDown = () => send({ method: 'GET', path: '/saulaya/me' }).then(() => false, e => e instanceof TypeError || e.status >= 500);
    const later = async err => retryable(err) || (err?.status === 500 && await databaseDown());
    const ordered = async () => (await store.all()).sort((a, b) => a.seq - b.seq);
    const nextSeq = async () => Math.max(0, ...(await store.all()).map(e => e.seq || 0)) + 1;

    async function add(partial) {
      const e = { notes: [], error: null, ...partial, id: uid(), key: partial.key || newTmp().slice(4), state: 'waiting', seq: await nextSeq() };
      e.group ||= e.id;
      await store.put(e); onChange();
      return e;
    }
    // a create the screen sent straight to the server inside a group: remembered so a later failure of the group can delete it again
    async function noteCreated(group, path) {
      await store.put({ id: uid(), seq: await nextSeq(), group, kind: 'created', method: 'DELETE', path, rollbackPath: path, state: 'done', notes: [] });
    }

    // delete the records a failed group made; stops at a network error and picks up again on the next run
    async function rollbackPass() {
      for (const e of await ordered()) {
        if (!e.rollback || e.rolledBack) continue;
        try { await send({ method: 'DELETE', path: e.rollbackPath }); }
        catch (err) { if (await later(err)) return false; /* already gone or refused: nothing more to do */ }
        e.rolledBack = true; await store.put(e);
      }
      return true;
    }

    async function failGroup(all, e, err) {
      e.state = 'failed'; e.error = err.message || 'Failed'; await store.put(e);
      const tmps = new Set();
      for (const x of all.filter(y => y.group === e.group && y !== e)) {
        if (x.kind === 'created') { x.rollback = true; await store.put(x); continue; }
        if (x.state === 'done' && x.kind === 'create' && x.realId != null) { // made on the server: take it out again
          Object.assign(x, { rollbackPath: `${x.path}/${x.realId}`, rollback: true, rolledBack: false, realId: null, state: 'blocked' });
        } else if (x.state === 'waiting') x.state = 'blocked';
        await store.put(x);
      }
      for (const x of all) if (x.group === e.group && x.tmp) tmps.add(x.tmp);
      for (let again = true; again;) { // whatever uses a placeholder of a held entry is held too
        again = false;
        for (const x of all) {
          if (x.state !== 'waiting' || x.group === e.group && x.state !== 'waiting') continue;
          if (hasTmp([x.path, x.body, x.pk]).some(t => tmps.has(t))) { x.state = 'blocked'; await store.put(x); if (x.tmp) tmps.add(x.tmp); again = true; }
        }
      }
      await rollbackPass();
    }

    async function runOnce() {
      const notes = [], say = (e, text) => { notes.push(text); e.notes = [...(e.notes || []), text]; };
      if (!(await rollbackPass())) return { notes, paused: true };
      const all = await ordered();
      for (const e of all) {
        if (e.state !== 'waiting') continue;
        const ids = {};
        for (const x of all) if (x.tmp && x.realId != null) ids[x.tmp] = x.realId;
        let req;
        if (e.kind === 'intent') {
          try { req = await (kinds[e.intent] ? kinds[e.intent](e) : null); }
          catch (err) { if (await later(err)) return { notes, paused: true }; await failGroup(all, e, err); continue; }
          if (!req) { e.state = 'done'; await store.put(e); continue; }
        } else {
          const r = swapTmp({ method: e.method, path: e.path, body: e.body, pk: e.pk }, ids);
          if (hasTmp(r).length) { e.state = 'blocked'; await store.put(e); continue; } // its record was never made
          req = { method: r.method, path: r.path, body: r.body };
          if (e.kind === 'edit' && e.tbl && r.pk != null && req.body && !hasTmp(e.pk).length) {
            let c;
            try { c = await check({ tbl: e.tbl, pk: r.pk, fields: Object.keys(req.body), since: e.madeAt }); }
            catch (err) { if (retryable(err) || err.status >= 500) return { notes, paused: true }; c = { logged: false }; } // a broken check must not mean overwrite
            if (!c.logged) say(e, `No change history for ${e.tbl}: sent as it is (the last to sync wins).`);
            else if (c.deleted) { say(e, `Skipped ${e.label}: it was deleted${c.by ? ' by ' + c.by : ''} after your change.`); e.state = 'done'; await store.put(e); continue; }
            else if (c.stale.length) {
              say(e, `Kept the newer value of ${c.stale.join(', ')} (${c.by || 'someone'}, ${fmtTime(c.at)}) on ${e.label}.`);
              req.body = Object.fromEntries(Object.entries(req.body).filter(([k]) => !c.stale.includes(k)));
              if (!Object.keys(req.body).length) { e.state = 'done'; await store.put(e); continue; }
            }
          }
        }
        req.key = e.key;
        e.state = 'sending'; await store.put(e);
        try {
          const data = await send(req);
          e.state = 'done';
          if (e.kind === 'create') e.realId = data?.[e.pkField || 'id'] ?? null;
          await store.put(e);
        } catch (err) {
          if (await later(err)) { e.state = 'waiting'; await store.put(e); return { notes, paused: true }; }
          await failGroup(all, e, err);
        }
      }
      // a group that is wholly done is cleared
      const left = await ordered();
      for (const g of new Set(left.map(e => e.group))) {
        const members = left.filter(e => e.group === g);
        if (members.every(e => e.state === 'done')) for (const m of members) await store.del(m.id);
      }
      return { notes, paused: false };
    }

    function run() {
      if (running) return running;
      running = runOnce().finally(() => { running = null; onChange(); });
      return running;
    }
    const list = async () => (await ordered()).filter(e => LIVE.includes(e.state));
    async function counts() {
      const l = await list();
      return { waiting: l.filter(e => e.state !== 'failed').length, attention: l.filter(e => e.state === 'failed').length };
    }
    const pendingCount = async () => (await list()).length;

    // put a failed group back in the queue: what it made is gone, so its creates get new keys (a replayed answer would point at a deleted record)
    async function retry(id) {
      const all = await ordered(), e = all.find(x => x.id === id);
      if (!e || !(await rollbackPass())) return false;
      for (const x of all) {
        if (x.kind === 'created') { if (x.group === e.group) await store.del(x.id); continue; }
        const mine = x.group === e.group;
        if (!mine && x.state !== 'blocked') continue;
        if (x.state === 'done' && !(x.kind === 'create' || x.kind === 'intent' || hasTmp([x.path, x.body, x.pk]).length)) continue;
        Object.assign(x, { state: 'waiting', error: null, realId: null, rollback: false, rolledBack: false, notes: [] });
        if (x.kind === 'create' || x.kind === 'intent') x.key = newTmp().slice(4);
        await store.put(x);
      }
      onChange();
      return true;
    }
    // drop a failed group, and whatever depended on its placeholder ids
    async function discard(id) {
      const all = await ordered(), e = all.find(x => x.id === id);
      if (!e || !(await rollbackPass())) return false;
      const tmps = new Set(all.filter(x => x.group === e.group && x.tmp).map(x => x.tmp));
      for (const x of all) {
        if (x.group === e.group || hasTmp([x.path, x.body, x.pk]).some(t => tmps.has(t))) await store.del(x.id);
      }
      onChange();
      return true;
    }
    return { add, noteCreated, run, list, counts, pendingCount, retry, discard };
  }

  if (typeof module !== 'undefined') module.exports = { createOutbox };
  else globalThis.createOutbox = createOutbox;
})(typeof module !== 'undefined' ? require('./offline-core.js') : { swapTmp, hasTmp, newTmp });
