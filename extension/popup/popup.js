import { loadConfig, byId, accountsFor, profilesForUrl, originKey, groupsOf, envObject, altPortOf, linksOf } from '../lib/config.js';
import { search } from '../lib/search.js';
import { profileState, isLive } from '../lib/status.js';
import { h, send, copyText, formatTime } from '../lib/ui.js';
import { listSince, getBody } from '../lib/netstore.js';
import { isError, statusClass, parseMaybeJson, prettyText, toCurl } from '../lib/nethelpers.js';
import { jsonTree } from '../network/jsontree.js';
import { attachPalette } from '../lib/palette.js';

const SEL_KEY = 'popupSel';
const OPEN_KEY = 'openWhenReady';
const MODE_KEY = 'popupMode';
const $ = (s) => document.querySelector(s);

let cfg;
let selId = null;
let activeTab = null;
let st = { agentOnline: null, processes: [], active: {} };
const ups = {}; // originKey → bool
let openWhenReady = true;
let query = { profile: null, account: null, empty: true, matches: [] };
let lastError = null;
let busy = false;
let mode = 'profiles'; // 'profiles' | 'network'
let profileQueryText = '';
const net = { entries: [], lastSeq: 0, scope: 'profile', errorsOnly: false, q: '', openSeq: null, detailEl: null };

const selected = () => byId(cfg.profiles, selId);

// ---------- veri ----------

async function refreshStatus() {
  try {
    st = await send({ type: 'status' });
  } catch {
    st = { agentOnline: false, processes: [], active: {} };
  }
}

async function probeAll() {
  const urls = [...new Set(cfg.profiles.map((p) => p.url))];
  await Promise.all(
    urls.map((url) =>
      send({ type: 'probe', url })
        .then((r) => (ups[originKey(url)] = r.up))
        .catch(() => {})
    )
  );
  render();
}

function select(id) {
  selId = id;
  lastError = null;
  chrome.storage.local.set({ [SEL_KEY]: id });
  render();
}

async function act(fn) {
  if (busy) return;
  busy = true;
  lastError = null;
  render();
  try {
    await fn();
  } catch (e) {
    lastError = e;
  } finally {
    busy = false;
    await refreshStatus();
    render();
  }
}

// ---------- eylemler ----------

/** Kayıt şu an açılabilir mi (çalışıyor ya da adresi zaten cevap veriyor)? Değilse başlatma ekranı gerekir. */
function isReachable(p) {
  const s = profileState(cfg, st, p, ups[originKey(p.url)]);
  return s.kind === 'running' || s.kind === 'manual' || s.kind === 'external';
}

/** Çalışmayan kaydı yeni sekmede başlatma ekranıyla aç; hazır olunca o sekme uygulamaya geçer. */
function bootInTab(accountId) {
  const q = new URLSearchParams({ boot: selId });
  if (accountId) q.set('account', accountId);
  chrome.tabs.create({ url: chrome.runtime.getURL(`newtab/newtab.html?${q}`) });
}

const doLogin = (accountId) => {
  if (!isReachable(selected())) return bootInTab(accountId);
  return act(async () => {
    await send({ type: 'login', profileId: selId, accountId, tabId: activeTab?.id });
  });
};
const doStart = (force = false, altPort = false) => act(() => send({ type: 'start', profileId: selId, force, openWhenReady, altPort }));
const doStop = (id = selId) => act(() => send({ type: 'stop', profileId: id }));
const doOpen = () => (isReachable(selected()) ? act(() => send({ type: 'open', profileId: selId })) : bootInTab());
const doTag = () => act(() => send({ type: 'tag', profileId: selId }));
const doUntag = () => act(() => send({ type: 'untag', profileId: selId }));
const openLogs = (id) => chrome.tabs.create({ url: chrome.runtime.getURL(`logs/logs.html?id=${encodeURIComponent(id)}`) });

// ---------- çizim ----------

