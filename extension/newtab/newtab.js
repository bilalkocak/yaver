import { loadConfig, byId, accountsFor, originKey, groupsOf, envObject, altPortOf, linksOf } from '../lib/config.js';
import { search } from '../lib/search.js';
import { countByProfile } from '../lib/netstore.js';
import { profileState } from '../lib/status.js';
import { h, send } from '../lib/ui.js';
import { attachPalette } from '../lib/palette.js';
import { createBoot } from './boot.js';

const $ = (s) => document.querySelector(s);

let cfg;
let tabId = null;
let st = { agentOnline: null, processes: [], active: {} };
let ups = {};
let net = {};
let query = { profile: null, account: null, empty: true, matches: [] };
const errors = {};
const busy = {};
let lastSignature = '';

// ---------- eylemler ----------

async function act(p, fn) {
  if (busy[p.id]) return;
  busy[p.id] = true;
  delete errors[p.id];
  render(true);
  try {
    await fn();
  } catch (e) {
    errors[p.id] = e;
  } finally {
    busy[p.id] = false;
    await refresh();
    render(true);
  }
}

let boot;
// Çalışmıyorsa önce başlatır (başlatma ekranıyla), hazır olunca açar / giriş yapar.
const login = (p, accountId) => boot.openOrBoot(p, { accountId });
const start = (p, force = false, altPort = false) => act(p, () => send({ type: 'start', profileId: p.id, force, openWhenReady: false, altPort }));
const stop = (p, id = p.id) => act(p, () => send({ type: 'stop', profileId: id }));
const open = (p) => boot.openOrBoot(p);
const openLogs = (p) => chrome.tabs.create({ url: chrome.runtime.getURL(`logs/logs.html?id=${encodeURIComponent(p.id)}`) });
const openNet = (p) => send({ type: 'openNetwork', profileId: p?.id });

// ---------- veri ----------

async function refresh() {
  try {
    st = await send({ type: 'status' });
  } catch {
    st = { agentOnline: false, processes: [], active: {} };
  }
}

async function refreshSlow() {
  const urls = [...new Set(cfg.profiles.map((p) => p.url))];
  const results = await Promise.all(
    urls.map((url) => send({ type: 'probe', url }).then((r) => [originKey(url), r.up]).catch(() => [originKey(url), null]))
  );
  ups = Object.fromEntries(results);
  try {
    net = await countByProfile();
  } catch {
    net = {};
  }
}

// ---------- çizim ----------

function card(p) {
  const s = profileState(cfg, st, p, ups[originKey(p.url)]);
  const b = !!busy[p.id];
  const canStart = st.agentOnline && p.cwd && p.command;
  const startText = s.live ? '↻ Yeniden başlat' : s.kind === 'other' ? '⇄ Bununla değiştir' : '▶ Başlat';
  const accounts = accountsFor(cfg, p);
  const counts = net[p.id];
  const err = errors[p.id];
  const focused = !query.empty && query.profile?.id === p.id;
  const envCount = Object.keys(envObject(p, cfg)).length;

  return h(
    'article',
    { class: `card ${focused ? 'focus' : ''} ${s.live ? 'live' : ''}`, style: { '--env': p.color || 'var(--muted)' } },
    h(
      'div',
      { class: 'c-head' },
      h('div', { class: 'c-title' }, h('div', { class: 'c-name' }, p.name || p.id), h('div', { class: 'c-url' }, `${(s.url || p.url).replace(/^https?:\/\//, '')} · ${envCount} env`)),
      h('div', { class: 'c-status' }, h('span', { class: `dot ${s.kind === 'starting' ? 'pulse' : ''}`, style: s.color ? { background: s.color } : undefined }), s.live ? (s.kind === 'running' ? 'Çalışıyor' : 'Başlıyor') : s.kind === 'off' ? 'Kapalı' : s.kind === 'unknown' ? '…' : '')
    ),
    s.kind !== 'off' && s.kind !== 'unknown' && !s.live ? h('div', { class: 'c-note' }, s.text) : null,
    h(
      'div',
      { class: 'c-actions' },
      h(
        'button',
        {
          class: 'primary',
          disabled: b || !canStart,
          title: !st.agentOnline ? 'Agent çalışmıyor' : !p.cwd ? 'Klasör seçilmemiş' : p.command,
          onclick: () => start(p),
        },
        startText
      ),
      s.live ? h('button', { class: 'danger', disabled: b, onclick: () => stop(p), title: 'Durdur' }, '■') : null,
      s.kind === 'other' && s.other ? h('button', { class: 'danger', disabled: b, onclick: () => stop(p, s.other.id), title: `“${s.other.name}” kaydını durdur` }, '■') : null,
      (s.kind === 'other' || s.kind === 'external') && altPortOf(p).mode !== 'off'
        ? h('button', { disabled: b || !canStart, onclick: () => start(p, false, true), title: 'Diğeri çalışmaya devam etsin; bu kayıt boştaki ilk portta (örn. 3001) başlasın' }, '+ Ayrı port')
        : null,
      h('button', { disabled: b, onclick: () => open(p), title: 'Bu sekmede aç' }, '↗ Aç')
    ),
    h(
      'div',
      { class: 'c-accounts' },
      accounts.length
        ? accounts.map((a) =>
            h(
              'button',
              {
                class: `acc ${focused && query.account?.id === a.id ? 'match' : ''}`,
                disabled: b || !a.password,
                title: a.password ? `${a.username} ile giriş yap` : `${a.username} · şifre yok`,
                onclick: () => login(p, a.id),
              },
              a.label || a.id
            )
          )
        : h('span', { class: 'none' }, 'Hesap yok')
    ),
    linksOf(p, cfg).length
      ? h('div', { class: 'c-links' }, linksOf(p, cfg).map((l) => h('a', { class: 'lnk', href: l.url, title: l.group ? `${l.url}\n“${l.group}” grubunun ortak linki (Ayarlar → Gruplar)` : l.url }, '↗ ', l.label)))
      : null,
    err
      ? h(
          'div',
          { class: 'error' },
          err.message,
          err.code === 'PORT_BUSY' ? h('button', { class: 'small danger', onclick: () => start(p, true) }, `Port ${err.details?.port}’u kullanan süreci kapat ve başlat`) : null
        )
      : null,
    h(
      'div',
      { class: 'c-foot' },
      h('span', { class: 'net' }, counts ? [`${counts.total} istek`, counts.errors ? [' · ', h('span', { class: 'bad' }, `${counts.errors} hata`)] : ''] : 'kayıt yok'),
      h('span', { class: 'grow' }),
      s.proc ? h('button', { class: 'ghost small', onclick: () => openLogs(p) }, 'Log') : null,
      h('button', { class: 'ghost small', onclick: () => openNet(p) }, 'Network')
    )
  );
}

