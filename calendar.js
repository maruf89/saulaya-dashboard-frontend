'use strict';
// Website → Calendar: blog posts and Instagram/Facebook posts in one month view, and the page that edits a social post.
// Uses the composer and connectCard of media.js.
const CAL_KIND = { blog: 'Blog', instagram: 'Instagram', facebook: 'Facebook' };
const CAL_STATUS = { draft: 'Draft', scheduled: 'Scheduled', sending: 'Sending…', sent: 'Posted', failed: 'Failed' };
const dayKey = d => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
const hashArgs = () => new URLSearchParams(location.hash.split('?')[1] || '');
const calHref = item => (item.kind === 'blog' ? `#/web/post/${item.id}` : `#/web/social/${item.id}`);

// A blog post's text as a plain caption: headings in bold look-alike letters, lists with bullets, no pictures or blocks.
function bodyToText(doc) {
  const inline = n => (n.type === 'text' ? n.text : n.type === 'hardBreak' ? '\n' : (n.content || []).map(inline).join(''));
  const block = n => {
    const kids = () => (n.content || []);
    switch (n.type) {
      case 'heading': return styled(kids().map(inline).join(''), 'bold');
      case 'paragraph': return kids().map(inline).join('');
      case 'bulletList': return kids().map(li => '• ' + (li.content || []).map(x => block(x)).join(' ')).join('\n');
      case 'orderedList': return kids().map((li, j) => `${j + 1}. ` + (li.content || []).map(x => block(x)).join(' ')).join('\n');
      case 'blockquote': return kids().map(x => '“' + block(x) + '”').join('\n');
      default: return '';
    }
  };
  return (doc?.content || []).map(n => block(n)).filter(Boolean).join('\n\n');
}
const bodyImages = doc => { const out = []; (function walk(n) { if (n?.type === 'image' && n.attrs?.file) out.push(n.attrs.file); (n?.content || []).forEach(walk); })(doc); return out; };

// what to start a social post from: the title, summary and pictures of a saved blog post
async function postDraft(entryId) {
  const e = await api('/saulaya/site/entries/' + encodeURIComponent(entryId)), en = e.t.en || {};
  const text = [en.title && styled(en.title, 'bold'), en.excerpt || bodyToText(en.body).slice(0, 900)].filter(Boolean).join('\n\n');
  const ids = [...new Set([e.cover, ...bodyImages(en.body)].filter(Boolean))].slice(0, 20);
  return { caption: [...text].slice(0, 2200).join(''), files: ids.map(file => ({ file, type: 'image/jpeg' })), title: en.title || '(untitled)' };
}

