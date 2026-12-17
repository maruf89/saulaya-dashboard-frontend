'use strict';
// Library: what we know about each ingredient, one long text per angle, with numbered sources ([1] in a text = its
// source number 1). Texts are edited here; sources are added in the database (db/content/ingredient_notes.sql).
const ANGLES = [
  ['chemistry', 'What it is made of', 'The main compounds, and why the plant makes them'],
  ['heat', 'Heat, light, air and pressure', 'What breaks down, what forms, what gets released'],
  ['absorption', 'Absorption', 'What helps or blocks it getting into the body'],
  ['in_honey', 'Life inside honey', 'How it behaves in a low-water, acidic jar over months'],
  ['senses', 'Taste, smell and colour', 'Which compounds you taste and see'],
  ['quality', 'Quality and fakes', 'Common adulteration and how to check'],
  ['origin', 'Origin', 'Where and how it grows, harvest and processing'],
  ['folklore', 'Folklore', 'Legends, symbols, names and rituals: stories, not evidence'],
  ['traditions', 'Traditional uses', 'How cultures and eras used it, in kitchens and old medicine'],
  ['myths', 'Myths', 'Popular claims checked against the evidence'],
  ['first_principles', 'First principles', 'Why it behaves as it does, and what nobody knows yet'],
  ['dose', 'Dose reality', 'How much is in a spoon, against what studies use'],
  ['freshness', 'Freshness', 'How it ages and how to tell'],
];

// A text as paragraphs (split on blank lines), each a list of plain strings and source numbers ({ n }).
function libraryText(body) {
  return String(body || '').split(/\n\s*\n/).map(p => p.trim()).filter(Boolean)
    .map(p => p.split(/(\[\d+\])/).filter(Boolean).map(s => /^\[\d+\]$/.test(s) ? { n: Number(s.slice(1, -1)) } : s));
}

// Source numbers in a text that have no source with that position.
const unsourced = (body, positions) => [...new Set(libraryText(body).flat().filter(x => typeof x === 'object').map(x => x.n))].filter(x => !positions.includes(x));
const safeUrl = u => /^https?:\/\//.test(u || ''); // a source link is only ever a web address

async function libraryPage(id) {
  if (id) return libraryIngredient(id);
  const [ings, notes, profiles] = await Promise.all([api('/items/ingredients?limit=-1&sort=name&fields=id,name&filter[kind][_eq]=ingredient'),
    api('/items/ingredient_notes?limit=-1&fields=ingredient_id,reviewed'), api('/items/ingredient_profiles?limit=-1&fields=ingredient_id,latin_name')]);
  const latin = Object.fromEntries(profiles.map(p => [p.ingredient_id, p.latin_name]));
  const rows = ings.filter(i => i.id in latin || notes.some(n => n.ingredient_id === i.id)).map(i => {
    const mine = notes.filter(n => n.ingredient_id === i.id);
    return { id: i.id, ingredient: i.name, latin_name: latin[i.id] || '', angles: `${mine.length} of ${ANGLES.length}`, reviewed: mine.filter(n => n.reviewed).length };
  });
  return [h('h2', {}, 'Library'),
    h('p', { class: 'muted' }, 'What we know about each ingredient, from several angles, with sources. Background for writing: only the post-safe wording is meant for posts.'),
    table(rows, r => `#/library/${r.id}`, { hide: ['id'] })];
}

