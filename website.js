'use strict';
// Website: pages, posts, menus, look, and product pictures. Loaded before app.js; uses h(), api(), note() and friends from there.

const WEB_LANGS = ['en', 'fr', 'lt'];
const webSlug = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
const wbtn = (text, onclick, attrs = {}) => h('button', { type: 'button', onclick, ...attrs }, text);

// ---------- pictures ----------
// Shrunk and re-saved in the browser before upload: smaller, upright, and without the location the phone stored.
async function shrink(file, max = 2400) {
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error(`${file.name}: this picture format cannot be read here. Save it as JPEG and try again.`); }
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = h('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const type = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp'; // webp keeps transparency
  const blob = await new Promise(ok => c.toBlob(ok, type, 0.87));
  return new File([blob], file.name.replace(/\.\w+$/, '') + (blob.type === 'image/webp' ? '.webp' : blob.type === 'image/png' ? '.png' : '.jpg'), { type: blob.type });
}
async function uploadPicture(file) {
  const fd = new FormData(); fd.append('file', await shrink(file));
  const r = await authFetch(API + '/files', { method: 'POST', body: fd });
  if (!r.ok) throw new Error('Upload failed');
  return (await r.json()).data.id;
}
const thumbs = new Map(); // file id -> data: address (the page's security rules allow those, not blob:)
function thumb(id, width = 600) {
  const key = id + width;
  if (!thumbs.has(key)) thumbs.set(key, authFetch(`${API}/assets/${id}?width=${width}&withoutEnlargement=true`).then(async r => {
    if (!r.ok) throw new Error('Picture not found');
    const blob = await r.blob();
    return new Promise(ok => { const f = new FileReader(); f.onload = () => ok(f.result); f.readAsDataURL(blob); });
  }).catch(e => { thumbs.delete(key); throw e; }));
  return thumbs.get(key);
}
const thumbImg = (id, cls = 'thumb', width = 600) => { const img = h('img', { class: cls, alt: '' }); thumb(id, width).then(src => { img.src = src; }).catch(() => { img.alt = 'missing'; }); return img; };

// The gallery on a product (every size) or on a SKU (that size only). Changes are saved at once.
async function picturePanel(productId, sku) {
  const grid = h('div', { class: 'gallerygrid' });
  const skus = await api(`/items/skus?limit=-1&filter[product_id][_eq]=${encodeURIComponent(productId)}&fields=sku,size_value,size_unit,status&sort=size_value`);
  const run = async fn => { try { await fn(); } catch (e) { note(e.message, true); } };
  async function load() {
    const q = sku ? `&filter[sku][_eq]=${encodeURIComponent(sku)}` : '';
    const rows = await api(`/items/product_images?limit=-1&sort=sort,id&filter[product_id][_eq]=${encodeURIComponent(productId)}${q}`);
    grid.replaceChildren(...rows.map(r => {
      const patch = body => run(() => api(`/items/product_images/${r.id}`, { method: 'PATCH', body }));
      const alt = WEB_LANGS.map(l => h('input', { value: r['alt_' + l] || '', placeholder: `description (${l.toUpperCase()})`, 'aria-label': `Description in ${l.toUpperCase()}`,
        onchange: e => patch({ ['alt_' + l]: e.target.value || null }), onkeydown: e => { if (e.key === 'Enter') e.preventDefault(); } }));
      const size = h('select', { 'aria-label': 'Size', onchange: () => patch({ sku: size.value || null }) }, opt('', 'All sizes', !r.sku), skuChoices(skus, s => `${Number(s.size_value)} ${s.size_unit}`).map(([k, text]) => opt(k, text, k === r.sku)));
      return h('div', { class: 'shot', 'data-id': r.id }, thumbImg(r.file), h('span', { class: 'grip' }, '⋮⋮ drag'), size,
        h('details', {}, h('summary', {}, 'Description'), alt),
        wbtn('Remove', () => run(async () => { if (!confirm('Remove this picture from the product?')) return; await api(`/items/product_images/${r.id}`, { method: 'DELETE' }); await load(); }), { class: 'danger' }));
    }));
    if (!rows.length) grid.replaceChildren(h('p', { class: 'muted' }, sku ? 'No picture for this size: the product’s pictures are shown.' : 'No pictures yet.'));
  }
  // files: new ones to upload; chosen: library files (their description starts the English one)
  const add = async (files, chosen = []) => {
    if (!files.length && !chosen.length) return; // the chooser was cancelled
    const have = await api(`/items/product_images?limit=1&sort=-sort&fields=sort&filter[product_id][_eq]=${encodeURIComponent(productId)}`);
    let sort = have[0]?.sort || 0;
    for (const [n, f] of files.entries()) {
      note(`Uploading ${n + 1} of ${files.length}…`);
      await api('/items/product_images', { method: 'POST', body: { product_id: productId, sku: sku || null, file: await uploadPicture(f), sort: ++sort } });
    }
    for (const f of chosen) await api('/items/product_images', { method: 'POST', body: { product_id: productId, sku: sku || null, file: f.id, sort: ++sort, alt_en: f.description || null } });
    await load(); note('Pictures added');
  };
  new Sortable(grid, { handle: '.grip', animation: 150, onEnd: () => run(async () => {
    for (const [n, el] of [...grid.querySelectorAll('.shot')].entries()) await api(`/items/product_images/${el.dataset.id}`, { method: 'PATCH', body: { sort: n + 1 } });
  }) });
  await load();
  const card = h('div', { class: 'card', ondragover: e => e.preventDefault(), ondrop: e => { e.preventDefault(); run(() => add([...e.dataTransfer.files].filter(f => f.type.startsWith('image/')))); } },
    h('h3', { style: 'margin-top:0' }, sku ? 'Pictures of this size' : 'Pictures'),
    h('p', { class: 'hint' }, 'The first one is the main picture. Saved at once, no need to press Save. You can also drop files here.'),
    grid, h('div', { class: 'actions' }, wbtn('+ Add pictures', () => run(async () => add([], await chooseMedia({ multiple: true, type: 'image' }))))));
  return card;
}

