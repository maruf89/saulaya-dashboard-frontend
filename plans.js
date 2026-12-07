'use strict';
// Batch plans: the Plan batch dialog (opened from Stock) and the Plans page. The sums are in recipe.js.
// Loaded before app.js; it uses h(), api(), view(), table(), amt(), note() and `me` from there, only after the page has started.

// Unsaved work, kept until saved or discarded (logging out clears it)
const planDrafts = {
  get: id => { try { return JSON.parse(sessionStorage.getItem('planDraft:' + id)); } catch { return null; } },
  set: (id, d) => { try { sessionStorage.setItem('planDraft:' + id, JSON.stringify(d)); } catch { /* storage blocked: a refresh loses it */ } },
  del: id => { try { sessionStorage.removeItem('planDraft:' + id); } catch { /* nothing kept */ } },
};
const near = n => Math.round(n * 100) / 100;
const matQty = (n, unit) => unit === 'unit' ? String(near(n)) : amt(n, unit);

async function planRefs() {
  const get = (t, fields) => api(`/items/${t}?limit=-1${fields ? '&fields=' + fields : ''}`);
  const [recipes, products, skus, lines, ingredients, categories] = await Promise.all([get('recipes'), get('products', 'id,waste_pct,category_id'),
    get('skus', 'sku,product_id,size_value,size_unit'), get('product_recipe_lines'), get('ingredients', 'id,name,pack_unit'), get('categories', 'id,label_ingredient_id')]);
  return { recipes, products, skus, lines, ingredients, categories };
}

async function planDialog(stock) {
  const refs = await planRefs();
  const rows = stock.filter(s => s.status === 'live').sort((a, b) => a.on_hand - b.on_hand || skuLabel(a).localeCompare(skuLabel(b)));
  const picked = new Map(), count = h('span', { class: 'muted' }), go = h('button', { class: 'primary', type: 'submit' }, 'Generate');
  const tally = () => { count.textContent = `${picked.size} batch${picked.size === 1 ? '' : 'es'}`; go.disabled = !picked.size || picked.size > 100; };
  const row = s => {
    const blocked = planBlock(s.sku, refs), pick = h('div', { class: 'pick' });
    const plus = () => {
      picked.delete(s.sku); tally();
      pick.replaceChildren(blocked.length ? '' : h('button', { type: 'button', 'aria-label': `Plan ${skuLabel(s)}`, onclick: number }, '+'));
    };
    const number = () => {
      const usual = Number(refs.recipes.find(r => r.sku === s.sku).units_per_batch);
      const input = h('input', { type: 'number', min: 1, max: 10000, step: 'any', required: true, value: Math.max(1, near(usual)), 'aria-label': `Units of ${skuLabel(s)} to make` });
      picked.set(s.sku, { s, input }); tally();
      pick.replaceChildren(input, h('button', { type: 'button', 'aria-label': `Remove ${skuLabel(s)}`, onclick: plus }, '×'));
      input.focus(); input.select();
    };
    plus();
    return h('div', { class: 'planrow' }, pick, h('div', {}, h('div', {}, skuLabel(s), s.on_hand <= s.low_stock_at ? h('span', { class: 'tag low' }, 'low') : ''),
      h('small', {}, `on hand ${s.on_hand} · low at ${s.low_stock_at}`), blocked.length ? h('small', { class: 'warnText' }, 'No amounts, needs: ' + blocked.join('; ')) : ''));
  };
  const close = () => { box.close(); box.remove(); removeEventListener('hashchange', close); };
  const box = h('dialog', { class: 'plandialog', 'aria-label': 'Plan batch', oncancel: ev => { ev.preventDefault(); close(); } },
    h('form', { onsubmit: ev => {
      ev.preventDefault();
      if (!picked.size) return;
      if (planDrafts.get('new') && !confirm('Replace the unsaved plan you already started?')) return;
      const items = rows.filter(s => picked.has(s.sku)).map(s => planItem(s.sku, skuLabel(s), Number(picked.get(s.sku).input.value), refs, newId()));
      planDrafts.set('new', { name: 'Plan ' + parisToday(), data: { notes: '', maker_notes: '', items } });
      close();
      if (location.hash === '#/plans/new') route(); else location.hash = '#/plans/new';
    } },
    h('div', { class: 'bar' }, h('h3', {}, 'Plan batch'), h('span', { class: 'sp' }), h('button', { type: 'button', 'aria-label': 'Close', onclick: close }, '×')),
    h('div', { class: 'planrows' }, rows.length ? rows.map(row) : h('p', { class: 'muted' }, 'No live SKUs.')),
    h('div', { class: 'actions' }, count, h('span', { class: 'sp' }), go)));
  tally();
  addEventListener('hashchange', close);
  document.body.append(box); box.showModal();
}

