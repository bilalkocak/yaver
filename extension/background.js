import {
  loadConfig,
  saveConfig,
  EXAMPLE_CONFIG,
  CONFIG_KEY,
  byId,
  profilesForUrl,
  originKey,
  loginSpec,
  runSpec,
  envObject,
  netSettings,
  accountsFor,
  altPortOf,
  portOf,
} from './lib/config.js';
import * as agent from './lib/agent.js';
import { addEntries } from './lib/netstore.js';
import { buildNetItems } from './lib/netlog.js';

const ACTIVE_KEY = 'active'; // originKey → { profileId, source: 'agent' | 'manual', at }
const REC_KEY = 'netRecording';
const PENDING_TTL = 2 * 60 * 1000;
const isLive = (p) => p && (p.status === 'running' || p.status === 'starting');

// ---------- kurulum ----------

// İkon (ve Alt+Y) yaver'i sağdaki side panel'de açar; panel sekmeler arasında açık kalır.
const panelOnClick = () => chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
panelOnClick();
chrome.runtime.onStartup.addListener(panelOnClick);

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  const data = await chrome.storage.local.get(CONFIG_KEY);
  // İlk kurulum ya da eski (tenant/ortam) yapıdaki config → kayıt yapısındaki örnek.
  if (!data[CONFIG_KEY] || !Array.isArray(data[CONFIG_KEY].profiles)) {
    const keep = data[CONFIG_KEY]?.agent;
    const fresh = structuredClone(EXAMPLE_CONFIG);
    if (keep?.token) fresh.agent = { ...fresh.agent, ...keep };
    await saveConfig(fresh);
    await chrome.storage.local.remove(['runs', ACTIVE_KEY, 'popupSel', 'launcherSel']);
  }
  if (reason === 'install') chrome.runtime.openOptionsPage();
});

// ---------- mesajlaşma ----------

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handler = handlers[msg?.type];
  if (!handler) return false;
  Promise.resolve()
    .then(() => handler(msg, sender))
    .then(
      (r) => sendResponse({ ok: true, ...(r || {}) }),
      (e) => sendResponse({ ok: false, error: e?.message || String(e), code: e?.code, details: e?.details })
    );
  return true;
});

const handlers = {
  getContext,
  loginData,
  login,
  start,
  stop,
  stopAll,
  status,
  probe,
  open: openProfile,
  tag,
  untag,
  clearSite: clearActiveSite,
  logs: getLogs,
  netLog,
  getRecording,
  setRecording,
  openNetwork,
  replay,
};

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'open-network') return;
  const cfg = await loadConfig();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const res = tab ? await resolveActive(cfg, tab.url) : null;
  await openNetwork({ profileId: res?.profile?.id });
});

// ---------- hangi adreste hangi kayıt çalışıyor ----------

async function getActive() {
  return (await chrome.storage.local.get(ACTIVE_KEY))[ACTIVE_KEY] || {};
}

async function setActive(key, info) {
  const all = await getActive();
  if (info) all[key] = { ...info, at: Date.now() };
  else delete all[key];
  await chrome.storage.local.set({ [ACTIVE_KEY]: all });
}

let procCache = { at: 0, value: null };

async function agentProcesses(cfg, maxAgeMs = 0) {
  if (maxAgeMs && Date.now() - procCache.at < maxAgeMs) return procCache.value;
  let value;
  try {
    value = (await agent.status(cfg.agent)).processes || [];
  } catch {
    value = null; // agent kapalı
  }
  procCache = { at: Date.now(), value };
  return value;
}

/**
 * Bir adresteki aktif kaydı bulur:
 * 1) agent'ın o portta çalıştırdığı kayıt, 2) elle işaretlenen kayıt,
 * 3) agent kapalıysa son başlatılan (belirsiz), 4) adreste tek kayıt varsa o.
 */