// ---------- publishing ----------
function publishBar() {
  const text = h('span', { class: 'muted' }, ''), link = h('a', { target: '_blank', rel: 'noopener', hidden: true }, 'View site ↗');
  const show = s => {
    text.textContent = !s.on ? 'Website builder not set up' : s.error ? `Last publish failed: ${s.error.slice(0, 200)}` : s.publishedAt ? `Published ${when(new Date(s.publishedAt))}` : 'Changes publish by themselves within a minute';
    link.hidden = !s.url; link.href = s.url || '#';
  };
  const go = wbtn('Publish now', async () => {
    go.disabled = true; text.textContent = 'Building…';
    try { await api('/saulaya/site/publish', { method: 'POST', body: {} }); note('Website published'); }
    catch (e) { note(e.message, true); }
    finally { go.disabled = false; api('/saulaya/site/status').then(show).catch(() => {}); }
  });
  api('/saulaya/site/status').then(show).catch(e => { text.textContent = e.message; });
  return h('div', { class: 'bar' }, text, h('span', { class: 'sp' }), link, go);
}

// ---------- lists ----------
async function entryList(type) {
  const rows = await api('/saulaya/site/entries?type=' + type);
  const state = e => e.status !== 'published' ? 'draft' : new Date(e.published_at) > new Date() ? 'scheduled' : 'published';
  return [h('div', { class: 'bar' }, h('h2', {}, type === 'post' ? 'Posts' : 'Pages'), h('span', { class: 'sp' }),
    wbtn(type === 'post' ? '+ New post' : '+ New page', () => { location.hash = `#/web/${type}/new`; }, { class: 'primary' })),
  publishBar(),
  rows.length ? asCards(h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, ['Title', 'Status', 'Date', 'Languages'].map(t => h('th', {}, t)))),
    h('tbody', {}, rows.map(e => h('tr', { class: 'click', onclick: () => { location.hash = `#/web/${type}/${e.id}`; } },
      h('td', {}, h('a', { href: `#/web/${type}/${e.id}` }, e.t.en?.title || '(untitled)')), h('td', {}, state(e)),
      h('td', {}, e.published_at ? when(new Date(e.published_at)) : ''), h('td', {}, WEB_LANGS.filter(l => e.t[l]).map(l => l.toUpperCase()).join(' ')))))))) : h('p', { class: 'muted' }, 'Nothing here yet.')];
}