function render(force = false) {
  const signature = JSON.stringify([st, ups, net, query.profile?.id, query.account?.id, query.matches.map((m) => m.id), Object.keys(errors), busy]);
  if (!force && signature === lastSignature) return;
  lastSignature = signature;

  const agent = $('#agent');
  agent.className = `agent ${st.agentOnline ? 'on' : st.agentOnline === false ? 'off' : ''}`;
  agent.textContent = st.agentOnline ? 'agent bağlı' : st.agentOnline === false ? 'agent kapalı' : '';
  agent.title = st.agentOnline ? '' : 'Terminalde: node agent/yaver-agent.mjs';

  const main = $('#main');
  if (!cfg.profiles.length) {
    main.replaceChildren(h('div', { class: 'empty' }, 'Henüz kayıt yok. ', h('button', { onclick: () => chrome.runtime.openOptionsPage() }, 'Ayarlar’dan ekle')));
    return;
  }
  const visible = query.empty ? cfg.profiles : query.matches;
  if (!visible.length) {
    main.replaceChildren(h('div', { class: 'empty' }, 'Aramayla eşleşen kayıt yok.'));
    return;
  }
  const groups = groupsOf({ profiles: visible });
  main.replaceChildren(
    ...[...groups].map(([name, list]) =>
      h('section', { class: 'group' }, groups.size > 1 || name !== 'Kayıtlar' ? h('h2', {}, name) : null, h('div', { class: 'grid' }, list.map(card)))
    )
  );
}

let palette;

function flash(msg, kind = '') {
  document.querySelectorAll('.flash').forEach((x) => x.remove());
  const el = h('div', { class: `flash ${kind}` }, msg);
  document.body.append(el);
  setTimeout(() => el.remove(), 3500);
}

async function runGlobal(cmd) {
  if (cmd.global === 'ayarlar') return chrome.runtime.openOptionsPage();
  if (cmd.global === 'network') return openNet(null);
  if (cmd.global === 'hepsini-durdur') {
    try {
      const r = await send({ type: 'stopAll' });
      flash(r.stopped ? `${r.stopped} kayıt durduruldu: ${r.names.join(', ')}` : 'Çalışan kayıt yoktu.', r.failed ? 'err' : 'ok');
    } catch (e) {
      flash(e.message, 'err');
    }
    await refresh();
    render(true);
  }
}

function runCommand(cmd) {
  const done = () => {
    $('#q').value = '';
    palette.render();
    applySearch();
  };
  if (cmd.global) return runGlobal(cmd).then(done);
  if (cmd.link) return (location.href = cmd.link);
  const p = cmd.profile;
  if (cmd.account) return login(p, cmd.account.id);
  switch (cmd.action) {
    case 'aç':
      return open(p);
    case 'başlat':
      return start(p).then(done);
    case 'ayrı-port':
      return start(p, false, true).then(done);
    case 'durdur':
      return stop(p).then(done);
    case 'network':
      return openNet(p);
    case 'log':
      return openLogs(p);
  }
}

