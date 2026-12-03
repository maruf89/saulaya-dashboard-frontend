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

  const isEditor = ctx => ctx.me.role === 'editor' || ctx.me.role === 'admin';
  // label stock is only kept when Label Layout reports what each job printed
  const tracks = ctx => (ctx.status.features || []).includes('jobResults');

  // the plugin's screens in a frame inside `box`; the link was one-time
  // jobId: the job this frame shows, so an export can be recorded in label stock (none for the library)
  async function mountFrame(ctx, box, url, jobId) {
    await loadEmbed();
    return LabelLayout.mount(box, url, {
      onExported: async ({ pages, labels }) => {
        const sheets = `${labels} label${labels === 1 ? '' : 's'} on ${pages} sheet${pages === 1 ? '' : 's'}`;
        if (!jobId || !tracks(ctx)) return ctx.note(`PDF saved: ${sheets}`);
        try { await ctx.api(`/jobs/${encodeURIComponent(jobId)}/sync`, { method: 'POST' }); ctx.note(`PDF saved: ${sheets}, recorded in label stock`); }
        catch (e) { ctx.note(`PDF saved: ${sheets}. Not recorded in label stock: ${e.message}`, true); }
      },
    });
  }
  async function frameDialog(ctx, title, url, jobId) {
    let view;
    const box = ctx.h('div', { class: 'labelframe' }), d = ctx.dialog(title, box, { onClose: () => view && view.destroy() });
    try { view = await mountFrame(ctx, box, url, jobId); } catch (e) { d.close(); throw e; }
    if (!document.body.contains(box)) view.destroy(); // closed while loading
  }

  // Plan page dialog: choose batches, check quantities and the text each artwork needs, open in Label Layout
  async function prepareDialog(ctx, planId) {
    const h = ctx.h, { canTrack, rows } = await ctx.api(`/plans/${planId}`);
    const picked = new Map();
    const go = h('button', { class: 'primary', type: 'submit' }, 'Open in Label Layout');
    // says why nothing happens: a disabled button alone gives no reason, and errors must show inside this dialog
    const status = h('p', { class: 'warnText', role: 'status' });
    const tally = () => { go.disabled = !picked.size; status.textContent = picked.size ? '' : 'Tick at least one batch with artwork to print.'; };
    // label stock and its count, here because makers cannot open SKU pages. Buttons, not a form: this is inside the dialog's form
    const stockOf = r => {
      if (!canTrack) return '';
      const shown = h('span', {}, `${r.labelStock} labels in stock`);
      const n = h('input', { type: 'number', class: 'short', min: 0, max: 100000, step: 1, value: Math.max(0, r.labelStock), 'aria-label': `Labels of ${r.sku} counted` });
      const save = async () => {
        try {
          const v = await ctx.api(`/sku/${encodeURIComponent(r.sku)}/count`, { method: 'PUT', body: { count: n.value === '' ? null : Number(n.value) } });
          shown.textContent = `${v.stock.expected} labels in stock`; edit.hidden = true; status.textContent = ''; ctx.note('Count saved');
        } catch (e) { status.textContent = e.message; }
      };
      n.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); save(); } }); // not the dialog's submit
      const edit = h('span', { hidden: true }, ' ', h('label', {}, 'Counted ', n), ' ', h('button', { type: 'button', onclick: save }, 'Save'));
      return h('span', {}, ' · ', shown, ' ', h('button', { type: 'button', onclick: () => { edit.hidden = !edit.hidden; if (!edit.hidden) n.focus(); } }, 'Update count'), edit);
    };
    const row = r => {
      if (!r.artwork) return h('div', { class: 'planrow' }, h('div'), h('div', {}, h('div', {}, r.name), h('small', { class: 'warnText' },
        `No artwork for ${r.sku}. ${isEditor(ctx) ? 'Add it under Plugins › Label Layout.' : 'Ask an editor to add it.'}`), h('small', {}, stockOf(r))));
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
        h('small', {}, r.artwork.name, r.artwork.ambiguous ? ' · several artworks match, the first is used' : '', stockOf(r)), detail));
    };
    const fillBox = h('input', { type: 'checkbox' }); fillBox.checked = true;
    const fillRow = (ctx.status.features || []).includes('fillers') ? h('label', {}, fillBox, ' Fill leftover space with extra labels') : '';
    const form = h('form', { onsubmit: async ev => {
      ev.preventDefault(); go.disabled = true;
      const lines = [...picked.values()].map(({ r, qty, vars }) => ({ item: r.item, quantity: Number(qty.value),
        variables: Object.fromEntries([...vars.querySelectorAll('[data-v]')].map(i => [i.dataset.v, i.value.trim()])) }));
      let job;
      try { job = await ctx.api(`/plans/${planId}/open`, { method: 'POST', body: { lines, ...(fillRow && { fill: fillBox.checked }) } }); }
      catch (e) { go.disabled = false; status.textContent = e.message; return; }
      d.close(); // from here this dialog is gone, so errors are a toast
      frameDialog(ctx, 'Label Layout', job.url, job.id).catch(e => ctx.note(e.message, true));
    } },
    h('p', { class: 'muted' }, 'Tick the batches to print. Date and batch reference come from the batch; check them, and fill in anything the artwork needs.'), status,
    h('div', { class: 'planrows' }, rows.map(row)), fillRow,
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
        const h = ctx.h;
        const open = label => isEditor(ctx) ? h('button', { type: 'button', onclick: () => openLibrary(ctx, id).catch(e => ctx.note(e.message, true)) }, label) : '';
        const day = at => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
        // a PDF opens in a new tab from a blob URL; the window is opened before the wait so the click still counts
        const view = async () => {
          const w = window.open('', '_blank');
          if (!w) return ctx.note('The browser blocked the new tab: allow pop-ups for this site to view the label', true);
          try {
            const url = URL.createObjectURL(await ctx.file(`/sku/${encodeURIComponent(id)}/preview`));
            w.location = url;
            setTimeout(() => URL.revokeObjectURL(url), 60000); // the tab has loaded it by then
          } catch (e) { w.close(); ctx.note(e.message, true); }
        };
        // expected stock, the count form and history: only when Label Layout reports prints (d.canTrack)
        const tracking = d => {
          const { stock, history } = d;
          const minus = n => `${n < 0 ? '−' : ''}${Math.abs(n)}`;
          const line = stock.expected < 0 ? `${minus(stock.expected)}: count them` : `${stock.expected} expected`;
          const parts = stock.base ? [stock.base.by ? `counted ${stock.base.count} on ${day(stock.base.at)}` : `since ${day(stock.base.at)}`, `+${stock.printed} printed`, `−${stock.used} used`] : [];
          const counted = h('input', { type: 'number', min: 0, max: 100000, step: 1, required: true, 'aria-label': 'Labels counted', value: stock.base ? Math.max(0, stock.expected) : '' });
          const list = h('ul', {}, history.map(x => h('li', {}, `${day(x.at)} · ${x.by === ctx.me.id ? 'you · ' : ''}`,
            x.kind === 'count' ? `counted ${x.count}` : `printed ${x.required + x.extra + x.fillers} (${x.required} needed, ${x.extra} extra, ${x.fillers} fillers)${x.plan ? ` for plan ${x.plan}` : ''}`)));
          return [h('p', { class: stock.expected < 0 ? 'warnText' : '' }, h('strong', {}, 'Labels in stock: '), line, parts.length ? ` · ${parts.join(', ')}` : ''),
            h('form', { onsubmit: async ev => {
              ev.preventDefault();
              try { await ctx.api(`/sku/${encodeURIComponent(id)}/count`, { method: 'PUT', body: { count: Number(counted.value) } }); ctx.note('Count saved'); card.replaceWith(await build()); }
              catch (e) { ctx.note(e.message, true); }
            } }, h('label', {}, 'Counted ', counted), ' ', h('button', { type: 'submit' }, 'Save')),
            history.length ? list : ''];
        };
        let card;
        const build = async () => {
          const d = await ctx.api(`/sku/${encodeURIComponent(id)}`), { artwork, ambiguous } = d;
          return card = h('div', { class: 'card' }, h('h3', {}, 'Label artwork'),
            !d.reachable ? h('p', { class: 'warnText' }, 'Label Layout is not reachable')
            : artwork ? h('p', {}, `${artwork.name} (layer ${artwork.layer})`, ambiguous ? ' · several artworks match; the first is used' : '', ' ', open('Open in Label Layout'),
                d.canPreview ? h('button', { type: 'button', onclick: view }, 'View label') : '')
            : h('p', { class: 'muted' }, 'No label artwork for this SKU ', open('Add label artwork')),
            d.canTrack ? tracking(d) : '');
        };
        return build();
      },
    },
    actions: {
      // dirty(): the plan has unsaved changes; labels are made from the saved plan
      plan: (ctx, { planId, dirty }) => ctx.h('button', { type: 'button', disabled: !ctx.status.ok, title: ctx.status.ok ? '' : ctx.status.message,
        onclick: async ev => {
          if (dirty && dirty()) return ctx.note('Save the plan first: labels use the saved plan', true);
          ev.target.disabled = true;
          try { await prepareDialog(ctx, planId); } catch (e) { ctx.note(e.message, true); }
          ev.target.disabled = false;
        } }, 'Prepare labels'),
    },
  });
})();