async function resolveActive(cfg, url, procs) {
  const key = originKey(url);
  if (!key) return { candidates: [] };
  if (procs === undefined) procs = await agentProcesses(cfg, 1500);

  // Agent bu portta bir kayıt çalıştırıyorsa o kazanır (kayıt varsayılan portu dışında, örn. 3001'de de olabilir).
  const live = procs?.find((p) => isLive(p) && originKey(p.url) === key);
  const liveProfile = live && byId(cfg.profiles, live.meta?.profileId || live.id);
  const candidates = profilesForUrl(cfg, url);
  if (liveProfile) return { profile: liveProfile, source: 'agent', candidates: candidates.length ? candidates : [liveProfile] };
  if (!candidates.length) {
    // agent kapalıyken, yaver'in farklı portta başlattığı kayıt
    const act = procs === null ? (await getActive())[key] : null;
    const marked = act && byId(cfg.profiles, act.profileId);
    return marked ? { profile: marked, source: 'agent', stale: true, candidates: [marked] } : { candidates };
  }
  const act = (await getActive())[key];
  const marked = act && byId(cfg.profiles, act.profileId);
  if (marked && act.source === 'manual') return { profile: marked, source: 'manual', candidates };
  if (marked && procs === null) return { profile: marked, source: 'agent', stale: true, candidates };
  if (candidates.length === 1) return { profile: candidates[0], source: 'single', candidates };
  return { profile: null, candidates };
}

/** Kaydın şu an çalıştığı adres: agent onu farklı bir portta başlattıysa o, değilse ayarlardaki adres. */
async function effectiveUrl(cfg, profile) {
  const procs = await agentProcesses(cfg, 1500);
  const proc = procs?.find((p) => p.id === profile.id && isLive(p));
  return proc?.url || profile.url;
}

const publicProfile = (p) => p && { id: p.id, name: p.name || p.id, color: p.color || null, group: p.group || null };

// ---------- content script ----------

async function getContext(_msg, sender) {
  const cfg = await loadConfig();
  const url = sender.tab?.url || sender.url;
  const res = await resolveActive(cfg, url);
  if (!res.candidates.length) return { app: false };

  let pendingLogin = null;
  const tabId = sender.tab?.id;
  if (tabId != null) {
    const key = `pending:${tabId}`;
    const pending = (await chrome.storage.session.get(key))[key];
    if (pending) {
      await chrome.storage.session.remove(key);
      const acc = byId(cfg.accounts, pending.accountId);
      const prof = byId(cfg.profiles, pending.profileId);
      if (acc && prof && Date.now() - pending.at < PENDING_TTL && originKey(prof.url) === originKey(url)) {
        pendingLogin = {
          login: loginSpec(prof),
          username: acc.username,
          password: acc.password || '',
          label: acc.label || acc.username,
          vars: { ...envObject(prof, cfg), profile: prof.name || prof.id },
        };
      }
    }
  }

  const netProfile = res.profile || res.candidates[0];
  // Login sayfasındaki hesap paneli için: şifresiz liste (şifre tıklanınca "loginData" ile istenir)
  const seen = new Set();
  const accounts = [];
  for (const prof of res.profile ? [res.profile] : res.candidates) {
    for (const a of accountsFor(cfg, prof)) {
      if (seen.has(a.id)) continue;
      seen.add(a.id);
      accounts.push({ id: a.id, label: a.label || a.username, username: a.username, ready: !!a.password });
    }
  }
  return {
    app: true,
    accounts,
    loginPath: loginSpec(netProfile).path || '/login',
    profile: publicProfile(res.profile),
    candidates: res.candidates.length,
    source: res.source || null,
    stale: !!res.stale,
    ui: cfg.ui,
    network: { enabled: netSettings(cfg, netProfile).enabled && (await isRecording()) },
    pendingLogin,
  };
}

/** Login sayfasındaki panelden seçilen hesabın bilgileri (sadece o sekmenin kaydına uyan hesaplar). */
async function loginData({ accountId }, sender) {
  const cfg = await loadConfig();
  const url = sender.tab?.url || sender.url;
  const res = await resolveActive(cfg, url);
  const profiles = res.profile ? [res.profile] : res.candidates;
  const profile = profiles.find((p) => accountsFor(cfg, p).some((a) => a.id === accountId));
  const acc = byId(cfg.accounts, accountId);
  if (!profile || !acc) throw new Error('Bu hesap bu uygulama için tanımlı değil.');
  if (!acc.password) throw new Error(`"${acc.label || acc.id}" için şifre girilmemiş (Ayarlar → Hesaplar).`);
  return {
    login: loginSpec(profile),
    username: acc.username,
    password: acc.password,
    label: acc.label || acc.username,
    vars: { ...envObject(profile, cfg), profile: profile.name || profile.id },
  };
}

