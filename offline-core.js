'use strict';
// Offline helpers with no browser parts, so `node offline-core.test.js` can check them. Used by outbox.js and offline.js.

// The fields of `body` that differ from `base` (the last copy of the record the phone saw). No copy: everything.
const blank = v => v == null || v === '';
const sameValue = (a, b) => {
  if (blank(a) || blank(b)) return blank(a) && blank(b);
  if (typeof a === 'object' || typeof b === 'object') return JSON.stringify(a) === JSON.stringify(b);
  return String(a) === String(b) || (a !== '' && b !== '' && !isNaN(a) && !isNaN(b) && +a === +b);
};
function changedFields(base, body) {
  if (!base) return { ...body };
  return Object.fromEntries(Object.entries(body).filter(([k, v]) => !(k in base) || !sameValue(base[k], v)));
}

// Writes that need the server (files, the website editor, new plans, users, plugins, using up stock, reports, login): never queued.
// (The ones whose page reads the new record's id from the answer, like a new plan or a website entry, cannot wait either.)
const BLOCKED = [/^\/auth\//, /^\/files(\/|$)/, /^\/saulaya\/(site|media|social)\//, /^\/saulaya\/plans$/, /^\/saulaya\/make-(batch|blend)/, /^\/saulaya\/users(\/|$)/, /^\/saulaya\/plugins(\/|$)/,
  /^\/saulaya\/(rebuild-batches|fill-costs)/, /^\/saulaya\/plans\/[^/]+\/(make|complete)/, /^\/saulaya\/sell\/report/,
  /^\/saulaya\/sell\/(order|edit-order|done-order|delete-order)$/]; // orders have their own queue in Sell (it passes noQueue); stock add and adjust queue like any save
const blockedReason = (method, path) => (String(method).toUpperCase() !== 'GET' && BLOCKED.some(re => re.test(path)) ? 'Needs a connection' : null);

// The phone's clock can be wrong: keep the gap to the server's clock (from the Date header) and add it to the device time.
const serverOffset = (dateHeader, deviceNow) => { const t = Date.parse(dateHeader); return isNaN(t) ? 0 : t - deviceNow; };
const madeAt = (offset, deviceNow = Date.now()) => new Date(deviceNow + offset).toISOString();

// Placeholder ids for records made offline: 'tmp-' + 32 hex, swapped for the real id once the server has made the record.
const TMP = /tmp-[0-9a-f]{32}/g;
const hex32 = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID().replace(/-/g, '') : Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join(''));
const newTmp = () => 'tmp-' + hex32();
const isTmp = s => typeof s === 'string' && /^tmp-[0-9a-f]{32}$/.test(s);
function swapTmp(value, ids) {
  if (typeof value === 'string') {
    if (isTmp(value) && value in ids) return ids[value]; // the whole value: keep the id's own type
    return value.replace(TMP, m => (m in ids ? String(ids[m]) : m));
  }
  if (Array.isArray(value)) return value.map(v => swapTmp(v, ids));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, swapTmp(v, ids)]));
  return value;
}
const hasTmp = value => JSON.stringify(value ?? null).match(TMP) || [];

// Which request is which. An item path is /items/<table> or /items/<table>/<key>, with an optional ?query.
function parseItemPath(path) {
  const m = /^\/items\/([a-z][a-z0-9_]*)(?:\/([^/?]+))?(?:\?.*)?$/.exec(path);
  return m ? { tbl: m[1], pk: m[2] ? decodeURIComponent(m[2]) : null } : null;
}
// 'create' only for a new record in a table; a custom POST (a note, a plan action) is an edit with no record of its own
const writeKind = (method, path) => (method === 'DELETE' ? 'delete' : method === 'POST' && parseItemPath(path)?.pk === null ? 'create' : 'edit');
const wantsKey = (method, path) => method === 'POST' && parseItemPath(path)?.pk === null; // the server's repeat check covers these (Sell has its own request_id)

// A stock count, as the movement that makes the stock what was counted. Worked out against the stock as it is when this runs,
// which may be hours after it was counted: then the note says both times. d: { ingredientId, counted, factor, unit, why, countedAt }; sum: the movements added up.
function countMovement(d, sum, fmt, nowIso) {
  const diff = Math.round((Number(d.counted) * d.factor - sum) * 1e4) / 1e4;
  if (!diff) return null;
  const late = Date.parse(nowIso) - Date.parse(d.countedAt) > 2 * 60 * 1000;
  const notes = `count: ${d.counted} ${d.unit || ''}${d.why ? ' · ' + d.why : ''}${late ? ` · counted ${fmt(d.countedAt)}, synced ${fmt(nowIso)}` : ''}`;
  return { method: 'POST', path: '/items/ingredient_movements', body: { ingredient_id: Number(d.ingredientId), quantity: diff, reason: 'adjustment', notes } };
}

// Sell's unsent sales are shared by every open copy of the app. `theirs` is the list another copy just saved.
// What this copy is sending right now (`inFlight`, its id), and what it already shows as saved, stay as they are.
function mergeSales(mine, theirs, inFlight) {
  const own = new Map(mine.map(o => [o.id, o])), listed = new Set(theirs.map(o => o.id));
  return [...theirs.map(o => (o.id === inFlight && own.get(o.id) ? own.get(o.id)
    : o.state === 'sending' ? { ...o, state: 'queued' } : o)),
    ...mine.filter(o => !listed.has(o.id) && (o.state === 'ok' || o.id === inFlight))];
}

if (typeof module !== 'undefined') module.exports = { mergeSales, countMovement, changedFields, blockedReason, serverOffset, madeAt, newTmp, isTmp, swapTmp, hasTmp, parseItemPath, writeKind, wantsKey };