async function plansPage(id) {
  if (id) return planPage(id);
  const rows = (await api('/saulaya/plans')).sort((a, b) => !!a.completed_at - !!b.completed_at) // open plans first
    .map(p => ({ id: p.id, name: p.name, created_by: p.created_by, created: p.created_at, batches_made: `${p.made} of ${p.batches}`, status: p.completed_at ? '✓ completed' : 'open' }));
  const list = table(rows, r => `#/plans/${r.id}`, { hide: ['id'] });
  list.querySelectorAll('tbody tr').forEach(tr => tr.classList.toggle('completed', tr._row.status !== 'open'));
  return [h('h2', {}, 'Plans'),
    isEditor() ? h('p', { class: 'muted' }, 'Start a plan with Plan batch on the ', h('a', { href: '#/stock' }, 'Stock page'), '.',
      planDrafts.get('new') ? [' ', h('a', { href: '#/plans/new' }, 'Continue the unsaved plan →')] : '') : '',
    list];
}

async function planPage(id) {
  const isNew = id === 'new', editor = isEditor();
  let draft = planDrafts.get(id), dropped = false;
  if (isNew && !(draft && editor)) return [h('p', { class: 'muted' }, 'No unsaved plan. Start one with Plan batch on the Stock page.')];
  const saved = isNew ? null : await api(`/saulaya/plans/${encodeURIComponent(id)}`);
  const completed = !!saved?.completed_at, edit = editor && !completed; // a completed plan is locked until reopened
  // shortcut: edits made on an older version cannot be merged, they are dropped. Merge them if two people often edit one plan.
  if (saved && draft && (draft.version !== saved.version || !edit)) { planDrafts.del(id); draft = null; dropped = true; }
  const doc = draft || { name: saved.name, data: saved.data, version: saved.version };
  // maker's notes save on their own, so the stored ones are always the newest
  if (saved && draft) for (const part of [doc.data, ...doc.data.items])
    part.maker_notes = (part === doc.data ? saved.data : saved.data.items.find(i => i.id === part.id))?.maker_notes || '';
  let stock = saved?.stock, links = saved?.links;
  if (isNew) { // not saved yet, so there is no plan to ask: read the stock view
    const ing = await view('ingredient_stock');
    stock = Object.fromEntries(ing.map(i => [i.id, Number(i.on_hand_base)]));
    links = Object.fromEntries(ing.map(i => [i.id, { supplier: i.supplier, link: i.link }]));
  }
  let dirty = isNew || !!draft;
  const makeButtons = [], saveBtn = h('button', { class: 'primary', type: 'button' }, 'Save');
  const discard = h('button', { type: 'button', onclick: () => {
    if (!confirm(isNew ? 'Discard this unsaved plan?' : 'Discard your unsaved changes?')) return;
    planDrafts.del(id); if (isNew) location.hash = '#/stock'; else route();
  } }, 'Discard');
  const showDirty = () => {
    saveBtn.disabled = !dirty; discard.hidden = !dirty;
  };
  const changed = () => { dirty = true; planDrafts.set(id, doc); showDirty(); };

  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    try {
      const body = { name: doc.name, data: doc.data, version: doc.version };
      const r = await Offline.group(`Save plan: ${String(doc.name || '').slice(0, 40)}`, () => api(isNew ? '/saulaya/plans' : `/saulaya/plans/${id}`, { method: isNew ? 'POST' : 'PUT', body }));
      planDrafts.del(id);
      if (isNew) location.hash = `#/plans/${r.id}`; else await route();
      note('Plan saved');
    } catch (e) { saveBtn.disabled = false; note('Not saved: ' + e.message, true); }
  });
  const remove = async () => {
    if (!confirm(`Delete the plan "${saved.name}"? Stock already recorded from it stays.`)) return;
    try { await Offline.group(`Delete plan: ${String(saved.name).slice(0, 40)}`, () => api(`/saulaya/plans/${id}`, { method: 'DELETE' })); planDrafts.del(id); location.hash = '#/plans'; note('Plan deleted'); }
    catch (e) { note(e.message, true); }
  };

  const setCompleted = async done => {
    if (done && dirty) return note('Save the plan first', true);
    if (done && !confirm('Mark this plan as completed? It is locked until reopened.')) return;
    try {
      await api(`/saulaya/plans/${id}/complete`, { method: 'POST', body: { version: saved.version, done } });
      await route(); note(done ? 'Plan completed' : 'Plan reopened');
    } catch (e) { note(e.message, true); }
  };
  // asked in the page: browsers can silently suppress their own prompt boxes, and then the button seems dead
  const askMade = (it, need) => {
    const ref = h('input', { type: 'text', maxlength: 50, value: saved.refs[it.id] || '' }), go = h('button', { class: 'primary', type: 'submit' }, 'Mark as made');
    const close = () => { box.close(); box.remove(); removeEventListener('hashchange', close); };
    const box = h('dialog', { class: 'plandialog', 'aria-label': 'Mark as made', oncancel: ev => { ev.preventDefault(); close(); } },
      h('form', { onsubmit: async ev => {
        ev.preventDefault(); go.disabled = true;
        try {
          const r = await api(`/saulaya/plans/${id}/make`, { method: 'POST', body: { item: it.id, version: saved.version, ref: ref.value.trim() } });
          close(); await route(); note(`${it.name} marked as made: batch #${r.id}`);
        } catch (e) { go.disabled = false; note(e.message, true); }
      } },
      h('h3', {}, `Mark ${it.name} × ${near(it.units)} as made?`),
      h('p', {}, `Adds ${Math.floor(it.units)} to stock and takes out the materials. It cannot be undone here.`),
      need.length ? h('p', { class: 'warnText' }, 'Short of: ' + need.join(', ')) : '',
      fieldRow({ l: 'Batch ref (optional)', hint: 'from the pattern in Settings; change or clear it as you like' }, ref),
      h('div', { class: 'actions' }, h('button', { type: 'button', onclick: close }, 'Cancel'), h('span', { class: 'sp' }), go)));
    addEventListener('hashchange', close);
    document.body.append(box); box.showModal();
  };
  // what was recorded for a made batch, correctable by editors
  const batchInfo = it => {
    const b = saved.batches[it.made.stock_batch_id];
    if (!b) return h('p', { class: 'muted' }, 'Its batch record has since been deleted.');
    const line = h('p', {}, `Batch #${b.id} · ${b.quantity} units · ${when(new Date(b.made_at))}${b.batch_ref ? ' · ref ' + b.batch_ref : ''}${b.notes ? ' · ' + b.notes : ''}`);
    if (!editor) return line;
    const ref = h('input', { type: 'text', maxlength: 50, value: b.batch_ref || '' }), at = h('input', { type: 'datetime-local', required: true, value: toLocal(b.made_at) });
    const qty = h('input', { type: 'number', min: 1, step: 1, required: true, value: b.quantity }), memo = h('textarea', { rows: 2, value: b.notes || '' });
    const form = h('form', { hidden: true, onsubmit: async ev => {
      ev.preventDefault();
      const body = { batch_ref: ref.value.trim() || null, quantity: Number(qty.value), notes: memo.value.trim() || null };
      if (at.value !== toLocal(b.made_at)) body.made_at = new Date(at.value).toISOString(); // untouched: keep the exact time
      try { await api(`/items/stock_batches/${b.id}`, { method: 'PATCH', body }); await route(); note('Batch info saved'); }
      catch (e) { note(e.message, true); }
    } },
    h('div', { class: 'grid two' }, fieldRow({ l: 'Batch ref' }, ref), fieldRow({ l: 'Made on' }, at),
      fieldRow({ l: 'Units into stock', hint: 'does not change the materials taken out' }, qty)),
    fieldRow({ k: 'notes', l: 'Batch notes' }, memo),
    h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'submit' }, 'Save batch info')));
    return h('div', {}, line, h('button', { type: 'button', onclick: () => { form.hidden = !form.hidden; } }, 'Edit batch info'), form);
  };

  const text = v => h('p', { class: 'pre' }, v || h('span', { class: 'muted' }, 'None'));
  const notesBox = (value, attrs) => h('textarea', { rows: 3, maxlength: 5000, value: value || '', ...attrs });
  // part is the plan itself or one batch
  const notes = (part, item) => h('div', { class: 'grid two' },
    fieldRow({ k: 'notes', l: 'Plan notes', filled: part.notes }, edit ? notesBox(part.notes, { oninput: e => { part.notes = e.target.value; changed(); } }) : text(part.notes)),
    fieldRow({ k: 'notes', l: 'Maker’s notes', hint: isNew ? 'save the plan first' : 'saved when you leave the box' },
      notesBox(part.maker_notes, { disabled: isNew, onchange: async e => {
        try {
          await api(`/saulaya/plans/${id}/notes`, { method: 'POST', body: { item, text: e.target.value } });
          part.maker_notes = e.target.value; if (planDrafts.get(id)) planDrafts.set(id, doc); note('Note saved');
        } catch (err) { note('Note not saved: ' + err.message, true); }
      } })));

  const totals = h('div');
  function drawTotals() {
    const t = planTotals(doc.data.items);
    const line = r => {
      const have = stock[r.ingredient_id] || 0, short = r.todo - have > 0.00005, l = links?.[r.ingredient_id], buy = webUrl(l?.link);
      return h('tr', {}, h('td', {}, r.name), h('td', { class: 'num' }, matQty(r.total, r.unit)), h('td', { class: 'num' }, matQty(r.todo, r.unit)),
        h('td', { class: 'num' }, matQty(have, r.unit)), h('td', { class: 'num neg' }, short ? matQty(r.todo - have, r.unit) : ''),
        links ? h('td', {}, l?.supplier ? l.supplier + ' · ' : '', buy ? h('a', { href: buy, target: '_blank', rel: 'noopener noreferrer' }, 'Buy ↗')
          : h('a', { href: `#/ingredients/${r.ingredient_id}` }, 'add link')) : '');
    };
    totals.replaceChildren(h('div', { class: 'tw' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Material', 'Whole plan', 'Still to make', 'In stock', 'Short', ...(links ? ['Buy'] : [])].map((c, i) => h('th', { class: i > 0 && i < 5 ? 'num' : '' }, c)))),
      h('tbody', {}, t.rows.map(line), h('tr', {}, h('td', {}, 'Labour'), h('td', { class: 'num' }, near(t.labour.total) + ' min'), h('td', { class: 'num' }, near(t.labour.todo) + ' min'),
        h('td'), h('td'), links ? h('td') : '')))));
  }

  function batchCard(it) {
    const editable = edit && !it.made, refresh = [];
    // a number the editor may change; anything invalid puts the old value back
    const num = (get, set, attrs) => {
      if (!editable) return h('span', {}, String(near(get())));
      const el = h('input', { type: 'number', step: 'any', min: 0, class: 'short', value: near(get()), ...attrs, onchange: () => {
        if (set(el.value)) { changed(); refresh.forEach(f => f()); drawTotals(); }
        else { el.value = near(get()); note(`${it.name}: that number is not allowed`, true); }
      } });
      refresh.push(() => { el.value = near(get()); });
      return el;
    };
    const plain = (o, k) => v => { const n = v.trim() === '' ? NaN : Number(v); if (!(n >= 0 && n <= 1e7)) return false; o[k] = n; return true; };
    const drops = it.lines.some(l => l.drops != null);
    const lock = h('input', { type: 'checkbox', checked: true }); // on unless unticked, so a stray edit cannot skew the recipe
    // an amount or drops cell; with Lock ratios ticked, an ingredient moves all the others
    const material = (l, k) => num(() => l[k], v => lock.checked && l.kind === 'ingredient' ? planRatio(it, l, k, v) : plain(l, k)(v), { 'aria-label': `${l.name} ${k}` });
    const testers = h('p', { class: 'hint' });
    const showTesters = () => {
      testers.hidden = Number.isInteger(it.units);
      testers.textContent = `Stock gets ${Math.floor(it.units)} units. The extra ${near(it.units - Math.floor(it.units))} uses ingredients only (testers).`;
    };
    showTesters(); refresh.push(showTesters);
    const make = h('button', { class: 'primary', type: 'button', onclick: () => {
      if (dirty) return note('Save the plan first, then mark it as made', true);
      const need = planTotals([it]).rows.filter(r => r.todo - (stock[r.ingredient_id] || 0) > 0.00005).map(r => r.name);
      askMade(it, need);
    } }, 'Mark as made');
    if (!it.made) makeButtons.push(make);
    const only = doc.data.items.length === 1;
    return h('div', { class: 'card batch' },
      h('div', { class: 'bar' }, h('h3', {}, it.name, it.made ? h('span', { class: 'tag' }, '🔒 made') : ''), h('span', { class: 'sp' }),
        it.made || completed ? '' : make,
        editable ? h('button', { type: 'button', class: 'danger', disabled: only, title: only ? 'A plan needs at least one batch: delete the plan instead' : '',
          onclick: () => { doc.data.items = doc.data.items.filter(i => i !== it); changed(); route(); } }, 'Remove') : ''),
      it.made ? [h('p', { class: 'muted' }, `Made ${when(new Date(it.made.at))}${saved?.users[it.made.user_id] ? ' by ' + saved.users[it.made.user_id] : ''}`), batchInfo(it)] : '',
      h('div', { class: 'batchnums' },
        h('label', {}, 'Units ', num(() => it.units, v => planScale(it, 'units', v), { min: 1, max: 10000 })),
        h('label', {}, 'Waste % ', num(() => it.waste_pct, v => planScale(it, 'waste_pct', v), { max: 99.9 })),
        h('label', {}, 'Labour min ', num(() => it.labour_minutes, plain(it, 'labour_minutes')))),
      testers,
      editable ? h('div', { class: 'lockratios' }, h('label', { class: 'lockratios' }, lock, ' Lock ratios'),
        h('button', { type: 'button', onclick: async () => {
          if (!confirm(`Reset the ingredients of ${it.name} to the recipe, for ${near(it.units)} units?`)) return;
          try {
            if (!planReset(it, await planRefs())) return note(`${it.name}: the recipe is incomplete, nothing was reset`, true);
            changed(); await route(); note('Ingredients reset to the recipe');
          } catch (e) { note(e.message, true); }
        } }, 'Reset ratios'),
        h('small', {}, 'Locked: changing one ingredient changes the others and the units. Untick to change one alone.')) : '',
      h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Material'), h('th', { class: 'num' }, 'Amount'), drops ? h('th', { class: 'num' }, 'Drops') : '')),
        h('tbody', {}, it.lines.map(l => h('tr', {}, h('td', {}, l.name, l.kind === 'ingredient' ? '' : h('small', {}, ' ' + l.kind)),
          h('td', { class: 'num' }, material(l, 'amount'), l.unit === 'unit' ? '' : ' ' + l.unit),
          drops ? h('td', { class: 'num' }, l.drops == null ? '' : material(l, 'drops')) : ''))))),
      it.recipe_notes ? fieldRow({ k: 'notes', l: 'Recipe notes', filled: true }, text(it.recipe_notes)) : '',
      notes(it, it.id));
  }

  function completeRow() {
    if (!edit || isNew) return completed ? h('p', { class: 'muted' }, `Completed ${when(new Date(saved.completed_at))}.`) : '';
    const left = doc.data.items.filter(i => !i.made).length;
    return h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'button', disabled: !!left, onclick: () => setCompleted(true) }, 'Complete plan'),
      left ? h('small', {}, `${left} batch${left === 1 ? '' : 'es'} still to mark as made.`) : '');
  }

  const cards = doc.data.items.map(batchCard);
  drawTotals(); showDirty();
  return [h('div', { class: 'bar head' }, h('h2', {}, h('a', { class: 'crumb', href: '#/plans' }, 'Plans'), ' › ', isNew ? 'New' : saved.name), h('span', { class: 'sp' }), isNew ? '' : await pluginSlot('plan.action', { planId: id, dirty: () => !!planDrafts.get(id) }),
    completed ? h('span', { class: 'tag' }, '✓ completed') : '',
    edit ? [saveBtn, discard] : '',
    editor && completed ? h('button', { type: 'button', onclick: () => setCompleted(false) }, 'Reopen') : '',
    editor && !isNew ? h('button', { type: 'button', class: 'danger', onclick: remove }, 'Delete') : ''),
    dropped ? h('p', { class: 'note err' }, 'This plan was changed after your unsaved edits, so they were discarded.') : '',
    h('div', { class: 'card' },
      edit ? fieldRow({ l: 'Name' }, h('input', { type: 'text', maxlength: 100, value: doc.name, oninput: e => { doc.name = e.target.value; changed(); } })) : '',
      saved ? h('p', { class: 'hint' }, `Created ${when(new Date(saved.created_at))} by ${saved.users[saved.created_by] || '?'} · last saved ${when(new Date(saved.updated_at))} by ${saved.users[saved.updated_by] || '?'}`)
        : h('p', { class: 'hint' }, 'Not saved yet: others cannot see it.'),
      notes(doc.data, null)),
    h('h3', {}, 'Total materials'), totals,
    h('h3', {}, 'Batches'), cards, completeRow()];
}
