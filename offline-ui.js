'use strict';
// The bar that says whether this phone is offline, how old the data on screen is, and how many changes wait to sync.
// Tapping it opens the list of waiting changes. Uses h() and note() from app.js, and is mounted once the app has started.
function mountOfflineBar() {
  if (document.getElementById('offbar')) return;
  let syncing = false;
  const bar = h('button', { id: 'offbar', type: 'button', hidden: true, onclick: () => openPanel() });
  document.body.append(bar);
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  async function refresh() {
    if (!Offline.outbox) return;
    const c = await Offline.outbox.counts(), off = !Offline.online(), age = Offline.cacheAges(), parts = [], sell = typeof sellWaiting === 'function' ? sellWaiting() : { waiting: 0, attention: 0 };
    c.waiting += sell.waiting; c.attention += sell.attention; // Sell keeps its own queue
    if (off) parts.push('Offline' + (age ? ` · data from ${Offline.fmtTime(age)}` : ''));
    if (syncing) parts.push('Syncing…');
    else if (c.waiting) parts.push(`${plural(c.waiting, 'change', 'changes')} waiting to sync`);
    if (c.attention) parts.push(`${plural(c.attention, 'needs', 'need')} attention`);
    bar.hidden = !parts.length;
    bar.textContent = parts.join(' · ');
    bar.className = c.attention ? 'bad' : off ? 'off' : 'wait';
    document.body.classList.toggle('hasbar', !bar.hidden);
  }

  async function trigger() {
    if (syncing || !Offline.outbox) return;
    if (!Offline.online()) await Offline.probe(); // flagged offline, but maybe it is back (the browser sends no event for a server that was down)
    if (!Offline.online()) return refresh();
    const was = (await Offline.outbox.pendingCount()) + sellWaiting().waiting;
    syncing = was > 0; refresh();
    try {
      const r = await Offline.sync();
      await resumeSell();
      const now = (await Offline.outbox.pendingCount()) + sellWaiting().waiting;
      if (r && was > now) note(`Synced ${plural(was - now, 'change', 'changes')}` + (r.notes.length ? '. ' + r.notes[0] + (r.notes.length > 1 ? ` (+${r.notes.length - 1} more: tap the bar)` : '') : ''));
    } finally { syncing = false; refresh(); }
  }

  const STATE = { waiting: 'Waiting', sending: 'Sending…', blocked: 'Held until the change above it is fixed', failed: 'Not saved' };
  async function openPanel() {
    const list = await Offline.outbox.list(), dlg = h('dialog', { class: 'syncpanel' });
    const reopen = async () => { dlg.close(); await refresh(); if ((await Offline.outbox.list()).length || Offline.notes.length) openPanel(); };
    const row = e => h('div', { class: 'syncrow' }, h('b', {}, e.label), h('small', {}, `${STATE[e.state] || e.state} · made ${Offline.fmtTime(e.madeAt)}`),
      e.error ? h('div', { class: 'note err' }, e.error) : '',
      e.state === 'failed' ? h('div', { class: 'actions' },
        h('button', { type: 'button', onclick: async () => { await Offline.outbox.retry(e.id); await reopen(); trigger(); } }, 'Retry'),
        h('button', { type: 'button', class: 'danger', onclick: async () => { if (confirm('Discard this change? It will not be saved.')) { await Offline.outbox.discard(e.id); await reopen(); } } }, 'Discard')) : '');
    dlg.append(h('h3', {}, list.length ? 'Changes waiting to sync' : 'Nothing waiting'),
      ...list.map(row),
      ...(Offline.notes.length ? [h('h4', {}, 'Kept as they were'), ...Offline.notes.map(t => h('p', { class: 'muted' }, t)),
        h('button', { type: 'button', onclick: () => { Offline.notes.length = 0; reopen(); } }, 'Clear')] : []),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'primary', onclick: () => { dlg.close(); trigger(); } }, 'Sync now'),
        h('button', { type: 'button', onclick: () => dlg.close() }, 'Close')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  }

  Offline.on(refresh);
  addEventListener('online', () => { Offline.alive(); trigger(); });
  addEventListener('offline', refresh);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') trigger(); });
  setInterval(() => { if (document.visibilityState === 'visible') trigger(); }, 30000);
  refresh();
  trigger(); // right after logging in or opening the app: send what was waiting
}
// Log out asks first when changes are still waiting: they stay on this phone, under this login, and go out the next time this person logs in.
async function askLogout() {
  const n = await Offline.outbox.pendingCount();
  if (n && !confirm(`${n} change${n === 1 ? ' is' : 's are'} still waiting to sync. Log out anyway? ${n === 1 ? 'It stays' : 'They stay'} on this phone and ${n === 1 ? 'is' : 'are'} sent the next time you log in.`)) return;
  logout();
}
