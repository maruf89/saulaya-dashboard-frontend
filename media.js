'use strict';
// Website → Media and Social. The library holds every picture and video once; pages, posts, product galleries and
// social posts all choose from it. Loaded after website.js; uses h(), api(), note(), section() and thumbImg() from it and app.js.

const isVideo = f => String(f.type || '').startsWith('video/');
const MAX_VIDEO = 200e6; // keep in step with the nginx limit on /api/files
const fileSize = n => (n == null ? '' : n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.round(n / 1e3) + ' KB');
// a picture is shrunk first (uploadPicture); a video goes as it is
async function uploadFile(file) {
  if (file.type.startsWith('image/')) return uploadPicture(file);
  if (!file.type.startsWith('video/')) throw new Error(`${file.name}: only pictures and videos can be added`);
  if (file.size > MAX_VIDEO) throw new Error(`${file.name} is over ${MAX_VIDEO / 1e6} MB`);
  const fd = new FormData(); fd.append('file', file);
  const r = await authFetch(API + '/files', { method: 'POST', body: fd });
  if (!r.ok) throw new Error('Upload failed');
  return (await r.json()).data.id;
}
const mediaThumb = (f, cls = 'thumb') => (isVideo(f) ? h('div', { class: cls + ' video', 'aria-label': 'Video' }, '▶') : thumbImg(f.id, cls, 300));

// Where a file is used, as links (a product, a page, a post). An invoice has no link.
const USE_NAME = { product: 'Product', cover: 'Cover of', page: 'Page', post: 'Post', social: 'Social post', invoice: 'Invoice', supplier: 'Supplier' };
const useHref = u => ({ product: `#/products/${encodeURIComponent(u.ref)}`, page: `#/web/page/${u.ref}`, post: `#/web/post/${u.ref}`, cover: `#/web/${u.ref}`, social: '#/web/social' })[u.kind];
const usedIn = uses => (uses.length ? h('ul', { class: 'uses' }, uses.map(u => h('li', {}, USE_NAME[u.kind] + ' ', useHref(u) ? h('a', { href: useHref(u) }, u.label) : u.label))) : h('p', { class: 'muted' }, 'Not used anywhere yet.'));

// A file's own page: name, description (the default picture description), where it is used, delete.
async function mediaDetail(f, changed) {
  const { uses } = await api('/saulaya/media/' + f.id);
  const title = h('input', { value: f.title || '', maxlength: 200 }), alt = h('input', { value: f.description || '', maxlength: 400 });
  const d = h('dialog', { class: 'plandialog', onclose: () => d.remove() },
    h('h3', { style: 'margin-top:0' }, f.filename_download),
    isVideo(f) ? h('p', { class: 'muted' }, 'Video: it cannot be previewed here.') : thumbImg(f.id, 'preview', 900),
    h('p', { class: 'muted' }, [f.width && `${f.width} × ${f.height}`, fileSize(f.filesize), f.uploaded_on && when(new Date(f.uploaded_on))].filter(Boolean).join(' · ')),
    fieldRow({ l: 'Name' }, title), fieldRow({ l: 'Description', hint: 'what is in the picture: the starting point for its description on the site' }, alt),
    h('h4', {}, 'Used in'), usedIn(uses),
    h('div', { class: 'actions' },
      wbtn('Save', async () => { try { await api('/files/' + f.id, { method: 'PATCH', body: { title: title.value.trim() || null, description: alt.value.trim() || null } }); note('Saved'); d.close(); changed(); } catch (e) { note(e.message, true); } }, { class: 'primary' }),
      wbtn('Delete', async () => {
        if (!confirm('Delete this file for good?')) return;
        try { await api('/saulaya/media/' + f.id, { method: 'DELETE' }); note('Deleted'); d.close(); changed(); } catch (e) { note(e.message, true); }
      }, { class: 'danger' }), h('span', { class: 'sp' }), wbtn('Close', () => d.close())));
  document.body.append(d); d.showModal();
}