async function refreshAppTabs(key) {
  const tabs = await chrome.tabs.query({});
  for (const t of tabs) {
    if (originKey(t.url) === key) chrome.tabs.sendMessage(t.id, { type: 'yaver:refresh' }).catch(() => {});
  }
}

// ---------- sekmeler ----------

async function findAppTab(url, preferredTabId) {
  const key = originKey(url);
  if (preferredTabId != null) {
    const t = await chrome.tabs.get(preferredTabId).catch(() => null);
    if (t && originKey(t.url) === key) return t;
  }
  const matches = (await chrome.tabs.query({})).filter((t) => originKey(t.url) === key);
  return matches.find((t) => t.active) || matches[0] || null;
}

async function focusTab(tab) {
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
}

function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

async function clearSiteData(origin, tab, what) {
  const kinds = new Set(what || ['localStorage', 'sessionStorage', 'indexedDB', 'cookies']);
  const tabId = tab && originOf(tab.url) === origin ? tab.id : null;
  if (tabId != null && (kinds.has('sessionStorage') || kinds.has('localStorage'))) {
    await chrome.scripting
      .executeScript({
        target: { tabId },
        func: (ss, ls) => {
          try {
            if (ss) sessionStorage.clear();
            if (ls) localStorage.clear();
          } catch {}
        },
        args: [kinds.has('sessionStorage'), kinds.has('localStorage')],
      })
      .catch(() => {});
  }
  await chrome.browsingData.remove(
    { origins: [origin] },
    {
      localStorage: kinds.has('localStorage'),
      indexedDB: kinds.has('indexedDB'),
      cookies: kinds.has('cookies'),
      cacheStorage: kinds.has('cacheStorage'),
      serviceWorkers: kinds.has('serviceWorkers'),
    }
  );
}

function getProfile(cfg, id) {
  const p = byId(cfg.profiles, id);
  if (!p) throw new Error('Kayıt bulunamadı.');
  return p;
}

async function openProfile({ profileId, path, inTabId }) {
  const cfg = await loadConfig();
  const profile = getProfile(cfg, profileId);
  const base = await effectiveUrl(cfg, profile);
  const target = new URL(path || '/', base).href;
  if (inTabId != null) {
    await chrome.tabs.update(inTabId, { url: target, active: true });
    return;
  }
  const tab = await findAppTab(base);
  if (tab) {
    if (path) await chrome.tabs.update(tab.id, { url: target });
    await focusTab(tab);
  } else {
    await chrome.tabs.create({ url: target, active: true });
  }
}

// ---------- otomatik giriş ----------

