// "Önce çalıştır, sonra aç" akışı ve başlatma ekranı.
// Kayıt çalışıyorsa doğrudan açılır; değilse agent ile başlatılır, ilerleme (adımlar, süre, canlı log)
// ekranda gösterilir ve uygulama hazır olunca bu sekme uygulamaya yönlendirilir.
import { h, send } from '../lib/ui.js';
import { profileState } from '../lib/status.js';
import { altPortOf } from '../lib/config.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hostOf = (url) => String(url || '').replace(/^https?:\/\//, '');

export function createBoot({ getCfg, getTabId, onClose }) {
  const ov = document.getElementById('boot');
  let session = 0;
  let timer = null;

  const status = () => send({ type: 'status' }).catch(() => ({ agentOnline: false, processes: [], active: {} }));
  const probe = (url) => send({ type: 'probe', url }).then((r) => r.up).catch(() => null);

  function close() {
    session++;
    clearInterval(timer);
    ov.hidden = true;
    ov.replaceChildren();
    onClose?.();
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !ov.hidden) {
      e.stopPropagation();
      close();
    }
  });

  async function finish(p, accountId) {
    if (accountId) await send({ type: 'login', profileId: p.id, accountId, inTabId: getTabId() });
    else await send({ type: 'open', profileId: p.id, inTabId: getTabId() });
  }

  // ---------- ekran ----------

  function frame(p, ...children) {
    clearInterval(timer);
    ov.replaceChildren(
      h(
        'div',
        { class: 'boot-card', style: { '--c': p.color || 'var(--accent)' } },
        h('div', { class: 'boot-bar' }),
        ...children
      )
    );
    ov.hidden = false;
  }

  function head(p, url, extra) {
    return h(
      'div',
      { class: 'boot-head' },
      h('span', { class: 'boot-sw' }),
      h('div', { class: 'boot-title' }, h('b', {}, p.name || p.id), h('small', {}, `${hostOf(url)} · ${p.command || ''}`)),
      extra
    );
  }

  function stepsUi(p, accountLabel) {
    const labels = ['Agent’a başlatma isteği gönderiliyor', 'Uygulama başlıyor', accountLabel ? `Açılıyor ve ${accountLabel} ile giriş yapılıyor` : 'Uygulama açılıyor'];
    const items = labels.map((l) => h('li', { class: 'todo' }, h('span', { class: 'ico' }), h('span', { class: 'txt' }, l)));
    const el = h('ol', { class: 'boot-steps' }, items);
    return {
      el,
      set(i, state, text) {
        items[i].className = state;
        if (text) items[i].querySelector('.txt').textContent = text;
      },
    };
  }

  // ---------- akış ----------

  /** Kayıt çalışıyorsa aç; değilse başlat, ilerlemeyi göster, hazır olunca aç. */
  async function openOrBoot(p, { accountId } = {}) {
    const st = await status();
    const proc = st.processes.find((x) => x.id === p.id);
    if (proc?.status === 'running') return finish(p, accountId);
    if (proc?.status === 'starting') return run(p, { accountId, skipStart: true });
    const s = profileState(getCfg(), st, p, await probe(p.url));
    if (s.kind === 'manual' || s.kind === 'external') return finish(p, accountId);
    if (s.kind === 'other') return askConflict(p, s, { accountId });
    if (!st.agentOnline) {
      return fail(p, p.url, new Error('Agent çalışmıyor, kayıt başlatılamıyor. Terminalde: node agent/yaver-agent.mjs'), null);
    }
    return run(p, { accountId });
  }

  function askConflict(p, s, { accountId }) {
    const canAlt = altPortOf(p).mode !== 'off';
    frame(
      p,
      head(p, p.url),
      h('p', { class: 'boot-msg' }, `Bu portta şu an “${s.other?.name || 'başka bir kayıt'}” çalışıyor. Ne yapalım?`),
      h(
        'div',
        { class: 'boot-acts' },
        h('button', { class: 'primary', onclick: () => run(p, { accountId }) }, `Onu durdur, bunu başlat ve aç`),
        canAlt ? h('button', { onclick: () => run(p, { accountId, alt: true }) }, 'İkisi de çalışsın (ayrı port)') : null,
        h('button', { class: 'ghost', onclick: close }, 'Vazgeç')
      )
    );
    ov.querySelector('.boot-acts .primary')?.focus();
  }

  function fail(p, url, err, retry) {
    frame(
      p,
      head(p, url),
      h('p', { class: 'boot-msg err' }, err.message),
      h(
        'div',
        { class: 'boot-acts' },
        err.code === 'PORT_BUSY' && retry ? h('button', { class: 'primary', onclick: () => retry({ force: true }) }, `Port ${err.details?.port}’u kullanan süreci kapat ve başlat`) : null,
        retry && err.code !== 'PORT_BUSY' ? h('button', { class: 'primary', onclick: () => retry({}) }, 'Tekrar dene') : null,
        h('button', { onclick: () => chrome.tabs.create({ url: chrome.runtime.getURL(`logs/logs.html?id=${encodeURIComponent(p.id)}`) }) }, 'Log’u aç'),
        h('button', { class: 'ghost', onclick: close }, 'Kapat')
      )
    );
  }

  async function run(p, { accountId, skipStart = false, alt = false, force = false } = {}) {
    const my = ++session;
    const account = accountId ? getCfg().accounts.find((a) => a.id === accountId) : null;
    const steps = stepsUi(p, account?.label || account?.username);
    const log = h('pre', { class: 'boot-log' }, '');
    const elapsed = h('span', { class: 'boot-time' }, '0 sn');
    const note = h('p', { class: 'boot-note' });
    let url = p.url;
    const titleSmall = h('small', {}, `${hostOf(url)} · ${p.command || ''}`);

    frame(
      p,
      h('div', { class: 'boot-head' }, h('span', { class: 'boot-sw' }), h('div', { class: 'boot-title' }, h('b', {}, p.name || p.id), titleSmall), elapsed),
      steps.el,
      log,
      note,
      h(
        'div',
        { class: 'boot-acts' },
        h('button', { class: 'ghost', onclick: close, title: 'Uygulama arka planda başlamaya devam eder (Esc)' }, 'Arka planda devam etsin'),
        h('button', { class: 'ghost', onclick: () => chrome.tabs.create({ url: chrome.runtime.getURL(`logs/logs.html?id=${encodeURIComponent(p.id)}`) }) }, 'Tam log')
      )
    );
    const t0 = Date.now();
    timer = setInterval(() => {
      const s = Math.round((Date.now() - t0) / 1000);
      elapsed.textContent = s < 60 ? `${s} sn` : `${Math.floor(s / 60)} dk ${s % 60} sn`;
    }, 500);

    const appendLog = (lines) => {
      if (!lines.length) return;
      const text = lines.map((l) => l.text).join('\n');
      log.textContent = (log.textContent ? log.textContent + '\n' : '') + text;
      const all = log.textContent.split('\n');
      if (all.length > 200) log.textContent = all.slice(-200).join('\n');
      log.scrollTop = log.scrollHeight;
    };

    try {
      if (skipStart) steps.set(0, 'done', 'Zaten başlatılmış');
      else {
        steps.set(0, 'active');
        const r = await send({ type: 'start', profileId: p.id, altPort: alt, force, openWhenReady: false });
        url = r.url || p.url;
        titleSmall.textContent = `${hostOf(url)} · ${p.command || ''}`;
        steps.set(0, 'done', 'Agent başlatma isteğini aldı');
      }
      if (my !== session) return;

      steps.set(1, 'active', `Uygulama başlıyor · ${hostOf(url)} bekleniyor`);
      let since = 0;
      for (;;) {
        await sleep(700);
        if (my !== session) return; // vazgeçildi
        const [stt, lg] = await Promise.all([status(), send({ type: 'logs', profileId: p.id, since }).catch(() => null)]);
        if (lg?.ok) {
          if (lg.reset) log.textContent = '';
          appendLog(lg.lines || []);
          since = lg.next ?? since;
        }
        const proc = stt.processes.find((x) => x.id === p.id);
        if (!proc) throw new Error('Süreç bulunamadı; agent yeniden başlamış olabilir.');
        if (proc.status === 'failed' || proc.status === 'exited') {
          throw new Error(`Uygulama başlarken kapandı${proc.exitCode != null ? ` (çıkış kodu ${proc.exitCode})` : ''}. Aşağıdaki log’a bak.`);
        }
        if (proc.status === 'running') break;
        if (Date.now() - t0 > 3 * 60 * 1000) note.textContent = '3 dakikadır bekleniyor; log’da bir sorun olabilir.';
      }
      steps.set(1, 'done', `Uygulama hazır · ${hostOf(url)}`);
      steps.set(2, 'active');
      await sleep(250);
      if (my !== session) return;
      await finish(p, accountId); // bu sekme uygulamaya yönlenir
    } catch (e) {
      if (my !== session) return;
      clearInterval(timer);
      const failed = [...steps.el.children].findIndex((li) => li.className === 'active');
      if (failed >= 0) steps.set(failed, 'fail');
      note.textContent = '';
      note.className = 'boot-msg err';
      note.textContent = e.message;
      const acts = ov.querySelector('.boot-acts');
      acts.replaceChildren(
        ...[
          e.code === 'PORT_BUSY'
            ? h('button', { class: 'primary', onclick: () => run(p, { accountId, alt, force: true }) }, `Port ${e.details?.port}’u kullanan süreci kapat ve başlat`)
            : h('button', { class: 'primary', onclick: () => run(p, { accountId, alt }) }, 'Tekrar dene'),
          h('button', { onclick: () => chrome.tabs.create({ url: chrome.runtime.getURL(`logs/logs.html?id=${encodeURIComponent(p.id)}`) }) }, 'Tam log'),
          h('button', { class: 'ghost', onclick: close }, 'Kapat'),
        ]
      );
    }
  }

  return { openOrBoot, close, isOpen: () => !ov.hidden };
}