function listView() {
  const visible = query.empty ? cfg.profiles : query.matches;
  if (!visible.length) return [h('div', { class: 'empty', style: { padding: '8px' } }, 'Eşleşen kayıt yok.')];
  const groups = groupsOf({ profiles: visible });
  const out = [];
  for (const [name, list] of groups) {
    if (groups.size > 1 || name !== 'Kayıtlar') out.push(h('div', { class: 'g' }, name));
    for (const p of list) {
      const s = profileState(cfg, st, p, ups[originKey(p.url)]);
      out.push(
        h(
          'button',
          { class: `item ${p.id === selId ? 'sel' : ''}`, onclick: () => select(p.id), 'data-id': p.id },
          h('span', { class: 'sw', style: { background: p.color || 'var(--muted)' } }),
          h('span', { class: 'nm', title: p.name }, p.name || p.id),
          s.live || s.kind === 'manual' ? h('span', { class: 'st', style: { '--st': s.color } }, s.kind === 'starting' ? 'başlıyor' : 'açık') : null
        )
      );
    }
  }
  return out;
}

function detailView(p) {
  const s = profileState(cfg, st, p, ups[originKey(p.url)]);
  const buttons = [];
  if (s.live) buttons.push(h('button', { class: 'small danger', onclick: () => doStop(), disabled: busy }, 'Durdur'));
  if (s.kind === 'other' && s.other) buttons.push(h('button', { class: 'small danger', onclick: () => doStop(s.other.id), disabled: busy }, 'Onu durdur'));
  if (s.kind === 'manual') buttons.push(h('button', { class: 'small', onclick: doUntag, disabled: busy }, 'İşareti kaldır'));
  if (s.kind === 'external')
    buttons.push(h('button', { class: 'small', onclick: doTag, disabled: busy, title: 'Bant ve network kayıtları bu kaydın adını göstersin' }, 'Bu kayıt olarak işaretle'));
  if (s.proc) buttons.push(h('button', { class: 'small', onclick: () => openLogs(p.id) }, 'Log'));

  const startText = s.live ? '↻ Yeniden başlat' : s.kind === 'other' ? '⇄ Bu kayıtla değiştir' : '▶ Başlat';
  const canStart = st.agentOnline && p.cwd && p.command;
  const envCount = Object.keys(envObject(p, cfg)).length;
  const accounts = accountsFor(cfg, p);

  return [
    lastError
      ? h(
          'div',
          { class: 'error' },
          h('div', {}, lastError.message),
          lastError.code === 'PORT_BUSY'
            ? h('button', { class: 'small danger', onclick: () => doStart(true) }, `Port ${lastError.details?.port}’u kullanan süreci kapat ve başlat`)
            : null
        )
      : null,
    h(
      'div',
      { class: 'card' },
      h('div', { class: 'title' }, h('b', {}, p.name || p.id), h('span', { class: 'url' }, (s.url || p.url).replace(/^https?:\/\//, ''))),
      h(
        'div',
        { class: 'status' },
        h('span', { class: `dot ${s.kind === 'starting' ? 'pulse' : ''}`, style: s.color ? { background: s.color } : undefined }),
        h('span', { class: 'text' }, s.text),
        buttons
      ),
      h(
        'div',
        { class: 'actions' },
        h(
          'button',
          {
            class: 'primary',
            onclick: () => doStart(false),
            disabled: busy || !canStart,
            title: !st.agentOnline ? 'Agent çalışmıyor' : !p.cwd ? 'Ayarlar’da klasör seçilmemiş' : 'Shift+Enter',
          },
          startText
        ),
        (s.kind === 'other' || s.kind === 'external') && altPortOf(p).mode !== 'off'
          ? h('button', { onclick: () => doStart(false, true), disabled: busy || !canStart, title: 'Diğeri çalışmaya devam etsin; bu kayıt boştaki ilk portta (örn. 3001) başlasın' }, '+ Ayrı portta')
          : null,
        h('button', { onclick: doOpen, disabled: busy }, '↗ Aç')
      ),
      h(
        'label',
        { class: 'check' },
        h('input', {
          type: 'checkbox',
          checked: openWhenReady,
          onchange: (e) => {
            openWhenReady = e.target.checked;
            chrome.storage.local.set({ [OPEN_KEY]: openWhenReady });
          },
        }),
        'Hazır olunca sekmeyi aç'
      ),
      h('div', { class: 'meta' }, `${p.command || '(komut yok)'} · ${envCount} env`),
      linksOf(p, cfg).length
        ? h(
            'div',
            { class: 'links' },
            linksOf(p, cfg).map((l) =>
              h('button', { class: 'small link-btn', title: l.group ? `${l.url}\n“${l.group}” grubunun ortak linki` : l.url, onclick: () => chrome.tabs.create({ url: l.url }) }, '↗ ', l.label)
            )
          )
        : null,
      st.agentOnline === false ? h('div', { class: 'meta' }, 'Agent kapalı → node agent/yaver-agent.mjs') : null
    ),
    h('div', { class: 'section-title' }, 'Hesaplar'),
    h(
      'div',
      { class: 'accounts' },
      accounts.length
        ? accounts.map((a) =>
            h(
              'div',
              { class: `account ${a.id === query.account?.id && !query.empty ? 'match' : ''}` },
              h('div', { class: 'who' }, h('div', { class: 'label' }, a.label || a.id), h('div', { class: 'user' }, a.password ? a.username : `${a.username} · şifre yok`)),
              h('button', { class: 'small primary', onclick: () => doLogin(a.id), disabled: busy || !a.password }, 'Giriş')
            )
          )
        : h('div', { class: 'empty' }, 'Bu kayıt için hesap yok. Ayarlar → Hesaplar.')
    ),
  ];
}

function render() {
  const dot = $('#agentDot');
  dot.className = `agent-dot ${st.agentOnline ? 'on' : st.agentOnline === false ? 'off' : ''}`;
  dot.title = st.agentOnline ? 'Agent bağlı' : st.agentError || 'Agent kapalı';

  const list = $('#list');
  const scroll = list.scrollTop;
  list.replaceChildren(...listView());
  list.scrollTop = scroll;

  const main = $('#main');
  if (!cfg.profiles.length) {
    list.hidden = true;
    main.replaceChildren(h('div', { class: 'empty' }, 'Henüz kayıt yok. ', h('button', { class: 'small', onclick: () => chrome.runtime.openOptionsPage() }, 'Ayarlar’dan ekle')));
    return;
  }
  const p = selected();
  main.replaceChildren(...(p ? detailView(p) : [h('div', { class: 'empty' }, 'Bir kayıt seç.')]).filter(Boolean));

  const hint = $('#hint');
  if (palette?.isOn()) {
    hint.hidden = false; // ipucunu komut satırı yazıyor
  } else if (!query.empty) {
    hint.hidden = false;
    hint.replaceChildren(
      h(
        'span',
        {},
        query.profile ? ['↵ ', h('b', {}, query.account?.label || 'hesap yok'), ' ile giriş · ⇧↵ ', h('b', {}, query.profile.name), ' başlat'] : 'Eşleşen kayıt yok'
      )
    );
  } else hint.hidden = true;
  if (mode === 'network') hint.hidden = true;
  updateNetBadge();
}

// ---------- komut satırı ----------

let palette = null;

async function runCommand(cmd) {
  if (cmd.global === 'ayarlar') return chrome.runtime.openOptionsPage();
  if (cmd.global === 'network') return send({ type: 'openNetwork' });
  if (cmd.global === 'hepsini-durdur') {
    try {
      const r = await send({ type: 'stopAll' });
      toast(r.stopped ? `${r.stopped} kayıt durduruldu` : 'Çalışan kayıt yoktu');
    } catch (e) {
      toast(e.message);
    }
    $('#search').value = '';
    profileQueryText = '';
    palette.render();
    await refreshStatus();
    return render();
  }
  if (cmd.link) return chrome.tabs.create({ url: cmd.link });
  selId = cmd.profile.id;
  chrome.storage.local.set({ [SEL_KEY]: selId });
  if (cmd.account) return doLogin(cmd.account.id);
  switch (cmd.action) {
    case 'aç':
      return doOpen();
    case 'başlat':
      return doStart(false);
    case 'ayrı-port':
      return doStart(false, true);
    case 'durdur':
      return doStop();
    case 'network':
      return send({ type: 'openNetwork', profileId: selId });
    case 'log':
      return openLogs(selId);
  }
}

// ---------- network sekmesi ----------

function toast(msg) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const t = h('div', { class: 'toast' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 1400);
}

async function pollNet() {
  try {
    const news = await listSince(net.lastSeq);
    if (!news.length) return;
    net.entries.push(...news);
    net.lastSeq = news[news.length - 1].seq;
    if (net.entries.length > 1500) net.entries = net.entries.slice(-1500);
    updateNetBadge();
    if (mode === 'network') renderNet();
  } catch {}
}

/** Seçili kaydın son 15 dakikadaki hatalı istek sayısı (sekme rozetinde). */
function updateNetBadge() {
  const since = Date.now() - 15 * 60 * 1000;
  const n = net.entries.filter((e) => e.profileId === selId && e.t >= since && isError(e)).length;
  const b = $('#netBadge');
  b.hidden = !n;
  b.textContent = n > 99 ? '99+' : String(n);
  b.title = `${n} hatalı istek (son 15 dk)`;
}

function netVisible() {
  const q = net.q.toLocaleLowerCase('tr').trim();
  return net.entries
    .filter(
      (e) =>
        (net.scope === 'all' || e.profileId === selId) &&
        (!net.errorsOnly || isError(e)) &&
        (!q || q.split(/\s+/).every((t) => `${e.method} ${e.status} ${e.url}`.toLocaleLowerCase('tr').includes(t)))
    )
    .slice(-150)
    .reverse();
}

const openFull = (seq) =>
  send({ type: 'openNetwork', profileId: net.scope === 'profile' ? selId : undefined, seq });

function bodyNode(text) {
  if (text === null || text === undefined || text === '') return h('pre', { class: 'muted' }, '(boş)');
  const json = parseMaybeJson(text);
  if (json && typeof json === 'object' && json.__formData) {
    return h('pre', {}, Object.entries(json.__formData).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`).join('\n'));
  }
  if (json !== null && typeof json === 'object') return jsonTree(json);
  return h('pre', {}, json !== undefined ? JSON.stringify(json) : text);
}

async function fillDetail(e, el) {
  const body = await getBody(e.seq);
  const copyBtn = (label, getText, done) =>
    h('button', { class: 'small', onclick: async (ev) => (ev.stopPropagation(), (await copyText(getText())) && toast(done)) }, label);
  el.replaceChildren(
    ...[
      h('div', { class: 'url' }, h('span', {}, e.url), copyBtn('Kopyala', () => e.url, 'URL kopyalandı')),
      e.error ? h('div', { class: 'errbox' }, e.error) : null,
      h(
        'div',
        { class: 'acts' },
        h('button', { class: 'small primary', onclick: () => openFull(e.seq), title: 'Büyük network sayfasında aç; orada düzenleyip tekrar gönderebilirsin' }, 'Tam ekranda aç ↗'),
        copyBtn('cURL kopyala', () => toCurl(e, body), 'cURL kopyalandı')
      ),
      body.reqBody
        ? [h('div', { class: 'lbl' }, 'İstek gövdesi', h('span', { class: 'grow' }), copyBtn('Kopyala', () => prettyText(body.reqBody), 'Kopyalandı')), h('div', { class: 'box' }, bodyNode(body.reqBody))]
        : null,
      h('div', { class: 'lbl' }, `Yanıt · ${e.status || 'hata'}`, h('span', { class: 'grow' }), copyBtn('Kopyala', () => prettyText(body.resBody), 'Kopyalandı')),
      h('div', { class: 'box' }, bodyNode(body.resBody)),
      body.resTrunc ? h('div', { class: 'muted', style: { fontSize: '11px' } }, 'Yanıt kısaltıldı.') : null,
    ]
      .flat()
      .filter(Boolean)
  );
}

function toggleOpen(e) {
  if (net.openSeq === e.seq) {
    net.openSeq = null;
    net.detailEl = null;
  } else {
    net.openSeq = e.seq;
    net.detailEl = h('div', { class: 'ndet' }, h('span', { class: 'muted' }, 'Yükleniyor…'));
    fillDetail(e, net.detailEl);
  }
  renderNet();
}

function renderNet() {
  const el = $('#net');
  const p = selected();
  const rows = netVisible();
  const short = p ? (p.name || p.id).split('·').pop().trim() : 'Bu kayıt';
  const set = (patch) => {
    Object.assign(net, patch);
    renderNet();
  };

  const bar = h(
    'div',
    { class: 'net-bar' },
    h('button', { class: `chip ${net.scope === 'profile' ? 'on' : ''}`, title: p?.name, onclick: () => set({ scope: 'profile' }) }, short),
    h('button', { class: `chip ${net.scope === 'all' ? 'on' : ''}`, onclick: () => set({ scope: 'all' }) }, 'Tüm kayıtlar'),
    h('button', { class: `chip err ${net.errorsOnly ? 'on' : ''}`, onclick: () => set({ errorsOnly: !net.errorsOnly }) }, 'Hatalar'),
    h('span', { class: 'count' }, `${rows.length} istek`),
    h('button', { class: 'small', onclick: () => openFull(), title: 'Büyük network sayfası (Alt+Shift+Y)' }, 'Tam ekran ↗')
  );

  const old = el.querySelector('.net-list');
  const top = old?.scrollTop || 0;
  const list = h('div', { class: 'net-list' });
  if (!rows.length) {
    list.append(
      h(
        'div',
        { class: 'empty' },
        net.entries.length ? 'Bu filtreyle istek yok.' : 'Henüz kayıtlı istek yok. Bir kaydın uygulamasını açıp gezindiğinde API istekleri burada görünür.'
      )
    );
  }
  for (const e of rows) {
    const open = net.openSeq === e.seq;
    list.append(
      h(
        'div',
        { class: `nrow ${isError(e) ? 'err' : ''} ${open ? 'open' : ''}`, title: e.url, onclick: () => toggleOpen(e) },
        h('span', { class: 't' }, formatTime(e.t).slice(0, 8)),
        h('span', { class: `m m-${e.method}` }, e.method),
        h('span', { class: `s ${statusClass(e.status)}` }, e.status || 'ERR'),
        h('span', { class: 'p' }, e.path),
        h('span', { class: 'd' }, e.duration != null ? `${e.duration}ms` : '–')
      )
    );
    if (open && net.detailEl) list.append(net.detailEl);
  }
  el.replaceChildren(bar, list);
  list.scrollTop = top;
}

function setMode(next) {
  mode = next;
  chrome.storage.local.set({ [MODE_KEY]: mode });
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  const isNet = mode === 'network';
  $('#list').hidden = isNet || !cfg.profiles.length;
  $('#main').hidden = isNet;
  $('#net').hidden = !isNet;
  $('#hint').hidden = isNet || query.empty;
  const input = $('#search');
  input.placeholder = isNet ? 'URL, metot ya da durum kodunda ara…' : 'terminal: / komut  ·  ya da ara';
  input.value = isNet ? net.q : profileQueryText;
  if (isNet) renderNet();
  else render();
  input.focus();
}

// ---------- aktif sekme ----------

/** Aktif sekme bir kayda aitse onu seçer; seçtiyse true döner. */
function selectForTab() {
  const candidates = activeTab ? profilesForUrl(cfg, activeTab.url) : [];
  if (!candidates.length) return false;
  const key = originKey(activeTab.url);
  const live = st.processes.find((x) => isLive(x) && originKey(x.url) === key);
  const marked = st.active?.[key];
  selId = (live && (live.meta?.profileId || live.id)) || (marked?.source === 'manual' && marked.profileId) || candidates[0].id;
  return true;
}

function updateClearSite() {
  $('#clearSite').hidden = !(activeTab?.url && /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(activeTab.url));
}

/** Side panel sekmeler arasında açık kaldığı için, pencerenin aktif sekmesi değişince seçimi ona göre günceller. */
async function followActiveTab() {
  if (!chrome.tabs.onActivated) return; // dev harness
  const winId = (await chrome.windows?.getCurrent?.())?.id;
  const sync = async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const changed = originKey(tab?.url) !== originKey(activeTab?.url);
    activeTab = tab || null;
    updateClearSite();
    // Kullanıcı terminalde yazarken seçimi değiştirme
    if (!changed || !query.empty || palette?.isOn() || $('#search').value) return;
    const prev = selId;
    if (selectForTab() && selId !== prev) {
      lastError = null;
      if (mode === 'network') renderNet();
      render();
      document.querySelector('.item.sel')?.scrollIntoView({ block: 'nearest' });
    }
  };
  chrome.tabs.onActivated.addListener((info) => (winId == null || info.windowId === winId) && sync());
  chrome.tabs.onUpdated.addListener((_id, change, tab) => change.url && tab.active && (winId == null || tab.windowId === winId) && sync());
}

// ---------- başlangıç ----------

async function init() {
  cfg = await loadConfig();
  [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const stored = await chrome.storage.local.get([SEL_KEY, OPEN_KEY, MODE_KEY]);
  openWhenReady = stored[OPEN_KEY] !== false;
  await refreshStatus();

  if (!selectForTab()) selId = byId(cfg.profiles, stored[SEL_KEY]) ? stored[SEL_KEY] : cfg.profiles[0]?.id;
  updateClearSite();
  render();
  followActiveTab();
  requestAnimationFrame(() => document.querySelector('.item.sel')?.scrollIntoView({ block: 'nearest' }));
  probeAll();

  const input = $('#search');
  palette = attachPalette({
    input,
    menu: $('#plMenu'),
    hint: $('#hint'),
    getCfg: () => cfg,
    getState: () => st,
    enabled: () => mode === 'profiles',
    onRun: runCommand,
    onChange: (parsed) => {
      if (!parsed) return;
      const pick = parsed.seg === 0 ? parsed.items.find((x) => x.kind === 'profile') : parsed.resolved[0];
      if (pick?.profile && pick.profile.id !== selId) {
        selId = pick.profile.id;
        lastError = null;
        render();
      }
    },
  });
  input.addEventListener('input', () => {
    if (palette.isOn()) {
      profileQueryText = input.value;
      return;
    }
    if (mode === 'network') {
      net.q = input.value;
      renderNet();
      return;
    }
    profileQueryText = input.value;
    query = search(cfg, input.value, { preferId: selId });
    if (query.profile) selId = query.profile.id;
    lastError = null;
    render();
  });
  input.addEventListener('keydown', (e) => {
    if (palette.handleKey(e)) return;
    if (mode === 'network') return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const ids = [...document.querySelectorAll('.item')].map((b) => b.dataset.id);
      const i = ids.indexOf(selId);
      const next = ids[Math.max(0, Math.min(ids.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (next) select(next);
      document.querySelector('.item.sel')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (e.key !== 'Enter' || !selected()) return;
    e.preventDefault();
    if (e.shiftKey) return doStart(false);
    const acc = (!query.empty && query.account) || accountsFor(cfg, selected())[0];
    if (acc?.password) doLogin(acc.id);
  });
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  await pollNet();
  setMode(stored[MODE_KEY] === 'network' ? 'network' : 'profiles');
  setInterval(pollNet, 1000);

  $('#openOptions').addEventListener('click', () => chrome.runtime.openOptionsPage());
  $('#clearSite').addEventListener('click', () => act(() => send({ type: 'clearSite', tabId: activeTab.id })));

  setInterval(async () => {
    if (busy) return;
    await refreshStatus();
    if (mode === 'profiles') render();
  }, 1500);
  setInterval(probeAll, 4000);
}

init();