// The library as a grid with search, filters and upload. pick: choosing files for something (the buttons say so),
// otherwise a click opens the file. type: only 'image' or 'video'.
function mediaBrowser({ pick = false, multiple = false, type = '', onDone = () => {} } = {}) {
  const q = { q: '', used: '', type, page: 1 }, chosen = new Map();
  const grid = h('div', { class: 'mediagrid' }), more = h('div', { class: 'actions' }), count = h('span', { class: 'muted' });
  const use = wbtn('Use', () => onDone([...chosen.values()]), { class: 'primary', disabled: true });
  let seq = 0, timer;
  const tile = f => {
    const el = h('button', { type: 'button', class: 'tile' + (chosen.has(f.id) ? ' on' : ''), title: f.title || f.filename_download,
      onclick: () => {
        if (!pick) return mediaDetail(f, () => load()).catch(e => note(e.message, true));
        if (chosen.has(f.id)) chosen.delete(f.id);
        else { if (!multiple) { chosen.clear(); grid.querySelectorAll('.tile.on').forEach(t => t.classList.remove('on')); } chosen.set(f.id, f); }
        el.classList.toggle('on', chosen.has(f.id)); use.disabled = !chosen.size; use.textContent = chosen.size > 1 ? `Use ${chosen.size}` : 'Use';
      } }, mediaThumb(f), h('small', {}, f.title || f.filename_download), f.uses ? h('span', { class: 'badge' }, `used ${f.uses}×`) : '');
    return el;
  };
  async function load(append) {
    const mine = ++seq;
    if (!append) q.page = 1;
    try {
      const r = await api('/saulaya/media?' + new URLSearchParams(q));
      if (mine !== seq) return;
      if (!append) grid.replaceChildren();
      grid.append(...r.items.map(tile));
      count.textContent = `${r.total} file${r.total === 1 ? '' : 's'}`;
      more.replaceChildren(...(q.page * r.per < r.total ? [wbtn('Show more', () => { q.page++; load(true); })] : []));
      if (!r.total) grid.replaceChildren(h('p', { class: 'muted' }, q.q || q.used ? 'Nothing matches.' : 'Nothing here yet: add pictures above.'));
    } catch (e) { note(e.message, true); }
  }
  const upload = async files => {
    let n = 0;
    for (const [i, f] of files.entries()) {
      note(`Uploading ${i + 1} of ${files.length}…`);
      try { await uploadFile(f); n++; } catch (e) { note(e.message, true); }
    }
    if (n) { note(n === 1 ? 'Added' : `${n} added`); load(); }
  };
  const input = h('input', { type: 'file', multiple: true, hidden: true, accept: type === 'image' ? 'image/*' : type === 'video' ? 'video/*' : 'image/*,video/*', onchange: () => { upload([...input.files]); input.value = ''; } });
  const search = h('input', { type: 'search', placeholder: 'Search by name', 'aria-label': 'Search the library', oninput: () => { clearTimeout(timer); timer = setTimeout(() => { q.q = search.value.trim(); load(); }, 300); } });
  const filter = (key, label, options) => h('select', { 'aria-label': label, onchange: e => { q[key] = e.target.value; load(); } }, options.map(([v, t]) => opt(v, t, q[key] === v)));
  const el = h('div', { class: 'media', ondragover: e => e.preventDefault(), ondrop: e => { e.preventDefault(); upload([...e.dataTransfer.files]); } },
    h('div', { class: 'mediabar' }, search, type ? '' : filter('type', 'Kind', [['', 'Pictures and videos'], ['image', 'Pictures'], ['video', 'Videos']]),
      pick ? '' : filter('used', 'Use', [['', 'All'], ['used', 'Used'], ['unused', 'Not used']]), count, h('span', { class: 'sp' }), input,
      wbtn('+ Add files', () => input.click(), pick ? {} : { class: 'primary' }), pick ? use : ''),
    h('p', { class: 'hint' }, 'You can also drop files here.'), grid, more);
  load();
  return el;
}

// A dialog to choose from the library. Resolves with the chosen files ([] when cancelled).
const chooseMedia = ({ multiple = false, type = '' } = {}) => new Promise(done => {
  let chosen = [];
  const d = h('dialog', { class: 'plandialog mediadialog', onclose: () => { d.remove(); done(chosen); } },
    h('h3', { style: 'margin-top:0' }, 'Choose from the library'),
    mediaBrowser({ pick: true, multiple, type, onDone: files => { chosen = files; d.close(); } }),
    h('div', { class: 'actions' }, wbtn('Cancel', () => d.close())));
  document.body.append(d); d.showModal();
});

async function mediaPage() {
  return [h('div', { class: 'bar' }, h('h2', {}, 'Media')), h('p', { class: 'hint' }, 'Every picture and video of the website and its posts. Choose from here wherever a picture is needed: it is stored once.'), mediaBrowser()];
}

// ---------- social ----------
const NETWORK = { instagram: 'Instagram', facebook: 'Facebook' };
const RATIO_NAMES = [['4:5', 'Portrait 4:5'], ['1:1', 'Square 1:1'], ['1.91:1', 'Landscape 1.91:1']];
let socialTimer;