async function login({ profileId, accountId, tabId, inTabId }) {
  const cfg = await loadConfig();
  const profile = getProfile(cfg, profileId);
  const account = byId(cfg.accounts, accountId);
  if (!account) throw new Error('Hesap bulunamadı.');
  if (!account.password) throw new Error(`"${account.label || account.id}" için şifre girilmemiş (Ayarlar).`);

  const spec = loginSpec(profile);
  const base = await effectiveUrl(cfg, profile);
  const origin = new URL(base).origin;
  const target = new URL(spec.path || '/', base).href;

  let tab = inTabId != null ? await chrome.tabs.get(inTabId).catch(() => null) : await findAppTab(base, tabId);
  await clearSiteData(origin, tab, spec.clear);
  if (!tab) tab = await chrome.tabs.create({ url: 'about:blank', active: true });

  await chrome.storage.session.set({ [`pending:${tab.id}`]: { profileId, accountId, at: Date.now() } });
  await chrome.tabs.update(tab.id, { url: target, active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
}

async function clearActiveSite({ tabId }) {
  const tab = await chrome.tabs.get(tabId);
  await clearSiteData(new URL(tab.url).origin, tab);
  await chrome.tabs.reload(tab.id);
}

// ---------- agent: başlat / durdur ----------

/**
 * altPort: true → varsayılan port doluysa boştaki ilk portta (örn. 3001) başlat; sayı → o portta başlat.
 * Kayıt zaten farklı bir portta çalışıyorsa "yeniden başlat" aynı portu korur.
 */
async function start({ profileId, force, openWhenReady, altPort }) {
  const cfg = await loadConfig();
  const profile = getProfile(cfg, profileId);
  if (!profile.cwd) throw new Error(`"${profile.name}" için klasör seçilmemiş (Ayarlar).`);
  if (!profile.command) throw new Error(`"${profile.name}" için başlatma komutu yok (Ayarlar).`);

  let port = null;
  if (typeof altPort === 'number') port = altPort;
  else if (altPort) {
    if (altPortOf(profile).mode === 'off') throw new Error(`"${profile.name}" için farklı portta başlatma kapalı (Ayarlar → Çalıştırma).`);
    port = (await agent.freePort(cfg.agent, portOf(profile.url) + 1)).port;
  } else {
    const current = (await agentProcesses(cfg))?.find((p) => p.id === profile.id && isLive(p));
    if (current && current.url !== profile.url) port = portOf(current.url);
  }

  const spec = runSpec(profile, { port, cfg });
  await agent.start(cfg.agent, { ...spec, force: !!force });
  procCache.at = 0;
  await setActive(originKey(spec.url), { profileId, source: 'agent' });
  watchStartup(cfg, profile, spec.url, !!openWhenReady);
  return { url: spec.url };
}

async function watchStartup(cfg, profile, url, openWhenReady) {
  const frames = ['·  ', '·· ', '···'];
  for (let i = 0; i < 300; i++) {
    await chrome.action.setBadgeBackgroundColor({ color: profile.color || '#6366f1' });
    await chrome.action.setBadgeText({ text: frames[i % 3] });
    await new Promise((r) => setTimeout(r, 1000));
    const procs = await agentProcesses(cfg);
    const proc = procs?.find((p) => p.id === profile.id);
    if (!proc || proc.status === 'exited' || proc.status === 'failed') {
      await chrome.action.setBadgeBackgroundColor({ color: '#dc2626' });
      await chrome.action.setBadgeText({ text: '!' });
      setTimeout(() => chrome.action.setBadgeText({ text: '' }), 8000);
      return;
    }
    if (proc.status === 'running') {
      await chrome.action.setBadgeText({ text: '' });
      await refreshAppTabs(originKey(url));
      if (openWhenReady) await openProfile({ profileId: profile.id });
      return;
    }
  }
  await chrome.action.setBadgeText({ text: '' });
}

async function stop({ profileId }) {
  const cfg = await loadConfig();
  const profile = getProfile(cfg, profileId);
  const key = originKey(await effectiveUrl(cfg, profile));
  await agent.stop(cfg.agent, profileId);
  procCache.at = 0;
  if ((await getActive())[key]?.profileId === profileId) await setActive(key, null);
  await refreshAppTabs(key);
}

/** yaver'in başlattığı (çalışan ya da başlamakta olan) tüm uygulamaları durdurur. */
async function stopAll() {
  const cfg = await loadConfig();
  const procs = (await agent.status(cfg.agent)).processes || [];
  const live = procs.filter(isLive);
  const results = await Promise.allSettled(live.map((p) => agent.stop(cfg.agent, p.id)));
  procCache.at = 0;
  const active = await getActive();
  const keys = new Set(live.map((p) => originKey(p.url)));
  for (const k of keys) if (active[k]?.source === 'agent') delete active[k];
  await chrome.storage.local.set({ [ACTIVE_KEY]: active });
  for (const k of keys) await refreshAppTabs(k);
  const failed = results.filter((r) => r.status === 'rejected').length;
  return {
    stopped: live.length - failed,
    failed,
    names: live.map((p) => byId(cfg.profiles, p.meta?.profileId || p.id)?.name || p.id),
  };
}

async function status() {
  const cfg = await loadConfig();
  const active = await getActive();
  try {
    const s = await agent.status(cfg.agent);
    return { agentOnline: true, processes: s.processes || [], active };
  } catch (e) {
    return { agentOnline: false, agentError: e.message, agentCode: e.code, processes: [], active };
  }
}

async function probe({ profileId, url }) {
  let target = url;
  if (!target) {
    const cfg = await loadConfig();
    target = byId(cfg.profiles, profileId)?.url;
  }
  if (!target) return { up: false };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 1500);
  try {
    await fetch(target, { mode: 'no-cors', cache: 'no-store', signal: ctrl.signal });
    return { up: true };
  } catch {
    return { up: false };
  } finally {
    clearTimeout(timer);
  }
}

/** yaver dışında başlatılmış bir sunucuyu "bu kayıt çalışıyor" diye işaretle. */
async function tag({ profileId }) {
  const cfg = await loadConfig();
  const key = originKey(getProfile(cfg, profileId).url);
  await setActive(key, { profileId, source: 'manual' });
  await refreshAppTabs(key);
}

async function untag({ profileId }) {
  const cfg = await loadConfig();
  const key = originKey(getProfile(cfg, profileId).url);
  await setActive(key, null);
  await refreshAppTabs(key);
}

async function getLogs({ profileId, since }) {
  const cfg = await loadConfig();
  return agent.logs(cfg.agent, profileId, since || 0);
}

// ---------- network kayıtları ----------

async function isRecording() {
  return (await chrome.storage.local.get(REC_KEY))[REC_KEY] !== false;
}

async function getRecording() {
  return { recording: await isRecording() };
}

async function setRecording({ recording }) {
  await chrome.storage.local.set({ [REC_KEY]: !!recording });
  const cfg = await loadConfig();
  const keys = new Set(cfg.profiles.map((p) => originKey(p.url)));
  for (const k of keys) await refreshAppTabs(k);
  return { recording: !!recording };
}

async function netLog({ entries }, sender) {
  if (!Array.isArray(entries) || !entries.length) return;
  if (!(await isRecording())) return;
  const cfg = await loadConfig();
  const url = sender.tab?.url || sender.url;
  const res = await resolveActive(cfg, url, await agentProcesses(cfg, 3000));
  if (!res.candidates.length) return;
  const settings = netSettings(cfg, res.profile || res.candidates[0]);
  if (!settings.enabled) return;
  const items = buildNetItems(entries, {
    profileId: res.profile?.id || null,
    appKey: originKey(url),
    settings,
    tabId: sender.tab?.id ?? null,
  });
  await addEntries(items, settings.maxEntries || 2000);
}

/**
 * Kaydedilmiş bir isteği (düzenlenmiş haliyle) uygulamanın kendi sekmesinden tekrar gönderir.
 * Sayfanın içinden gönderildiği için cookie, CORS ve origin davranışı uygulamanınkiyle aynıdır;
 * net-hook da bu isteği yakalayıp listeye ekler.
 */
async function replay({ appKey, tabId, request }) {
  if (!request?.url) throw new Error('URL boş.');
  let tab = tabId != null ? await chrome.tabs.get(tabId).catch(() => null) : null;
  if (!tab || originKey(tab.url) !== appKey) {
    tab = (await chrome.tabs.query({})).find((t) => originKey(t.url) === appKey) || null;
  }
  if (!tab) throw new Error(`Uygulamanın açık bir sekmesi yok (${appKey}). Önce uygulamayı aç, sonra tekrar dene.`);

  const [res] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    world: 'MAIN',
    args: [request],
    func: async (req) => {
      const t0 = performance.now();
      try {
        const r = await fetch(req.url, {
          method: req.method,
          headers: req.headers || {},
          body: req.body === undefined ? undefined : req.body,
        });
        const text = await r.text();
        const max = 512 * 1024;
        const headers = {};
        r.headers.forEach((v, k) => (headers[k] = v));
        return {
          status: r.status,
          statusText: r.statusText,
          headers,
          body: text.slice(0, max),
          truncated: text.length > max,
          duration: Math.round(performance.now() - t0),
        };
      } catch (e) {
        return { status: 0, error: `İstek gönderilemedi: ${e?.message || e} (CORS ya da ağ hatası olabilir)`, duration: Math.round(performance.now() - t0) };
      }
    },
  });
  if (!res?.result) throw new Error('Sekmede çalıştırılamadı.');
  return res.result;
}

async function openNetwork({ profileId, seq } = {}) {
  const base = chrome.runtime.getURL('network/network.html');
  const params = new URLSearchParams();
  if (profileId) params.set('profile', profileId);
  if (seq) params.set('seq', String(seq));
  const url = params.toString() ? `${base}?${params}` : base;
  const [existing] = await chrome.tabs.query({ url: base + '*' });
  if (existing) {
    await chrome.tabs.update(existing.id, { url, active: true });
    await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url, active: true });
  }
}
