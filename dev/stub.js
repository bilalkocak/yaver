// Extension sayfalarını Chrome dışında (normal bir sekmede) denemek için sahte chrome.* API'leri.
// Background'a giden mesajlara sabit, gerçekçi cevaplar döner.
(() => {
  const store = {};
  const changeListeners = [];
  window.__sent = [];
  let recording = true;
  let procs = [{ id: 'shop-admin-acme-uat', status: 'running', url: 'http://localhost:4200', meta: { profileId: 'shop-admin-acme-uat' }, lines: [], seq: 0 }];

  window.chrome = {
    storage: {
      local: {
        get: async (k) => {
          const keys = Array.isArray(k) ? k : typeof k === 'string' ? [k] : Object.keys(store);
          const o = {};
          keys.forEach((x) => {
            if (x in store) o[x] = structuredClone(store[x]);
          });
          return o;
        },
        set: async (o) => {
          Object.assign(store, structuredClone(o));
          const changes = Object.fromEntries(Object.keys(o).map((k) => [k, { newValue: o[k] }]));
          changeListeners.forEach((fn) => fn(changes, 'local'));
        },
      },
      onChanged: { addListener: (fn) => changeListeners.push(fn) },
    },
    tabs: {
      query: async () => [{ id: 1, url: 'http://localhost:4200/dashboard' }],
      getCurrent: async () => ({ id: 99 }),
      create: async () => {},
    },
    runtime: {
      getURL: (p) => p,
      openOptionsPage: () => {},
      sendMessage: async (m) => {
        window.__sent.push(m);
        switch (m.type) {
          case 'status':
            return {
              ok: true,
              agentOnline: true,
              active: { 'http://localhost:4300': { profileId: 'crm-admin-dev', source: 'manual' } },
              processes: procs.map((x) => ({ ...x })),
            };
          case 'probe': {
            const port = (m.url || '').match(/:(\d+)/)?.[1];
            return { ok: true, up: port === '4300' || procs.some((x) => x.status === 'running' && x.url.includes(`:${port}`)) };
          }
          case 'start': {
            if (m.profileId === 'crm-admin-dev' && !m.force) {
              return { ok: false, error: 'Port 4300 başka bir süreç tarafından kullanılıyor (pid: 123).', code: 'PORT_BUSY', details: { port: 4300 } };
            }
            // Sahte süreç: ~3 sn "starting", log satırları üretir, sonra "running"
            const cfg = store.config;
            const prof = cfg.profiles.find((x) => x.id === m.profileId);
            let url = prof.url;
            if (m.altPort) url = url.replace(/:(\d+)/, (_, p) => `:${Number(p) + 1}`);
            for (const x of procs) if (x.url === url && x.status !== 'exited') x.status = 'exited';
            const rec = { id: m.profileId, status: 'starting', url, meta: { profileId: m.profileId }, lines: [], seq: 0 };
            procs = procs.filter((x) => x.id !== m.profileId).concat(rec);
            const out = [`$ ${prof.command}`, '> next dev', '  ▲ Next.js 15.0.3', `  - Local:        ${url}`, '  ✓ Starting...', '  ○ Compiling / ...', '  ✓ Compiled / in 2.1s', '  ✓ Ready in 2.8s'];
            out.forEach((text, i) => setTimeout(() => rec.lines.push({ seq: ++rec.seq, stream: 'stdout', text }), 350 * (i + 1)));
            setTimeout(() => (rec.status = m.profileId === 'shop-user-acme-uat' ? 'failed' : 'running'), 3200);
            return { ok: true, url };
          }
          case 'logs': {
            const rec = procs.find((x) => x.id === m.profileId);
            const lines = rec ? rec.lines.filter((l) => l.seq > (m.since || 0)) : [];
            return { ok: true, lines, next: rec?.seq || 0, status: rec?.status };
          }
          case 'stop':
            procs = procs.filter((x) => x.id !== m.profileId);
            return { ok: true };
          case 'stopAll': {
            const live = procs.filter((x) => x.status === 'running' || x.status === 'starting');
            procs = procs.filter((x) => !live.includes(x));
            return { ok: true, stopped: live.length, failed: 0, names: live.map((x) => store.config.profiles.find((p) => p.id === x.id)?.name || x.id) };
          }
          case 'replay': {
            // Gerçekte istek uygulamanın sekmesinde çalışır; burada aynı sayfadan gönderiyoruz.
            const t0 = performance.now();
            try {
              const r = await fetch(m.request.url, { method: m.request.method, headers: m.request.headers, body: m.request.body });
              const headers = {};
              r.headers.forEach((v, k) => (headers[k] = v));
              return { ok: true, status: r.status, statusText: r.statusText, headers, body: await r.text(), duration: Math.round(performance.now() - t0) };
            } catch (e) {
              return { ok: true, status: 0, error: String(e), duration: 0 };
            }
          }
          case 'getRecording':
            return { ok: true, recording };
          case 'setRecording':
            recording = !!m.recording;
            return { ok: true, recording };
          default:
            return { ok: true };
        }
      },
    },
  };
})();