function connectCard(status, reload) {
  const token = h('input', { type: 'password', autocomplete: 'off', placeholder: 'Page access token', 'aria-label': 'Page access token' });
  const warn = [!status.public_ok && 'PUBLIC_URL in the server settings must be the public https address (https://app.saulaya.com): Meta fetches the pictures from there, so nothing can be sent until it is.',
    status.connected && status.ok === false && `Meta no longer accepts the saved token: ${status.error}. Connect again.`,
    status.connected && !status.has_instagram && 'No Instagram account is linked to this Page: only Facebook posts work.'].filter(Boolean);
  return h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Facebook and Instagram'),
    status.connected
      ? h('p', {}, `Connected to the Facebook Page “${status.page_name}”` + (status.has_instagram ? ` and Instagram @${status.ig_username}.` : '.'))
      : [h('p', {}, 'Not connected. Paste a long-lived Page access token from your Meta developer app (steps in the backend README: “Posting to Instagram and Facebook”). It is kept encrypted on the server and never shown again.'), h('div', { class: 'supplierbox' }, token)],
    warn.map(w => h('p', { class: 'warnText' }, w)),
    h('div', { class: 'actions' }, status.connected
      ? wbtn('Disconnect', async () => { if (confirm('Disconnect? Scheduled posts will wait until you connect again.')) { try { await api('/saulaya/social/connect', { method: 'DELETE' }); reload(); } catch (e) { note(e.message, true); } } }, { class: 'danger' })
      : wbtn('Connect', async () => { try { await api('/saulaya/social/connect', { method: 'POST', body: { token: token.value } }); note('Connected'); reload(); } catch (e) { note(e.message, true); } }, { class: 'primary' })));
}

// Instagram and Facebook have no real formatting: bold and italic are look-alike letters from Unicode.
// They do not search well and screen readers read them badly, so keep them to a word or two. Accented letters stay plain.
const STYLES = { bold: [0x1D5D4, 0x1D5EE, 0x1D7EC], italic: [0x1D608, 0x1D622, null] };
const styled = (text, kind) => [...text].map(c => {
  const [up, low, dig] = STYLES[kind], n = c.codePointAt(0);
  return n >= 65 && n <= 90 ? String.fromCodePoint(up + n - 65) : n >= 97 && n <= 122 ? String.fromCodePoint(low + n - 97) : dig && n >= 48 && n <= 57 ? String.fromCodePoint(dig + n - 48) : c;
}).join('');
function styleBar(box, after) {
  const apply = fn => () => {
    const [a, b] = [box.selectionStart, box.selectionEnd];
    if (a === b) return note('Select some text first', true);
    box.setRangeText(fn(box.value.slice(a, b)), a, b, 'select'); box.focus(); after();
  };
  return h('div', { class: 'toolbar', role: 'toolbar', 'aria-label': 'Caption formatting' },
    wbtn('B', apply(t => styled(t, 'bold')), { title: 'Bold look-alike letters', 'aria-label': 'Bold' }), wbtn('I', apply(t => styled(t, 'italic')), { title: 'Italic look-alike letters', 'aria-label': 'Italic' }),
    wbtn('• List', apply(t => t.split('\n').map(l => (l.trim() ? '• ' + l.replace(/^[•\-*]\s*/, '') : l)).join('\n')), { title: 'Turn the selected lines into a list' }));
}