// ---------- editor ----------
let editorLoading = null;
const loadEditor = () => editorLoading ||= new Promise((ok, fail) => {
  const s = h('script', { src: 'editor.bundle.js' });
  s.onload = ok; s.onerror = () => { editorLoading = null; s.remove(); fail(new Error('Could not load the editor')); };
  document.head.append(s);
});

const BLOCK_FORMS = {
  products: { name: 'Product grid', fields: [['category', 'Kind', 'category', 'all products']] },
  product: { name: 'One product', fields: [['id', 'Product', 'product']] },
  ingredients: { name: 'Ingredient list', fields: [['product', 'Product', 'product']] },
  posts: { name: 'Latest posts', fields: [['limit', 'How many', 'number']] },
  button: { name: 'Button', fields: [['text', 'Words on the button', 'text'], ['href', 'Goes to (/page/ or https://…)', 'text']] },
  contact: { name: 'Contact details', fields: [] },
};
const describeBlock = a => `${BLOCK_FORMS[a.kind]?.name || a.kind}${[a.category, a.id, a.product, a.limit, a.text, a.href].filter(Boolean).map(x => ' · ' + x).join('')}`;

function askDialog(title, fields, ok) {
  const els = fields.map(([, , kind, blank, options]) => options ? h('select', {}, blank ? opt('', blank) : '', options.map(([v, t]) => opt(v, t)))
    : h('input', { type: kind === 'number' ? 'number' : 'text', min: 1, max: 12, value: kind === 'number' ? 3 : '' }));
  const d = h('dialog', { class: 'plandialog', onclose: () => d.remove() },
    h('form', { method: 'dialog', onsubmit: () => ok(Object.fromEntries(fields.map(([k], i) => [k, els[i].value.trim() || null]))) },
      h('h3', { style: 'margin-top:0' }, title), fields.map(([, label], i) => fieldRow({ l: label }, els[i])),
      h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'submit' }, 'OK'), wbtn('Cancel', () => d.close()))));
  document.body.append(d); d.showModal();
}