async function calendarPage() {
  const arg = hashArgs().get('m'), first = /^\d{4}-\d{2}$/.test(arg || '') ? new Date(arg + '-01T12:00:00') : new Date();
  if (Number.isNaN(first.getTime())) first.setTime(Date.now());
  first.setDate(1); first.setHours(0, 0, 0, 0);
  const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7)); // the grid starts on a Monday
  const end = new Date(start); end.setDate(start.getDate() + 42);
  const [cal, status] = await Promise.all([api(`/saulaya/social/calendar?from=${start.toISOString()}&to=${end.toISOString()}`), api('/saulaya/social/status')]);
  const byDay = new Map();
  for (const it of cal.items) { const k = dayKey(new Date(it.at)); byDay.set(k, [...(byDay.get(k) || []), it]); }
  let picked = new Date(); if (picked < first || picked >= end) picked = new Date(first);
  const side = h('div', { class: 'card calside' }), grid = h('div', { class: 'calgrid' });
  const time = it => new Date(it.at).toLocaleTimeString(undefined, { timeStyle: 'short' });
  const drawSide = () => {
    const items = byDay.get(dayKey(picked)) || [], at = new Date(picked); at.setHours(9, 0, 0, 0);
    if (at < new Date()) at.setTime(Date.now() + 3600e3); // a past day: the next hour, so Schedule works
    side.replaceChildren(h('h3', { style: 'margin-top:0' }, picked.toLocaleDateString(undefined, { dateStyle: 'full' })),
      items.length ? h('div', { class: 'calitems' }, items.map(it => h('a', { class: 'calitem', href: calHref(it) },
        it.file ? thumbImg(it.file, 'minithumb', 120) : h('div', { class: 'minithumb' }),
        h('div', {}, h('b', {}, it.title), h('div', { class: 'muted' }, h('span', { class: 'dot ' + it.kind }), ` ${CAL_KIND[it.kind]} · ${time(it)} · ${CAL_STATUS[it.status] || it.status}`))))) : h('p', { class: 'muted' }, 'Nothing planned.'),
      h('div', { class: 'actions' }, wbtn('+ Blog post', () => { location.hash = `#/web/post/new?at=${at.toISOString()}`; }), wbtn('+ Social post', () => { location.hash = `#/web/social/new?at=${at.toISOString()}`; })));
  };
  const drawGrid = () => {
    const today = dayKey(new Date());
    grid.replaceChildren(...['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => h('div', { class: 'calhead' }, d)),
      ...Array.from({ length: 42 }, (_, i) => {
        const d = new Date(start); d.setDate(start.getDate() + i);
        const items = byDay.get(dayKey(d)) || [];
        return h('button', { type: 'button', class: 'calday' + (d.getMonth() !== first.getMonth() ? ' other' : '') + (dayKey(d) === today ? ' today' : '') + (dayKey(d) === dayKey(picked) ? ' picked' : ''),
          'aria-label': `${d.toLocaleDateString(undefined, { dateStyle: 'full' })}, ${items.length} planned`, onclick: () => { picked = d; drawGrid(); drawSide(); } },
        h('span', { class: 'num' }, d.getDate()), h('span', { class: 'dots' }, items.slice(0, 6).map(it => h('span', { class: 'dot ' + it.kind, title: it.title }))), items.length > 6 ? h('small', {}, `+${items.length - 6}`) : '');
      }));
  };
  const go = n => { const d = new Date(first); d.setMonth(d.getMonth() + n); location.hash = `#/web/calendar?m=${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  drawGrid(); drawSide();
  return [h('div', { class: 'bar' }, h('h2', {}, 'Calendar'), h('span', { class: 'sp' }),
    wbtn('+ Blog post', () => { location.hash = '#/web/post/new'; }), wbtn('+ Social post', () => { location.hash = '#/web/social/new'; }, { class: 'primary' })),
  h('div', { class: 'bar' }, wbtn('‹', () => go(-1), { 'aria-label': 'Previous month' }), h('h3', { style: 'margin:0 12px' }, first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })), wbtn('›', () => go(1), { 'aria-label': 'Next month' }),
    h('span', { class: 'sp' }), ...Object.entries(CAL_KIND).map(([k, name]) => h('span', { class: 'muted legend' }, h('span', { class: 'dot ' + k }), ' ' + name))),
  h('div', { class: 'calwrap' }, grid, side),
  cal.undated.length ? section('Blog drafts without a date', h('div', { class: 'calitems' }, cal.undated.map(it => h('a', { class: 'calitem', href: calHref(it) },
    it.file ? thumbImg(it.file, 'minithumb', 120) : h('div', { class: 'minithumb' }), h('b', {}, it.title)))), { open: false }) : '',
  h('details', { class: 'card' }, h('summary', {}, 'Facebook and Instagram connection', status.connected && status.ok !== false && status.public_ok ? '' : h('span', { class: 'warnText' }, ' · needs attention')),
    connectCard(status, () => route()))];
}

// A social post: a new one (optionally from a blog post) or an existing one.
async function socialEditorPage(id) {
  const args = hashArgs(), isNew = id === 'new';
  const status = await api('/saulaya/social/status');
  const crumb = tail => h('div', { class: 'bar head' }, h('h2', {}, h('a', { class: 'crumb', href: '#/web/calendar' }, 'Calendar'), ' › ', tail));
  const back = () => { location.hash = '#/web/calendar'; };
  if (isNew) {
    const from = args.get('entry') || args.get('copy'), draft = from ? await postDraft(from) : {};
    const linked = !!args.get('entry'); // copy: the same start, but no tie to the blog post
    return [crumb('New social post'),
      from ? h('p', { class: 'hint' }, linked ? ['Started from the blog post ', h('a', { href: `#/web/post/${from}` }, draft.title), '. Both stay linked: it shows under that post. Change the text freely for each network.']
        : ['A copy of ', h('a', { href: `#/web/post/${from}` }, draft.title), ': changing it here never changes the blog post, and it is not linked to it.']) : '',
      composer(status, null, back, { ...draft, entry_id: linked ? Number(from) : undefined, at: args.get('at') || undefined })];
  }
  const p = (await api('/saulaya/social/posts')).find(x => x.id === Number(id));
  if (!p) return [crumb('Not found'), h('p', { class: 'muted' }, 'This post no longer exists.')];
  const link = p.entry_id ? h('p', { class: 'hint' }, 'Linked to the blog post ', h('a', { href: `#/web/post/${p.entry_id}` }, 'open it ↗')) : '';
  if (['sent', 'sending'].includes(p.status)) {
    const out = h('p', { class: 'muted' });
    return [crumb(`${NETWORK[p.network]} post`), link, h('div', { class: 'card' }, h('p', {}, p.status === 'sent' ? `Posted ${when(new Date(p.sent_at))}.` : 'Sending…'),
      h('div', { class: 'minis' }, p.files.map(f => mediaThumb({ id: f.file, type: f.type }, 'minithumb'))), h('p', { style: 'white-space:pre-wrap' }, p.caption),
      h('div', { class: 'actions' }, p.permalink ? h('a', { href: p.permalink, target: '_blank', rel: 'noopener' }, 'View ↗') : '',
        p.status === 'sent' ? wbtn('Numbers', async () => { try { const r = await api(`/saulaya/social/posts/${p.id}/stats`); out.textContent = Object.entries(r.stats).map(([k, v]) => `${k} ${v}`).join(' · ') || 'No numbers yet'; } catch (e) { out.textContent = e.message; } }) : ''), out)];
  }
  return [crumb(`${NETWORK[p.network]} post`), link,
    p.status === 'failed' ? h('div', { class: 'card' }, h('p', { class: 'warnText' }, p.error),
      wbtn('Try again', async () => { try { await api(`/saulaya/social/posts/${p.id}/retry`, { method: 'POST', body: {} }); note('Sending…'); back(); } catch (e) { note(e.message, true); } })) : '',
    composer(status, p, cancelled => { if (!cancelled) return back(); history.back(); }),
    h('div', { class: 'actions' }, wbtn('Delete this post', async () => {
      if (!confirm('Delete this post?')) return;
      try { await api('/saulaya/social/posts/' + p.id, { method: 'DELETE' }); note('Deleted'); back(); } catch (e) { note(e.message, true); }
    }, { class: 'danger' }))];
}

