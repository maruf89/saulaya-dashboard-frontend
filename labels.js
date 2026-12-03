'use strict';
// Label Layout plugin: prepare labels for the batches of a plan, shown in a frame, exported as PDF there.
// Loaded after embed.js and before app.js; uses h(), api(), note() and isEditor() from app.js, only after the page has started.
// The server (labels.js in the API extension) finds each batch's artwork and fills what it knows; this only asks the user to check.

let labelsState; // one status check per page load: { enabled, ok, ... }
const labelsStatus = () => labelsState ||= api('/saulaya/labels/status').catch(() => ({ enabled: false }));
const labelsOn = async () => (await labelsStatus()).enabled;

// full-screen frame with the plugin; closing it asks the plugin for nothing, the link was one-time
function labelsFrame(title, url) {
  const close = () => { view.destroy(); box.close(); box.remove(); removeEventListener('hashchange', close); };
  const body = h('div', { class: 'labelframe' });
  const box = h('dialog', { class: 'plandialog labelsdialog', 'aria-label': title, oncancel: ev => { ev.preventDefault(); close(); } },
    h('div', { class: 'bar' }, h('h3', {}, title), h('span', { class: 'sp' }), h('button', { type: 'button', 'aria-label': 'Close', onclick: close }, '×')), body);
  document.body.append(box); box.showModal(); addEventListener('hashchange', close);
  const view = LabelLayout.mount(body, url, {
    onExported: ({ pages, labels }) => note(`PDF saved: ${labels} label${labels === 1 ? '' : 's'} on ${pages} sheet${pages === 1 ? '' : 's'}`),
  });
}

// Plan page button and dialog: choose batches, check quantities and the text each artwork needs, open in Label Layout
async function labelsDialog(planId) {
  const rows = await api(`/saulaya/labels/plans/${planId}`);
  const picked = new Map();
  const go = h('button', { class: 'primary', type: 'submit' }, 'Open in Label Layout');
  // says why nothing happens: a disabled button alone gives no reason, and errors must show inside this dialog
  const status = h('p', { class: 'warnText', role: 'status' });
  const tally = () => { go.disabled = !picked.size; status.textContent = picked.size ? '' : 'Tick at least one batch with artwork to print.'; };
  const row = r => {
    if (!r.artwork) return h('div', { class: 'planrow' }, h('div'), h('div', {}, h('div', {}, r.name), h('small', { class: 'warnText' },
      `No artwork for ${r.sku}. ${isEditor() ? 'Add it in Settings › Label Layout.' : 'Ask an editor to add it.'}`)));
    const qty = h('input', { type: 'number', min: 1, max: 100000, step: 1, required: true, value: r.units, 'aria-label': `Labels for ${r.name}` });
    const vars = r.variables.map(v => h('label', {}, v.name + ' ', h('input', { type: 'text', maxlength: 100, value: v.value, placeholder: v.known ? '' : 'type it', 'data-v': v.name })));
    const sync = () => {
      if (box.checked) picked.set(r.item, { r, qty, vars: detail }); else picked.delete(r.item);
      detail.hidden = !box.checked; tally();
    };
    const box = h('input', { type: 'checkbox', 'aria-label': `Print labels for ${r.name}`, onchange: sync });
    const detail = h('div', { class: 'batchnums' }, h('label', {}, 'Labels ', qty), vars);
    box.checked = true; sync(); // starts ticked, in the same state a tick would give
    return h('div', { class: 'planrow' }, h('div', { class: 'pick' }, box), h('div', {},
      h('div', {}, r.name, r.made ? h('span', { class: 'tag' }, 'made') : ''),
      h('small', {}, r.artwork.name, r.artwork.ambiguous ? ' · several artworks match, the first is used' : ''), detail));
  };
  const close = () => { box.close(); box.remove(); removeEventListener('hashchange', close); };
  const box = h('dialog', { class: 'plandialog', 'aria-label': 'Prepare labels', oncancel: ev => { ev.preventDefault(); close(); } },
    h('form', { onsubmit: async ev => {
      ev.preventDefault(); go.disabled = true;
      const lines = [...picked.values()].map(({ r, qty, vars }) => ({ item: r.item, quantity: Number(qty.value),
        variables: Object.fromEntries([...vars.querySelectorAll('[data-v]')].map(i => [i.dataset.v, i.value.trim()])) }));
      try { const { url } = await api(`/saulaya/labels/plans/${planId}/open`, { method: 'POST', body: { lines } }); close(); labelsFrame('Label Layout', url); }
      catch (e) { go.disabled = false; status.textContent = e.message; }
    } },
    h('div', { class: 'bar' }, h('h3', {}, 'Prepare labels'), h('span', { class: 'sp' }), h('button', { type: 'button', 'aria-label': 'Close', onclick: close }, '×')),
    h('p', { class: 'muted' }, 'Tick the batches to print. Date and batch reference come from the batch; check them, and fill in anything the artwork needs.'), status,
    h('div', { class: 'planrows' }, rows.map(row)),
    h('div', { class: 'actions' }, h('span', { class: 'sp' }), go)));
  tally(); addEventListener('hashchange', close);
  document.body.append(box); box.showModal();
}

// the button for the plan page header; nothing when the plugin is not set up
async function labelsButton(planId) {
  const s = await labelsStatus();
  if (!s.enabled) return '';
  return h('button', { type: 'button', disabled: !s.ok, title: s.ok ? '' : 'Label Layout is not reachable: ' + s.error,
    onclick: async ev => { if (planDrafts.get(planId)) return note('Save the plan first: labels use the saved plan', true); ev.target.disabled = true; try { await labelsDialog(planId); } catch (e) { note(e.message, true); } ev.target.disabled = false; } }, 'Prepare labels');
}

// Settings card (editors): is it connected, and open its own library (artwork, SKU connections, sheet presets)
async function labelsSettings() {
  const s = await labelsStatus();
  if (!s.enabled) return h('div', { class: 'card' }, h('h3', {}, 'Label Layout'),
    h('p', { class: 'muted' }, 'Not connected. Set LABEL_LAYOUT_URL and LABEL_LAYOUT_KEY for the API (see backend/README.md).'));
  const years = h('input', { type: 'number', min: 0, max: 20, step: 1, class: 'short', 'aria-label': 'Years added to batch-date', value: (await api('/saulaya/labels/settings')).batchDateAddYears });
  const save = h('button', { type: 'button', onclick: async () => {
    try { await api('/saulaya/labels/settings', { method: 'PUT', body: { batchDateAddYears: Number(years.value) } }); note('Label settings saved'); } catch (e) { note(e.message, true); }
  } }, 'Save');
  return h('div', { class: 'card' }, h('h3', {}, 'Label Layout'),
    h('p', { class: s.ok ? 'muted' : 'warnText' }, s.ok ? `Connected: ${s.name} ${s.version}. Add artwork and connect its layers to SKUs here; batches then get labels from the plan page.` : 'Not reachable: ' + s.error),
    h('div', { class: 'batchnums' }, h('label', {}, 'Add to batch-date ', years, ' years'), save),
    h('p', { class: 'hint' }, 'Moves the date the labels offer forward, e.g. 1 turns a batch made on 01/12/2026 into 01/12/2027. It can still be changed when preparing labels.'),
    h('div', { class: 'actions' }, h('button', { type: 'button', disabled: !s.ok, onclick: async () => {
      try { labelsFrame('Label Layout library', (await api('/saulaya/labels/screens', { method: 'POST', body: {} })).url); } catch (e) { note(e.message, true); }
    } }, 'Open library')));
}