async function entryPage(type, id) {
  const isNew = id === 'new';
  await loadEditor();
  const [saved, products, categories, names] = await Promise.all([
    isNew ? { type, status: 'draft', published_at: hashArgs().get('at'), cover: null, t: {} } : api('/saulaya/site/entries/' + encodeURIComponent(id)),
    api('/items/product_translations?limit=-1&filter[lang][_eq]=en&fields=product_id,name'),
    api('/items/categories?limit=-1&sort=sort_order&fields=id'),
    api('/items/category_translations?limit=-1&filter[lang][_eq]=en&fields=category_id,name'),
  ]);
  const choices = { category: categories.map(c => [c.id, names.find(n => n.category_id === c.id)?.name || c.id]), product: products.filter(p => p.name).map(p => [p.product_id, p.name]) };

  const KEY = `web:draft:${type}:${id}`;
  const model = { type, status: saved.status, published_at: saved.published_at, cover: saved.cover, translations: {} };
  for (const l of WEB_LANGS) model.translations[l] = { title: '', excerpt: '', slug: '', seo_title: '', seo_description: '', noindex: false, body: { type: 'doc', content: [] }, ...saved.t[l] };
  const original = JSON.stringify(model);
  const kept = lsGet(KEY);
  if (kept && kept !== original && confirm('There is unsaved writing from last time. Restore it?')) Object.assign(model, JSON.parse(kept));
  let timer;
  const changed = () => { clearTimeout(timer); timer = setTimeout(() => lsSet(KEY, JSON.stringify(model)), 600); warn(); };
  const warning = h('p', { class: 'hint warnText' });
  const warn = () => { warning.textContent = model.translations.fr.title.trim() ? '' : 'French is missing: this will not appear on the French site.'; };

  // one pane per language, the editor built the first time it is shown
  const panes = {}, editors = {};
  function pane(lang) {
    const t = model.translations[lang];
    const bind = (key, el) => { el.value = t[key] || ''; el.addEventListener('input', () => { t[key] = el.value; changed(); snippet(); }); return el; };
    const title = bind('title', h('input', { class: 'bigtitle', maxlength: 200, placeholder: 'Title', 'aria-label': 'Title' }));
    const excerpt = bind('excerpt', h('textarea', { rows: 2, maxlength: 500 }));
    const slug = bind('slug', h('input', { maxlength: 80 }));
    const seoTitle = bind('seo_title', h('input', { maxlength: 200 }));
    const seoText = bind('seo_description', h('textarea', { rows: 3, maxlength: 400 }));
    const hide = h('input', { type: 'checkbox', checked: t.noindex, onchange: () => { t.noindex = hide.checked; changed(); } });
    const preview = h('div', { class: 'snippet' });
    function snippet() {
      const st = seoTitle.value || title.value || 'Title', sd = seoText.value || excerpt.value || '';
      preview.replaceChildren(h('small', {}, `saulaya.com › ${slug.value || webSlug(title.value)}`), h('b', {}, st.slice(0, 60) + (st.length > 60 ? '…' : '')), h('span', {}, sd.slice(0, 155) + (sd.length > 155 ? '…' : '')));
      seoTitle.parentElement?.setAttribute('data-count', `${seoTitle.value.length} / 60`);
      seoText.parentElement?.setAttribute('data-count', `${seoText.value.length} / 155`);
    }
    const box = h('div', { class: 'editor' }), bar = h('div', { class: 'toolbar', role: 'toolbar', 'aria-label': 'Formatting' });
    const link = () => {
      const ed = editors[lang], now = ed.getAttributes('link').href || '';
      const href = prompt('Link address (https://…, /page/ or mailto:…). Empty removes it.', now);
      if (href === null) return;
      if (!href.trim()) return ed.chain().focus().extendMarkRange('link').unsetLink().run();
      const url = /^(https?:|mailto:|tel:|\/)/i.test(href.trim()) ? href.trim() : 'https://' + href.trim();
      if (ed.state.selection.empty && !ed.isActive('link')) ed.chain().focus().insertContent({ type: 'text', text: url, marks: [{ type: 'link', attrs: { href: url } }] }).run();
      else ed.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
    };
    const picture = async () => { // all at once: each inserted picture is selected, and the next would replace it
      const got = await chooseMedia({ multiple: true, type: 'image' });
      if (got.length) editors[lang].chain().focus().insertContent(got.map(f => ({ type: 'image', attrs: { file: f.id, alt: f.description || '' } }))).run();
    };
    const block = h('select', { class: 'blockpick', 'aria-label': 'Insert a block', onchange: () => {
      const kind = block.value; block.value = '';
      const spec = BLOCK_FORMS[kind];
      if (!spec) return;
      const put = attrs => editors[lang].chain().focus().insertContent({ type: 'siteBlock', attrs: { kind, ...attrs } }).run();
      if (!spec.fields.length) return put({});
      askDialog(spec.name, spec.fields.map(([k, label, kind, blank]) => [k, label, kind, blank, choices[kind]]), put);
    } }, opt('', 'Insert block…'), Object.entries(BLOCK_FORMS).map(([v, s]) => opt(v, s.name)));
    const tools = [
      ['H', 'Heading', c => c.toggleHeading({ level: 2 }), ['heading', { level: 2 }]], ['h', 'Subheading', c => c.toggleHeading({ level: 3 }), ['heading', { level: 3 }]],
      ['B', 'Bold (⌘B)', c => c.toggleBold(), ['bold']], ['I', 'Italic (⌘I)', c => c.toggleItalic(), ['italic']],
      ['• List', 'Bulleted list', c => c.toggleBulletList(), ['bulletList']], ['1. List', 'Numbered list', c => c.toggleOrderedList(), ['orderedList']],
      ['❝', 'Quote', c => c.toggleBlockquote(), ['blockquote']], ['―', 'Divider', c => c.setHorizontalRule()], ['↶', 'Undo (⌘Z)', c => c.undo()], ['↷', 'Redo (⇧⌘Z)', c => c.redo()],
    ].map(([text, label, cmd, active]) => ({ active, el: wbtn(text, () => cmd(editors[lang].chain().focus()).run(), { title: label, 'aria-label': label }) }));
    bar.append(...tools.map(x => x.el), wbtn('Link', link, { title: 'Link (⌘K)' }), wbtn('Image', picture, { class: 'primary' }), block);
    const refresh = () => tools.forEach(x => x.active && x.el.classList.toggle('on', editors[lang].isActive(...x.active)));
    const el = h('div', {}, title, h('div', { class: 'writing' }, bar, box),
      fieldRow({ l: 'Summary', hint: 'shown in lists and, if no search description is given, by search engines' }, excerpt),
      h('details', { class: 'card seo' }, h('summary', {}, 'Search engines (SEO)'),
        fieldRow({ l: 'Search title', hint: 'empty = the title' }, seoTitle), fieldRow({ l: 'Search description', hint: 'empty = the summary' }, seoText),
        fieldRow({ l: 'Address (slug)', hint: 'empty = made from the title. Changing it later breaks old links.' }, slug),
        h('label', { class: 'chk' }, hide, ' Hide from search engines'), h('p', { class: 'muted' }, 'How it can look in search:'), preview));
    el.start = () => {
      if (editors[lang]) return;
      editors[lang] = window.SaulayaEditor({ element: box, content: t.body, describe: describeBlock, onLink: link, loadImage: f => thumb(f, 900),
        onChange: json => { if (json) { t.body = json; changed(); } refresh(); } });
      snippet();
    };
    return el;
  }
  for (const l of WEB_LANGS) panes[l] = pane(l);
  const tabs = WEB_LANGS.map(l => wbtn(LANG_NAMES[l], () => show(l), { class: 'tab' }));
  let current = 'en';
  function show(lang) {
    current = lang;
    WEB_LANGS.forEach((l, i) => { panes[l].hidden = l !== lang; tabs[i].classList.toggle('on', l === lang); });
    panes[lang].start();
  }

  const status = h('select', { onchange: () => { model.status = status.value; changed(); } }, opt('draft', 'Draft', model.status !== 'published'), opt('published', 'Published', model.status === 'published'));
  const date = h('input', { type: 'datetime-local', value: model.published_at ? toLocal(model.published_at) : '', onchange: () => { model.published_at = date.value ? new Date(date.value).toISOString() : null; changed(); } });
  const coverBox = h('div', { class: 'coverbox' });
  const drawCover = () => coverBox.replaceChildren(...(model.cover ? [thumbImg(model.cover, 'preview')] : []),
    h('div', { class: 'actions' }, wbtn(model.cover ? 'Change' : 'Choose picture', async () => {
      const [f] = await chooseMedia({ type: 'image' });
      if (f) { model.cover = f.id; drawCover(); changed(); }
    }), model.cover ? wbtn('Remove', () => { model.cover = null; drawCover(); changed(); }) : ''));
  drawCover();

  const forget = () => { clearTimeout(timer); try { localStorage.removeItem(KEY); } catch { /* private mode */ } };
  const save = wbtn('Save', async () => {
    save.disabled = true;
    try {
      const r = await api('/saulaya/site/entries' + (isNew ? '' : '/' + encodeURIComponent(id)), { method: isNew ? 'POST' : 'PUT', body: model });
      forget();
      note(model.status === 'published' ? 'Saved: the website updates within a minute' : 'Draft saved');
      if (isNew) location.hash = `#/web/${type}/${r.id}`;
    } catch (e) { note(e.message, true); }
    finally { save.disabled = false; }
  }, { class: 'primary' });
  const look = wbtn('Preview', async () => {
    const tab = window.open('', '_blank'); // opened before waiting, or the browser blocks it
    look.disabled = true;
    try { tab.location = (await api('/saulaya/site/preview', { method: 'POST', body: { entry: model, id: isNew ? null : Number(id), lang: current } })).url; }
    catch (e) { tab?.close(); note(e.message, true); }
    finally { look.disabled = false; }
  });
  const remove = isNew ? '' : wbtn('Delete', async () => {
    if (!confirm(`Delete this ${type}? It leaves the website.`)) return;
    try { await api('/saulaya/site/entries/' + encodeURIComponent(id), { method: 'DELETE' }); forget(); location.hash = `#/web/${type}s`; note('Deleted'); }
    catch (e) { note(e.message, true); }
  }, { class: 'danger' });
  warn(); show('en');
  return [h('div', { class: 'bar head' }, h('h2', {}, h('a', { class: 'crumb', href: `#/web/${type}s` }, type === 'post' ? 'Posts' : 'Pages'), ' › ', isNew ? 'New' : saved.t.en?.title || id),
    h('span', { class: 'sp' }), look, save),
  h('div', { class: 'writer' }, h('div', {}, h('div', { class: 'tabs' }, tabs), warning, WEB_LANGS.map(l => panes[l])),
    h('div', { class: 'card side' }, fieldRow({ l: 'Status' }, status), fieldRow({ l: 'Publish date', hint: 'a later date publishes by itself then; empty = now' }, date),
      h('label', {}, h('span', { class: 'muted' }, 'Featured image')), coverBox, h('div', { class: 'actions' }, remove))),
    type === 'post' ? (isNew ? h('p', { class: 'hint' }, 'Save the post, then you can share it on Instagram and Facebook from here.') : await postSocial(id)) : ''];
}