function applySearch(force = false) {
  if (!force && $('#q').value.startsWith('/')) return; // terminal (palette) yönetiyor
  if (force) {
    query = { profile: null, account: null, empty: true, matches: [] };
    return render(true);
  }
  query = search(cfg, $('#q').value);
  const hint = $('#hint');
  if (query.empty) hint.replaceChildren('terminal: ', h('kbd', {}, '/'), ' ile kayıtlar ve komutlar, ', h('kbd', {}, 'Tab'), ' ile tamamla, ', h('kbd', {}, '↵'), ' ile çalıştır');
  else if (!query.profile) hint.textContent = 'Eşleşen kayıt yok';
  else
    hint.replaceChildren(
      h('span', {}, '↵ ', h('b', {}, query.profile.name), query.account ? [' → ', h('b', {}, query.account.label || query.account.id), ' ile giriş'] : ' (hesap yok)', '  ·  ⇧↵ başlat')
    );
  render(true);
}

// ---------- başlangıç ----------

function tick() {
  const now = new Date();
  $('#time').textContent = now.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  $('#date').textContent = now.toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' });
}

async function init() {
  tick();
  setInterval(tick, 10000);
  cfg = await loadConfig();
  tabId = (await chrome.tabs.getCurrent())?.id ?? null;
  boot = createBoot({
    getCfg: () => cfg,
    getTabId: () => tabId,
    onClose: async () => {
      await refresh();
      render(true);
      $('#q').focus();
    },
  });
  // Popup'tan "çalışmayan kaydı aç" ile gelindiyse: ?boot=<kayıt>&account=<hesap>
  const params = new URLSearchParams(location.search);
  const bootId = params.get('boot');
  if (bootId && byId(cfg.profiles, bootId)) {
    history.replaceState(null, '', location.pathname);
    boot.openOrBoot(byId(cfg.profiles, bootId), { accountId: params.get('account') || undefined });
  }
  await refresh();
  render(true);
  refreshSlow().then(() => render());

  const q = $('#q');
  palette = attachPalette({
    input: q,
    menu: $('#plMenu'),
    hint: $('#hint'),
    getCfg: () => cfg,
    getState: () => st,
    onRun: runCommand,
    onChange: (parsed) => {
      // kartları komut satırına göre süz: ilk adımda eşleşen kayıtlar, sonra seçilen kayıt
      if (!parsed) return applySearch();
      const first = parsed.seg === 0 ? parsed.items.find((x) => x.kind === 'profile') : parsed.resolved[0];
      const matches = parsed.seg === 0 ? parsed.items.filter((x) => x.kind === 'profile').map((x) => x.profile) : first?.profile ? [first.profile] : [];
      if (parsed.seg === 0 && !matches.length) return applySearch(true);
      query = { empty: false, profile: first?.profile || null, account: null, matches };
      render(true);
    },
  });
  q.addEventListener('input', () => applySearch());
  q.addEventListener('keydown', (e) => {
    if (palette.handleKey(e)) return;
    if (e.key === 'Escape') {
      q.value = '';
      applySearch();
      return;
    }
    if (e.key !== 'Enter' || !query.profile) return;
    e.preventDefault();
    if (e.shiftKey) start(query.profile);
    else if (query.account?.password) login(query.profile, query.account.id);
  });
  // Yeni sekmede odak adres çubuğunda olur; sayfaya yazılan ilk tuş aramaya yönlenir.
  document.addEventListener('keydown', (e) => {
    if (document.activeElement === q || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === '/' || e.key.length === 1) {
      q.focus();
      if (e.key === '/' && !q.value) {
        e.preventDefault();
        q.value = '/';
        q.dispatchEvent(new Event('input'));
      }
    }
  });

  $('#options').addEventListener('click', () => chrome.runtime.openOptionsPage());
  $('#network').addEventListener('click', () => openNet(null));

  setInterval(async () => {
    await refresh();
    render();
  }, 2000);
  setInterval(async () => {
    await refreshSlow();
    render();
  }, 5000);
  chrome.storage.onChanged.addListener(async (changes) => {
    if (changes.config) {
      cfg = await loadConfig();
      // terminal modunda (/…) kartlar query'deki kayıt nesnelerinden çizilir; eski config'in nesneleri kalmasın
      const fresh = (p) => (p && cfg.profiles.find((x) => x.id === p.id)) || null;
      query = { ...query, profile: fresh(query.profile), matches: query.matches.map(fresh).filter(Boolean) };
      applySearch();
      render(true); // terminal modunda applySearch erken döner; render'ın imzası da config'i içermez
    }
  });
}

init();
