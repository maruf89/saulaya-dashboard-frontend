'use strict';
// The search in the menu: pages, the sections on them, and (for editors) SKUs. Uses h() and $ from app.js, only once the page has started.

// [page, heading on that page, editors only]. A page's heading cannot be read without drawing the page, so they are listed here;
// search.test.js fails when one of them is no longer in the code.
const SECTIONS = [
  ['overview', 'Low on stock'], ['overview', 'Ingredients and supplies to restock', true], ['overview', 'Recipes needing attention', true], ['overview', 'Ingredient and supply stock', true],
  ['stock', 'Stock on hand'], ['stock', 'Adjust stock', true], ['stock', 'Recent adjustments', true],
  ['plans', 'Make a batch without a plan', true], ['plans', 'Add stock without a recipe', true], ['plans', 'Completed plans'], ['plans', 'Batches made', true],
  ['report', 'By product'], ['report', 'By channel'], ['report', 'By day'], ['report', 'Sales against spending', true],
  ['settings', 'Batch ref pattern'], ['settings', 'Recalculate batch materials'],
  ['web/menus', 'Main menu'], ['web/menus', 'Footer menu'], ['web/site', 'Home page words'], ['web/site', 'Colours'],
];
const plain = s => String(s).normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase(); // "creme" finds "Crème"
// entries whose label or small print holds every word typed: labels that start with it first, then words that do, then the rest
function searchRank(entries, query, limit = 12) {
  const q = plain(query).trim(), words = q.split(/\s+/);
  if (!q) return [];
  return entries.map((e, i) => {
    const label = plain(e.label), all = `${label} ${plain(e.sub || '')}`;
    return words.every(w => all.includes(w)) ? [label.startsWith(q) ? 0 : ` ${all}`.includes(` ${q}`) ? 1 : 2, i, e] : null;
  }).filter(Boolean).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, limit).map(x => x[2]);
}

// load(early) gives the entries, and may hand some to early() first; asked again each time the box is entered, so new SKUs show up. go(href) opens one
function searchBox({ load, go }) {
  let entries = [], shown = [], at = 0, loading = false;
  const id = 'found' + Math.random().toString(36).slice(2, 7); // one box in the menu, one in the phone's top bar
  const list = h('div', { class: 'found', id, role: 'listbox', 'aria-label': 'Search results', hidden: true, onpointerdown: e => e.preventDefault() }); // the box keeps the focus while one is tapped
  const said = h('span', { class: 'sr', role: 'status' }); // read out by a screen reader
  const input = h('input', { type: 'search', placeholder: 'Search…', 'aria-label': 'Search pages and SKUs', autocomplete: 'off', role: 'combobox', 'aria-controls': id, 'aria-expanded': 'false' });
  const close = () => { list.hidden = true; said.textContent = ''; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
  const pick = e => { input.value = ''; close(); input.blur(); go(e.href); };
  function draw() {
    shown = searchRank(entries, input.value);
    at = Math.min(at, Math.max(0, shown.length - 1));
    const none = loading ? 'Searching…' : 'Nothing found';
    list.replaceChildren(...(shown.length ? shown.map((e, i) => h('button', { type: 'button', role: 'option', id: `${id}-${i}`, tabindex: -1, class: i === at ? 'on' : '', 'aria-selected': String(i === at), onclick: () => pick(e) },
      h('span', {}, e.label), e.sub ? h('small', {}, e.sub) : '')) : [h('p', {}, none)]));
    list.hidden = !input.value.trim();
    said.textContent = list.hidden ? '' : shown.length ? `${shown.length} results` : none;
    input.setAttribute('aria-expanded', String(!list.hidden));
    if (!list.hidden && shown.length) input.setAttribute('aria-activedescendant', `${id}-${at}`); else input.removeAttribute('aria-activedescendant');
  }
  const redraw = () => { if (document.activeElement === input) draw(); };
  input.addEventListener('focus', () => {
    loading = true; draw();
    load(early => { if (!entries.length) { entries = early; redraw(); } }).then(found => { entries = found; }).finally(() => { loading = false; redraw(); });
  });
  input.addEventListener('input', () => { at = 0; draw(); });
  input.addEventListener('blur', close);
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % (shown.length || 1); draw(); list.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); }
    else if (e.key === 'Enter' && shown[at]) { e.preventDefault(); pick(shown[at]); }
    else if (e.key === 'Escape') { input.value = ''; close(); }
  });
  return h('div', { class: 'search' }, input, list, said);
}

if (typeof module !== 'undefined') module.exports = { SECTIONS, searchRank };