// ---------- menus ----------
async function menusPage() {
  const [menus, entries, posts, products, categories] = await Promise.all([api('/saulaya/site/menus'), api('/saulaya/site/entries?type=page'), api('/saulaya/site/entries?type=post'),
    api('/items/product_translations?limit=-1&filter[lang][_eq]=en&fields=product_id,name'), api('/items/categories?limit=-1&sort=sort_order&fields=id')]);
  const targets = { entry: [...entries, ...posts].map(e => [String(e.id), `${e.type}: ${e.t.en?.title}`]), category: categories.map(c => [c.id, c.id]), product: products.filter(p => p.name).map(p => [p.product_id, p.name]) };
  const KINDS = [['products', 'Shop (drop-down)'], ['journal', 'Journal'], ['entry', 'Page or post'], ['category', 'Product kind'], ['product', 'Product'], ['url', 'Web address']];
  function row(item = { kind: 'entry', target: '', label: {} }) {
    const kind = h('select', { 'aria-label': 'Link type' }, KINDS.map(([v, t]) => opt(v, t, v === item.kind))), slot = h('span', { class: 'target' });
    let target;
    const draw = value => {
      target = targets[kind.value] ? h('select', { 'aria-label': 'Goes to' }, targets[kind.value].map(([v, t]) => opt(v, t, v === value)))
        : kind.value === 'url' ? h('input', { value: value || '', placeholder: 'https://… or /page/', 'aria-label': 'Address' }) : h('input', { type: 'hidden' });
      slot.replaceChildren(target);
    };
    kind.addEventListener('change', () => draw(''));
    draw(item.target);
    const labels = WEB_LANGS.map(l => h('input', { value: item.label?.[l] || '', placeholder: `name ${l.toUpperCase()}`, maxlength: 40, 'aria-label': `Name in ${l.toUpperCase()}` }));
    const el = h('div', { class: 'menurow' }, h('span', { class: 'grip' }, '⋮⋮'), kind, slot, labels, wbtn('✕', () => el.remove(), { 'aria-label': 'Remove' }));
    el.read = () => ({ kind: kind.value, target: target.value, label: Object.fromEntries(WEB_LANGS.map((l, i) => [l, labels[i].value])) });
    return el;
  }
  const boxes = {};
  const section = (name, title, hint) => {
    boxes[name] = h('div', {}, menus[name].map(row));
    new Sortable(boxes[name], { handle: '.grip', animation: 150 });
    return h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, title), h('p', { class: 'hint' }, hint), boxes[name], wbtn('+ Add link', () => boxes[name].append(row())));
  };
  const save = wbtn('Save menus', async () => {
    try { await api('/saulaya/site/menus', { method: 'PUT', body: Object.fromEntries(Object.entries(boxes).map(([n, b]) => [n, [...b.children].map(c => c.read())])) }); note('Menus saved'); }
    catch (e) { note(e.message, true); }
  }, { class: 'primary' });
  return [h('h2', {}, 'Menus'), publishBar(),
    section('main', 'Main menu', 'Empty = Shop and Journal. Search and the language switch are always there. An empty name uses the page’s own title.'),
    section('footer', 'Footer menu', 'Links above the contact details.'), h('div', { class: 'actions' }, save)];
}

