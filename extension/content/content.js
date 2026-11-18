// yaver content script: ortam bandı + bekleyen otomatik girişi uygular.
(() => {
  if (window.top !== window) return;
  if (window.__yaverLoaded) return;
  window.__yaverLoaded = true;

  const send = (msg) =>
    new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (r) => {
          void chrome.runtime.lastError;
          resolve(r);
        });
      } catch {
        resolve(null);
      }
    });

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let titleObserver = null;
  let titlePrefix = '';

  // ---------------- network köprüsü (net-hook.js → background) ----------------
  const netQueue = [];
  let netMode = 'pending'; // pending | on | off

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.__yaverNet !== 1 || netMode === 'off') return;
    netQueue.push(e.data.entry);
    if (netQueue.length > 500) netQueue.shift();
  });

  setInterval(() => {
    if (netMode !== 'on' || !netQueue.length) return;
    send({ type: 'netLog', entries: netQueue.splice(0, 50) });
  }, 700);

  function setNetMode(on) {
    netMode = on ? 'on' : 'off';
    if (!on) netQueue.length = 0;
    window.postMessage({ __yaverNetCtl: !!on }, location.origin);
  }

  let lastCtx = null;
  let loginBusy = false;

  async function init() {
    const ctx = await send({ type: 'getContext' });
    setNetMode(!!(ctx?.ok && ctx.app && ctx.network?.enabled));
    if (!ctx?.ok || !ctx.app) {
      lastCtx = null;
      removeUi();
      return;
    }
    lastCtx = ctx;
    renderUi(ctx);
    if (ctx.pendingLogin) runLogin(ctx.pendingLogin);
    updateLoginPanel();
  }

  async function runLogin(data) {
    loginBusy = true;
    updateLoginPanel();
    try {
      await doLogin(data);
    } finally {
      // Gönderimden sonra sayfa değişmezse (hatalı şifre gibi) panel tekrar görünsün
      setTimeout(() => {
        loginBusy = false;
        updateLoginPanel();
      }, 2500);
    }
  }

  // ---------------- login sayfasında hesap paneli ----------------

  const LP_OFF_KEY = 'yaver:lp-off';
  const lpDismissed = () => {
    try {
      return sessionStorage.getItem(LP_OFF_KEY) === location.pathname;
    } catch {
      return false;
    }
  };

  function updateLoginPanel() {
    const accounts = lastCtx?.accounts || [];
    const show = accounts.length && !loginBusy && !lpDismissed() && !!query('input[type=password]');
    if (!show) {
      root?.querySelector('.lp')?.remove();
      return;
    }
    const r = ensureRoot();
    if (r.querySelector('.lp')) return;
    const panel = document.createElement('div');
    panel.className = 'lp';
    const head = document.createElement('div');
    head.className = 'lp-head';
    head.innerHTML = '<span>yaver · hesapla giriş yap</span>';
    const close = document.createElement('button');
    close.className = 'lp-x';
    close.title = 'Bu sayfada gizle';
    close.textContent = '×';
    close.addEventListener('click', () => {
      try {
        sessionStorage.setItem(LP_OFF_KEY, location.pathname);
      } catch {}
      panel.remove();
    });
    head.appendChild(close);
    panel.appendChild(head);
    for (const a of accounts) {
      const btn = document.createElement('button');
      btn.className = 'lp-acc';
      btn.disabled = !a.ready;
      btn.title = a.ready ? `${a.username} ile giriş yap` : 'Şifre girilmemiş (Ayarlar → Hesaplar)';
      const label = document.createElement('b');
      label.textContent = a.label;
      const user = document.createElement('small');
      user.textContent = a.ready ? a.username : `${a.username} · şifre yok`;
      btn.append(label, user);
      btn.addEventListener('click', async () => {
        const data = await send({ type: 'loginData', accountId: a.id });
        if (!data?.ok) return toast(data?.error || 'Hesap bilgisi alınamadı', 'error');
        runLogin(data);
      });
      panel.appendChild(btn);
    }
    r.appendChild(panel);
  }

  // SPA'larda login formu sonradan gelir / gider: hafif bir kontrol yeterli
  setInterval(() => {
    if (lastCtx) updateLoginPanel();
  }, 1000);

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'yaver:refresh') init();
  });

  init();

  // ---------------- otomatik giriş ----------------

  function isVisible(el) {
    if (!el || el.disabled) return false;
    if (el.type === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  }

  function query(selector, filter = () => true) {
    try {
      return [...document.querySelectorAll(selector)].find((el) => isVisible(el) && filter(el)) || null;
    } catch {
      return null;
    }
  }

  async function waitFor(selector, filter, timeout = 15000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const el = query(selector, filter);
      if (el) return el;
      await sleep(150);
    }
    return null;
  }

  function setValue(el, value) {
    el.focus();
    if (el instanceof HTMLSelectElement) {
      el.value = value;
    } else {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, value);
      else el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  const fill = (str, vars) => String(str).replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m));

  async function doLogin({ login, username, password, label, vars }) {
    toast(`${label} olarak giriş yapılıyor…`);
    const pass = await waitFor(login.password);
    const user = await waitFor(login.username, (el) => el.type !== 'password', 3000);
    if (!pass || !user) {
      toast('Giriş formu bulunamadı. Ayarlar → login seçicilerini kontrol et.', 'error');
      return;
    }
    setValue(user, username);
    setValue(pass, password);

    for (const extra of login.extra || []) {
      const el = await waitFor(extra.selector, undefined, 5000);
      if (el) setValue(el, fill(extra.value ?? '', vars));
    }
    await sleep(200);

    const form = pass.form || user.form;
    const scope = form || document;
    let btn = null;
    if (login.submit) {
      const end = Date.now() + 3000;
      while (Date.now() < end) {
        try {
          btn = [...scope.querySelectorAll(login.submit)].find(isVisible) || null;
        } catch {
          btn = null;
        }
        if (btn) break;
        await sleep(150);
      }
    }
    if (btn) btn.click();
    else if (form?.requestSubmit) form.requestSubmit();
    else pass.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
    toast(`${label} ile giriş gönderildi`, 'ok');
  }

  // ---------------- arayüz (shadow DOM) ----------------

  let host = null;
  let root = null;

  // Shadow DOM içinde @font-face çalışmaz; yaver'in fontu sayfaya, uygulamanınkiyle çakışmayacak bir adla eklenir.
  function injectFonts() {
    if (document.getElementById('yaver-fonts')) return;
    const url = (f) => chrome.runtime.getURL(`fonts/${f}`);
    const latin = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
    const ext = 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1E00-1E9F,U+20A0-20C0,U+2C60-2C7F,U+A720-A7FF';
    const face = (file, range) =>
      `@font-face{font-family:'yaver Grotesk';font-style:normal;font-weight:300 700;font-display:swap;src:url('${url(file)}') format('woff2-variations');unicode-range:${range};}`;
    const style = document.createElement('style');
    style.id = 'yaver-fonts';
    style.textContent = face('space-grotesk-latin-ext-wght-normal.woff2', ext) + face('space-grotesk-latin-wght-normal.woff2', latin);
    (document.head || document.documentElement).appendChild(style);
  }

  function ensureRoot() {
    if (host && document.documentElement.contains(host)) return root;
    try {
      injectFonts();
    } catch {}
    host = document.createElement('yaver-root');
    host.style.all = 'initial';
    root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        :host { all: initial; }
        .line { position: fixed; top: 0; left: 0; right: 0; height: 3px; z-index: 2147483646; pointer-events: none; }
        .pill { position: fixed; left: 12px; bottom: 12px; z-index: 2147483647; display: flex; align-items: center; gap: 6px;
          font: 600 11px/1 'yaver Grotesk', -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; letter-spacing: .04em;
          color: #fff; padding: 6px 10px; border-radius: 999px; cursor: pointer; user-select: none;
          box-shadow: 0 2px 8px rgba(0,0,0,.25); opacity: .92; transition: opacity .15s; }
        .pill:hover { opacity: 1; }
        .pill.mini { padding: 0; width: 12px; height: 12px; }
        .pill.mini span { display: none; }
        .toast { position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; max-width: 340px;
          font: 500 13px/1.4 'yaver Grotesk', -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #f8fafc;
          background: #1e1b4b; border-left: 4px solid #818cf8; padding: 10px 14px; border-radius: 8px;
          box-shadow: 0 6px 20px rgba(0,0,0,.3); transition: opacity .3s; }
        .toast.error { background: #450a0a; border-left-color: #f87171; }
        .toast.ok { border-left-color: #4ade80; }
        .lp { position: fixed; left: 12px; bottom: 44px; z-index: 2147483647; width: 250px; max-height: 50vh; overflow: auto;
          font: 13px/1.35 'yaver Grotesk', -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #e7e9f1;
          background: #161922; border: 1px solid #2a2f3e; border-radius: 12px; box-shadow: 0 10px 30px rgba(0,0,0,.35); padding: 6px; }
        .lp-head { display: flex; align-items: center; justify-content: space-between; padding: 4px 6px 6px;
          font-size: 11px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: #8a90a6; }
        .lp-x { all: unset; cursor: pointer; font-size: 16px; line-height: 1; color: #8a90a6; padding: 0 4px; }
        .lp-x:hover { color: #fff; }
        .lp-acc { all: unset; box-sizing: border-box; display: flex; flex-direction: column; width: 100%; padding: 7px 9px;
          border-radius: 8px; cursor: pointer; }
        .lp-acc:hover:not(:disabled) { background: #262a45; }
        .lp-acc:disabled { opacity: .45; cursor: not-allowed; }
        .lp-acc b { font-weight: 600; }
        .lp-acc small { font-size: 11px; color: #8a90a6; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      </style>
      <div class="line" hidden></div>
      <div class="pill" hidden><span></span></div>
    `;
    (document.body || document.documentElement).appendChild(host);
    const pill = root.querySelector('.pill');
    pill.addEventListener('click', () => {
      pill.classList.toggle('mini');
      try {
        sessionStorage.setItem('yaver:mini', pill.classList.contains('mini') ? '1' : '');
      } catch {}
    });
    return root;
  }

  function renderUi(ctx) {
    const r = ensureRoot();
    const ui = ctx.ui || {};
    const p = ctx.profile;
    const color = p?.color || '#64748b';
    let text = p ? p.name : `${ctx.candidates} kayıttan hangisi çalışıyor bilinmiyor`;
    if (ctx.stale) text += ' ?';
    if (ctx.source === 'manual') text += ' (işaretli)';
    text = text.toUpperCase();

    const line = r.querySelector('.line');
    line.style.background = color;
    line.hidden = !(ui.topLine && p);

    const pill = r.querySelector('.pill');
    pill.style.background = color;
    pill.querySelector('span').textContent = text;
    pill.title = 'yaver — küçültmek için tıkla';
    pill.hidden = !ui.banner;
    try {
      if (sessionStorage.getItem('yaver:mini')) pill.classList.add('mini');
    } catch {}

    // "Shop Admin · Acme UAT" → "[Acme UAT]": sekme başlığında kısa kalsın
    const short = p ? p.name.split('·').pop().trim() : '';
    setTitlePrefix(ui.titlePrefix && short ? `[${short}] ` : '');
  }

  function removeUi() {
    host?.remove();
    host = null;
    setTitlePrefix('');
  }

  function applyTitle() {
    const current = document.title.replace(/^\[[^\]]*\]\s/, '');
    const next = titlePrefix + current;
    if (document.title !== next) document.title = next;
  }

  function setTitlePrefix(prefix) {
    titlePrefix = prefix;
    applyTitle();
    if (!titleObserver) {
      titleObserver = new MutationObserver(() => {
        if (titlePrefix && !document.title.startsWith(titlePrefix)) applyTitle();
      });
      titleObserver.observe(document.head || document.documentElement, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    }
  }

  function toast(message, kind = '') {
    const r = ensureRoot();
    r.querySelectorAll('.toast').forEach((t) => t.remove());
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = `yaver · ${message}`;
    r.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      setTimeout(() => el.remove(), 300);
    }, kind === 'error' ? 6000 : 2500);
  }
})();