async function libraryIngredient(id) {
  const enc = encodeURIComponent(id);
  const [ing, profiles, notes] = await Promise.all([api(`/items/ingredients/${enc}?fields=id,name`),
    api(`/items/ingredient_profiles?filter[ingredient_id][_eq]=${enc}`), api(`/items/ingredient_notes?limit=-1&filter[ingredient_id][_eq]=${enc}`)]);
  const links = notes.length ? await api(`/items/ingredient_note_sources?limit=-1&sort=position&filter[note_id][_in]=${notes.map(n => n.id).join(',')}`) : [];
  const ids = [...new Set(links.map(l => l.source_id))];
  const sources = Object.fromEntries((ids.length ? await api(`/items/sources?limit=-1&filter[id][_in]=${ids.join(',')}`) : []).map(s => [s.id, s]));
  const p = profiles[0] || {};
  const byAngle = Object.fromEntries(notes.map(n => [n.angle, n]));
  const sub = [p.latin_name, p.plant_part].filter(Boolean).join(' · ');
  return [h('p', {}, h('a', { href: '#/library' }, '← Library')), h('h2', { style: 'margin-bottom:0' }, ing.name), sub ? h('p', { class: 'muted' }, h('i', {}, sub)) : '',
    p.ingredient_id ? section('Summary for writing', [
      ['Traditional use', p.traditional_use], ['Research', p.research_summary], ['Post-safe wording (the only text for posts)', p.post_safe_wording],
      [`Website highlight (${(p.highlight || '').length}/320 characters; shown on the product page once the profile is reviewed${p.reviewed ? ', and it is' : ', and it is not yet'})`, p.highlight], ['Cautions', p.cautions]]
      .filter(([, v]) => v).map(([k, v]) => h('div', {}, h('h4', {}, k), h('p', {}, v))), { open: false }) : '',
    ANGLES.map(([angle, title, hint]) => {
      const n = byAngle[angle], mine = links.filter(l => n && l.note_id === n.id);
      const badge = h('small', { class: 'muted' }, n?.reviewed ? ' · reviewed' : '');
      // an angle nobody has written yet starts closed: there is nothing to read, only the button to add a text
      return section(title, angleView(ing.id, angle, n, mine, sources, hint, badge), { head: h('h3', {}, title, badge), open: !!n });
    })];
}

function angleView(ingredientId, angle, n, links, sources, hint, badge) {
  const box = h('div', {});
  const url = Object.fromEntries(links.map(l => [l.position, sources[l.source_id]?.url]));
  const sourceList = () => links.length ? h('ol', { class: 'muted' }, links.map(l => {
    const s = sources[l.source_id];
    return h('li', { value: l.position }, s && safeUrl(s.url) ? h('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.citation) : s?.citation || 'source missing');
  })) : '';
  const show = () => box.replaceChildren(...[ // replaceChildren does not flatten: the paragraphs are spread in
    n?.body ? libraryText(n.body).map(parts => h('p', { style: 'white-space:pre-line' }, parts.map(x => typeof x === 'string' ? x
      : safeUrl(url[x.n]) ? h('a', { href: url[x.n], target: '_blank', rel: 'noopener' }, `[${x.n}]`)
      : h('span', { style: 'color:var(--danger)', title: 'No source has this number' }, `[${x.n}]`)))) : h('p', { class: 'muted' }, `Not written yet. ${hint}.`),
    sourceList(),
    isEditor() ? h('div', { class: 'actions' }, h('button', { type: 'button', onclick: edit }, n ? 'Edit' : 'Write')) : ''].flat());
  const edit = () => {
    const text = h('textarea', { rows: 14 }, n?.body || ''), reviewed = h('input', { type: 'checkbox', checked: !!n?.reviewed });
    const save = async ev => {
      ev.preventDefault();
      try {
        const body = { body: text.value, reviewed: reviewed.checked };
        n = n ? { ...n, ...(await api(`/items/ingredient_notes/${n.id}`, { method: 'PATCH', body })) }
          : await api('/items/ingredient_notes', { method: 'POST', body: { ...body, ingredient_id: ingredientId, angle } });
        badge.textContent = n.reviewed ? ' · reviewed' : '';
        const lost = unsourced(text.value, links.map(l => l.position));
        note(lost.length ? `Saved. No source for ${lost.map(x => `[${x}]`).join(' ')}: add it in the database, or remove the number.` : 'Saved', lost.length > 0); show();
      } catch (e) { note(e.message, true); }
    };
    box.replaceChildren(h('form', { onsubmit: save }, text,
      h('p', { class: 'muted' }, 'Keep [1], [2]… where a source backs a sentence: the numbers match the source list below. A reviewed text is never overwritten when the content file is loaded again.'),
      sourceList(),
      h('label', {}, reviewed, ' Reviewed by a person'),
      h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'submit' }, 'Save'), h('button', { type: 'button', onclick: show }, 'Cancel'))));
  };
  show();
  return box;
}
if (typeof module !== 'undefined') module.exports = { libraryText, unsourced, safeUrl, ANGLES };