// under a blog post: its social posts, and the ways to make more
async function postSocial(entryId) {
  const posts = await api('/saulaya/social/posts?entry=' + entryId);
  return h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Instagram and Facebook'),
    posts.length ? h('div', { class: 'calitems' }, posts.map(p => h('a', { class: 'calitem', href: `#/web/social/${p.id}` },
      p.files[0] ? mediaThumb({ id: p.files[0].file, type: p.files[0].type }, 'minithumb') : h('div', { class: 'minithumb' }),
      h('div', {}, h('b', {}, `${NETWORK[p.network]} · ${CAL_STATUS[p.status]}`), h('div', { class: 'muted' }, when(new Date(p.sent_at || p.publish_at)) + ' · ' + [...p.caption].slice(0, 60).join('')))))) : h('p', { class: 'muted' }, 'No social post yet.'),
    h('div', { class: 'actions' }, wbtn('+ Post this on Instagram / Facebook', () => { location.hash = `#/web/social/new?entry=${entryId}`; }, { class: 'primary' }),
      wbtn('Copy as a separate social post', () => { location.hash = `#/web/social/new?copy=${entryId}`; }, { title: 'Starts from this post, but is not linked to it' })),
    h('small', {}, 'Uses the saved title, summary, featured image and pictures of this post. Save the post first if you changed it.'));
}
