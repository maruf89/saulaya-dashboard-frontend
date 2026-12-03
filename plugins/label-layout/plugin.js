'use strict';
// Label Layout plugin, browser side (server side: backend/extensions/directus-extension-saulaya-api/plugins/label-layout).
// Registers its screens with the plugin host (plugins.js); loaded only when the server lists the plugin.
// The server finds each batch's artwork and fills what it knows; this only asks the user to check.
(function () {
  let embed; // embed.js (LabelLayout.mount) loads on first use
  const loadEmbed = () => embed ||= new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = 'plugins/label-layout/embed.js'; s.onload = ok; s.onerror = () => { embed = null; s.remove(); no(new Error('Label Layout screens could not be loaded')); };
    document.head.append(s);
  });

  // the plugin's screens in a frame inside `box`; the link was one-time
  async function mountFrame(ctx, box, url) {
    await loadEmbed();
    return LabelLayout.mount(box, url, {
      onExported: ({ pages, labels }) => ctx.note(`PDF saved: ${labels} label${labels === 1 ? '' : 's'} on ${pages} sheet${pages === 1 ? '' : 's'}`),
    });
  }
  async function frameDialog(ctx, title, url) {
    let view;
    const box = ctx.h('div', { class: 'labelframe' }), d = ctx.dialog(title, box, { onClose: () => view && view.destroy() });
    try { view = await mountFrame(ctx, box, url); } catch (e) { d.close(); throw e; }
    if (!document.body.contains(box)) view.destroy(); // closed while loading
  }

  // Plan page dialog: choose batches, check quantities and the text each artwork needs, open in Label Layout
  async function prepareDialog(ctx, planId) {
    const h = ctx.h, rows = await ctx.api(`/plans/${planId}`);
    const picked = new Map();
    const go = h('button', { class: 'primary', type: 'submit' }, 'Open in Label Layout');
    // says why nothing happens: a disabled button alone gives no reason, and errors must show inside this dialog
    const status = h('p', { class: 'warnText', role: 'status' });
    const tally = () => { go.disabled = !picked.size; status.textContent = picked.size ? '' : 'Tick at least one batch with artwork to print.'; };
    const row = r => {
      if (!r.artwork) return h('div', { class: 'planrow' }, h('div'), h('div', {}, h('div', {}, r.name), h('small', { class: 'warnText' },
        `No artwork for ${r.sku}. ${isEditor() ? 'Add it under Plugins › Label Layout.' : 'Ask an editor to add it.'}`)));
      const qty = h('input', { type: 'number', min: 1, max: 100000, step: 1, required: true, value: r.units, 'aria-label': `Labels for ${r.name}` });
      const vars = r.variables.map(v => h('label', {}, v.name + ' ', h('input', { type: 'text', maxlength: 100, value: v.value, placeholder: v.known ? '' : 'type it', 'data-v': v.name })));
      const detail = h('div', { class: 'batchnums' }, h('label', {}, 'Labels ', qty), vars);
      const sync = () => {
        if (box.checked) picked.set(r.item, { r, qty, vars: detail }); else picked.delete(r.item);
        detail.hidden = !box.checked; tally();
      };
      const box = h('input', { type: 'checkbox', 'aria-label': `Print labels for ${r.name}`, onchange: sync });
      box.checked = true; sync(); // starts ticked, in the same state a tick would give
      return h('div', { class: 'planrow' }, h('div', { class: 'pick' }, box), h('div', {},
        h('div', {}, r.name, r.made ? h('span', { class: 'tag' }, 'made') : ''),
        h('small', {}, r.artwork.name, r.artwork.ambiguous ? ' · several artworks match, the first is used' : ''), detail));
    };
    const form = h('form', { onsubmit: async ev => {
      ev.preventDefault(); go.disabled = true;
      const lines = [...picked.values()].map(({ r, qty, vars }) => ({ item: r.item, quantity: Number(qty.value),
        variables: Object.fromEntries([...vars.querySelectorAll('[data-v]')].map(i => [i.dataset.v, i.value.trim()])) }));
      try { const { url } = await ctx.api(`/plans/${planId}/open`, { method: 'POST', body: { lines } }); d.close(); await frameDialog(ctx, 'Label Layout', url); }
      catch (e) { go.disabled = false; status.textContent = e.message; }
    } },
    h('p', { class: 'muted' }, 'Tick the batches to print. Date and batch reference come from the batch; check them, and fill in anything the artwork needs.'), status,
    h('div', { class: 'planrows' }, rows.map(row)),
    h('div', { class: 'actions' }, h('span', { class: 'sp' }), go));
    tally();
    const d = ctx.dialog('Prepare labels', form);
  }

  const openLibrary = async (ctx, sku) => frameDialog(ctx, 'Label Layout library', (await ctx.api('/library', { method: 'POST', body: sku ? { sku } : {} })).url);

  Saulaya.registerPlugin('label-layout', {
    pages: {
      library: async ctx => {
        const box = ctx.h('div', { class: 'labelframe' });
        const view = await mountFrame(ctx, box, (await ctx.api('/library', { method: 'POST', body: {} })).url);
        addEventListener('hashchange', () => view.destroy(), { once: true }); // leaving the page
        return box;
      },
    },
    panels: {
      skus: async (ctx, { id }) => {
        const h = ctx.h, { artwork, ambiguous } = await ctx.api(`/sku/${encodeURIComponent(id)}`);
        const open = label => isEditor() ? h('button', { type: 'button', onclick: () => openLibrary(ctx, id).catch(e => ctx.note(e.message, true)) }, label) : '';
        return h('div', { class: 'card' }, h('h3', {}, 'Label artwork'),
          artwork ? h('p', {}, `${artwork.name} (layer ${artwork.layer})`, ambiguous ? ' · several artworks match; the first is used' : '', ' ', open('Open in Label Layout'))
            : h('p', { class: 'muted' }, 'No label artwork for this SKU ', open('Add label artwork')));
      },
    },
    actions: {
      plan: (ctx, { planId }) => ctx.h('button', { type: 'button', disabled: !ctx.status.ok, title: ctx.status.ok ? '' : 'Label Layout is not reachable: ' + ctx.status.message,
        onclick: async ev => {
          if (planDrafts.get(planId)) return ctx.note('Save the plan first: labels use the saved plan', true);
          ev.target.disabled = true;
          try { await prepareDialog(ctx, planId); } catch (e) { ctx.note(e.message, true); }
          ev.target.disabled = false;
        } }, 'Prepare labels'),
    },
  });
})();