// ---------- look and contact ----------
async function siteSettingsPage() {
  const [s, pages, categories] = await Promise.all([api('/saulaya/site/settings'), api('/saulaya/site/entries?type=page'), api('/items/categories?limit=-1&sort=sort_order&fields=id')]);
  const input = (value, attrs = {}) => h('input', { value: value ?? '', ...attrs });
  const name = input(s.name), email = input(s.email, { type: 'email' }), phone = input(s.phone), instagram = input(s.instagram, { placeholder: 'https://instagram.com/…' }), facebook = input(s.facebook, { placeholder: 'https://facebook.com/…' });
  const tagline = WEB_LANGS.map(l => input(s.tagline[l], { maxlength: 120 })), intro = WEB_LANGS.map(l => h('textarea', { rows: 2, maxlength: 600, value: s.intro[l] }));
  const home = h('select', {}, opt('', 'No extra text'), pages.map(p => opt(String(p.id), p.t.en.title, p.id === s.homePage)));
  const intention = h('select', {}, opt('', 'None'), categories.map(c => opt(c.id, c.id, c.id === s.intentionCategory)));
  const colourNames = { bg: 'Background', surface: 'Panels', text: 'Text', muted: 'Quiet text', accent: 'Accent (lines and ornaments)' };
  const colours = Object.fromEntries(Object.keys(colourNames).map(k => [k, h('input', { type: 'color', value: s.colours[k], oninput: () => contrast() })]));
  const warning = h('p', { class: 'hint warnText' });
  const light = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  function contrast() {
    const bad = ['text', 'muted'].filter(k => ['bg', 'surface'].some(b => ratio(colours[k].value, colours[b].value) < 4.5));
    warning.textContent = bad.length ? `Hard to read: ${bad.map(k => colourNames[k]).join(' and ')} on the background or panels.` : '';
  }
  contrast();
  const save = wbtn('Save', async () => {
    const perLang = els => Object.fromEntries(WEB_LANGS.map((l, i) => [l, els[i].value]));
    try {
      await api('/saulaya/site/settings', { method: 'PUT', body: { name: name.value, email: email.value, phone: phone.value, instagram: instagram.value, facebook: facebook.value,
        tagline: perLang(tagline), intro: perLang(intro), homePage: home.value ? Number(home.value) : null, intentionCategory: intention.value,
        colours: Object.fromEntries(Object.entries(colours).map(([k, el]) => [k, el.value])) } });
      note('Saved: the website updates within a minute');
    } catch (e) { note(e.message, true); }
  }, { class: 'primary' });
  return [h('h2', {}, 'Website'), publishBar(),
    h('div', { class: 'card' }, h('div', { class: 'grid' }, fieldRow({ l: 'Name' }, name), fieldRow({ l: 'Email', hint: 'also gets “Ask about this product”' }, email), fieldRow({ l: 'Phone' }, phone),
      fieldRow({ l: 'Instagram' }, instagram), fieldRow({ l: 'Facebook' }, facebook),
      fieldRow({ l: 'Intentions come from', hint: 'each product of this kind is one intention' }, intention), fieldRow({ l: 'Extra text on the home page', hint: 'a page whose text is shown there' }, home))),
    h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Home page words'), h('div', { class: 'grid' }, WEB_LANGS.map((l, i) => [fieldRow({ l: `Headline (${l.toUpperCase()})` }, tagline[i]), fieldRow({ l: `Introduction (${l.toUpperCase()})` }, intro[i])]))),
    h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Colours'), h('div', { class: 'grid' }, Object.entries(colours).map(([k, el]) => fieldRow({ l: colourNames[k] }, el))), warning),
    h('div', { class: 'actions' }, save)];
}

// #/web/pages  #/web/posts  #/web/page/3  #/web/post/new  #/web/menus  #/web/site
async function webPage(what, id) {
  if (what === 'page' || what === 'post') return entryPage(what, id || 'new');
  if (what === 'social') return socialEditorPage(id || 'new');
  const here = ['posts', 'media', 'calendar', 'menus', 'site'].includes(what) ? what : 'pages';
  const tabs = h('div', { class: 'tabs' }, [['pages', 'Pages'], ['posts', 'Posts'], ['calendar', 'Calendar'], ['media', 'Media'], ['menus', 'Menus'], ['site', 'Look & publish']]
    .map(([k, label]) => h('a', { class: 'tab' + (k === here ? ' on' : ''), 'aria-current': k === here ? 'page' : null, href: '#/web/' + k }, label)));
  return [tabs, await (here === 'menus' ? menusPage() : here === 'site' ? siteSettingsPage() : here === 'media' ? mediaPage() : here === 'calendar' ? calendarPage() : entryList(here === 'posts' ? 'post' : 'page'))];
}