// The composer: write once, choose the networks, post now, schedule, or keep as a draft. editing: an existing post of one network.
// init (a new post): { caption, files, entry_id, at } to start from, e.g. a blog post.
function composer(status, editing, done, init = {}) {
  const now = init.at ? new Date(init.at) : new Date(Date.now() + 3600e3); if (!init.at) now.setMinutes(0, 0, 0);
  const m = { networks: editing ? [editing.network] : status.has_instagram ? ['instagram', 'facebook'] : ['facebook'], kind: editing?.kind || 'post', ratio: editing?.ratio || '4:5',
    files: (editing?.files || init.files || []).map(f => ({ ...f })) };
  const caption = h('textarea', { rows: 8, placeholder: 'Write the caption', 'aria-label': 'Caption', oninput: () => count() }, editing?.caption ?? init.caption ?? '');
  const counter = h('p', { class: 'hint' });
  const count = () => {
    const tags = (caption.value.match(/#[\p{L}\p{N}_]+/gu) || []).length, len = [...caption.value].length;
    counter.textContent = `${len} / 2200 characters · ${tags} / 30 hashtags`;
    counter.classList.toggle('warnText', len > 2200 || tags > 30);
  };
  const files = h('div', { class: 'mediagrid shots' });
  const draw = () => {
    files.style.setProperty('--r', !m.networks.includes('instagram') ? 'auto' : m.kind === 'story' ? '9 / 16' : m.ratio.replace(':', ' / '));
    files.replaceChildren(...m.files.map((f, i) => h('div', { class: 'shot' }, mediaThumb({ id: f.file, type: f.type }),
      isVideo(f) ? '' : h('input', { value: f.alt || '', maxlength: 400, placeholder: 'Description', 'aria-label': 'Picture description', oninput: e => { f.alt = e.target.value; } }),
      h('div', { class: 'actions' }, i ? wbtn('←', () => { m.files.splice(i - 1, 0, ...m.files.splice(i, 1)); draw(); }, { 'aria-label': 'Move earlier' }) : '',
        i < m.files.length - 1 ? wbtn('→', () => { m.files.splice(i + 1, 0, ...m.files.splice(i, 1)); draw(); }, { 'aria-label': 'Move later' }) : '',
        wbtn('Remove', () => { m.files.splice(i, 1); draw(); }, { class: 'danger' })))));
    if (!m.files.length) files.replaceChildren(h('p', { class: 'muted' }, 'No pictures chosen yet.'));
  };
  const kindOf = () => (m.kind === 'reel' ? 'video' : m.kind === 'post' ? 'image' : '');
  const choose = wbtn('+ Choose from the library', async () => {
    const got = await chooseMedia({ multiple: m.kind === 'post', type: kindOf() });
    if (!got.length) return;
    const add = got.map(f => ({ file: f.id, type: f.type, alt: f.description || '' }));
    m.files = m.kind === 'post' ? [...m.files, ...add].slice(0, 20) : add.slice(0, 1);
    draw();
  });
  const kind = h('select', { 'aria-label': 'Kind', onchange: () => { m.kind = kind.value; m.files = m.files.filter(f => (m.kind === 'reel' ? isVideo(f) : m.kind === 'post' ? !isVideo(f) : true)).slice(0, m.kind === 'post' ? 20 : 1); caption.disabled = m.kind === 'story'; if (caption.disabled) caption.value = ''; draw(); } },
    [['post', 'Post (pictures)'], ['story', 'Story'], ['reel', 'Reel (video)']].map(([v, t]) => opt(v, t, v === m.kind)));
  const ratio = h('select', { 'aria-label': 'Picture shape', onchange: () => { m.ratio = ratio.value; draw(); } }, RATIO_NAMES.map(([v, t]) => opt(v, t, v === m.ratio)));
  const boxes = Object.entries(NETWORK).map(([k, name]) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: m.networks.includes(k), disabled: !!editing || (k === 'instagram' && !status.has_instagram),
    onchange: e => { m.networks = Object.keys(NETWORK).filter(n => (n === k ? e.target.checked : m.networks.includes(n))); draw(); } }), ' ' + name));
  const at = h('input', { type: 'datetime-local', value: toLocal(editing?.status === 'scheduled' ? editing.publish_at : now), 'aria-label': 'Date and time' });
  // one request id for this post: a second click (or a retry after a lost answer) is the same request, never a second post
  const requestId = hex32(); let busy = false;
  const submit = async mode => {
    if (busy) return;
    busy = true; el.querySelectorAll('.composeactions button').forEach(x => { x.disabled = true; });
    const body = { entry_id: editing ? undefined : init.entry_id, kind: m.kind, ratio: m.ratio, caption: caption.value, files: m.files.map(({ file, alt }) => ({ file, alt })), mode,
      publish_at: mode === 'schedule' ? (at.value ? new Date(at.value).toISOString() : undefined) : undefined, request_id: requestId };
    try {
      if (editing) await api('/saulaya/social/posts/' + editing.id, { method: 'PUT', body });
      else await api('/saulaya/social/posts', { method: 'POST', body: { ...body, networks: m.networks } });
      note(mode === 'now' ? 'Sending…' : mode === 'schedule' ? 'Scheduled' : 'Draft saved'); done();
    } catch (e) { note(e.message, true); busy = false; el.querySelectorAll('.composeactions button').forEach(x => { x.disabled = false; }); }
  };
  const el = h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, editing ? `Change the ${NETWORK[editing.network]} post` : 'New post'),
    h('div', { class: 'grid' }, fieldRow({ l: 'Post to' }, h('div', { class: 'chkrow' }, boxes)), fieldRow({ l: 'Kind' }, kind), fieldRow({ l: 'Shape', hint: 'Instagram crops every picture to this, around its focal point. A story is always full screen (9:16).' }, ratio)),
    h('h4', {}, 'Pictures'), files, h('div', { class: 'actions' }, choose),
    fieldRow({ l: 'Caption', hint: 'Hashtags and @names work as usual; links do not on Instagram.' }, h('div', {}, styleBar(caption, count), caption)), counter,
    h('div', { class: 'actions composeactions' }, wbtn(editing ? 'Send now' : 'Post now', () => submit('now'), { class: 'primary' }),
      h('span', { class: 'muted' }, 'or'), at, wbtn('Schedule', () => submit('schedule')), wbtn('Save as draft', () => submit('draft')), editing ? wbtn('Cancel', () => done(true)) : ''));
  caption.disabled = m.kind === 'story'; count(); draw();
  return el;
}
