'use strict';
// Plugin host: lists the plugins the server enabled, loads their browser modules and renders their slots.
// Only defines things; nothing runs (or calls the API) until shell() calls loadPlugins().
window.Saulaya = window.Saulaya || {};
const pluginReg = {};   // id -> { pages, panels, actions } registered by plugin.js
let pluginList = [];    // [{ id, name, status, contributes, settings? }]
const pluginFailed = new Set(); // ids whose script did not load

Saulaya.registerPlugin = (id, mod) => { pluginReg[id] = mod || {}; };

const pluginLoaded = new Map(); // id -> Promise<boolean>; a script is injected once per page load, so plugin code never runs twice
function loadScript(id) {
  if (!pluginLoaded.has(id)) pluginLoaded.set(id, new Promise(resolve => {
    const s = document.createElement('script');
    s.src = 'plugins/' + encodeURIComponent(id) + '/plugin.js';
    s.onload = () => resolve(true);
    s.onerror = () => { s.remove(); resolve(false); };
    document.head.append(s);
  }));
  return pluginLoaded.get(id);
}

async function loadPlugins() {
  pluginFailed.clear(); pluginList = []; // registrations stay (their code ran once) but only the new list's plugins render
  try { pluginList = await api('/saulaya/plugins'); } catch { pluginList = []; } // no plugin list must not stop the app
  await Promise.all(pluginList.map(async p => { if (!(await loadScript(p.id))) pluginFailed.add(p.id); }));
}

const pluginNavItems = () => pluginList.flatMap(p => p.contributes.filter(c => c.slot === 'nav').map(c => ({ p, c })));
const pluginsOverview = () => pluginList.length && typeof isEditor === 'function' && isEditor();
const pluginsOpen = () => !!(pluginsOverview() || pluginNavItems().length);

function pluginNav() {
  return [...(pluginsOverview() ? [['plugins', 'Plugins']] : []),
    ...pluginNavItems().map(({ p, c }) => [`plugins/${p.id}/${c.page}`, c.label])];
}

function pluginDialog(title, node, { onClose } = {}) {
  let done = false;
  const close = () => { if (done) return; done = true; box.close(); box.remove(); removeEventListener('hashchange', close); if (onClose) onClose(); };
  const box = h('dialog', { class: 'plandialog plugindialog', 'aria-label': title, oncancel: ev => { ev.preventDefault(); close(); } },
    h('div', { class: 'bar' }, h('h3', {}, title), h('span', { class: 'sp' }), h('button', { type: 'button', 'aria-label': 'Close', onclick: close }, '×')), node);
  document.body.append(box); box.showModal(); addEventListener('hashchange', close);
  return { close };
}

const pluginCtx = p => ({ id: p.id, me, h, note, status: p.status, dialog: pluginDialog,
  api: (path, opts) => api('/saulaya/plugins/' + p.id + path, opts),
  // a file (e.g. a PDF) from the plugin's endpoints as a Blob, with the same login refresh as api()
  file: async (path, opts) => {
    const r = await authFetch(API + '/saulaya/plugins/' + p.id + path, opts);
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'The file could not be loaded');
    return r.blob();
  } });

const pluginWarn = (p, e) => h('p', { class: 'warnText' }, `${p.name}: ${e && e.message || e}`);

// run one renderer; whatever goes wrong becomes a one-line notice in its place
async function pluginRender(p, pick, ...args) {
  try {
    if (pluginFailed.has(p.id)) throw new Error('its screen module could not be loaded');
    const fn = pick(pluginReg[p.id] || {});
    if (typeof fn !== 'function') throw new Error('not available');
    return [await fn(pluginCtx(p), ...args)].flat(Infinity).filter(n => n != null && n !== false && n !== '');
  } catch (e) { return [pluginWarn(p, e)]; }
}

async function pluginSlot(slot, args = {}) {
  const out = [];
  for (const p of pluginList) {
    const mine = p.contributes.filter(c => c.slot === slot && (slot !== 'record.panel' || c.table === args.table));
    if (!mine.length) continue;
    out.push(...await pluginRender(p, slot === 'record.panel' ? m => m.panels?.[args.table] : m => m.actions?.plan, args.table ? { id: args.id } : { planId: args.planId, dirty: args.dirty }));
  }
  return out;
}
// the slot's nodes in a box filled when they are ready, so the page around it renders at once
function pluginSlotLater(slot, args) {
  const box = h('div', { class: 'pluginslot' });
  pluginSlot(slot, args).then(nodes => box.replaceChildren(...nodes), e => box.replaceChildren(h('p', { class: 'warnText' }, e.message)));
  return box;
}
// a status message that already says what is wrong ("Not set up: ...", "... is not reachable") is shown as it is
const pluginProblem = s => /\bnot (set up|reachable)\b/i.test(s.message || '') ? s.message : 'Not reachable: ' + s.message;

function pluginSettingsForm(p) {
  const { schema, values } = p.settings;
  const inputs = schema.map(d => {
    const v = values?.[d.key] ?? d.default;
    const el = d.type === 'bool' ? h('input', { type: 'checkbox', checked: !!v })
      : d.type === 'int' ? h('input', { type: 'number', class: 'short', min: d.min, max: d.max, step: 1, value: v })
      : h('input', { type: 'text', maxlength: d.maxLength, value: v });
    return [d, el];
  });
  const read = (d, el) => d.type === 'bool' ? el.checked : d.type === 'int' ? Number(el.value) : el.value;
  return h('form', { onsubmit: async ev => {
    ev.preventDefault();
    try {
      p.settings.values = await api(`/saulaya/plugins/${encodeURIComponent(p.id)}/settings`, { method: 'PUT', body: Object.fromEntries(inputs.map(([d, el]) => [d.key, read(d, el)])) });
      note(p.name + ' settings saved');
    } catch (e) { note(e.message, true); }
  } },
  inputs.map(([d, el]) => h('div', { class: 'f' }, h('label', {}, d.label + ' ', el, d.unit ? ' ' + d.unit : ''), d.hint ? h('small', { class: 'hint' }, d.hint) : '')),
  schema.length ? h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'submit' }, 'Save')) : '');
}

async function pluginsPage(rest = []) {
  const [id, page] = rest;
  if (!id) {
    if (!pluginsOverview()) return [h('p', {}, 'Page not found')];
    return [h('h2', {}, 'Plugins'), pluginList.map(p => h('div', { class: 'card' }, h('h3', {}, p.name),
      h('p', { class: p.status.ok ? 'muted' : 'warnText' }, p.status.ok ? 'Connected' : pluginProblem(p.status)),
      p.settings ? pluginSettingsForm(p) : ''))];
  }
  const hit = pluginNavItems().find(({ p, c }) => p.id === id && c.page === page);
  if (!hit) return [h('p', {}, 'Page not found')];
  return pluginRender(hit.p, m => m.pages?.[page]);
}
