// yaver network yakalayıcı — sayfanın kendi bağlamında (MAIN world) çalışır.
// fetch ve XMLHttpRequest'i sarar; istek/yanıtı window.postMessage ile content script'e iletir.
// Content script hazır olana kadar kayıtlar tamponda bekler. Sayfa bir yaver projesi değilse yakalama kapatılır.
(() => {
  if (window.__yaverNetHook) return;
  window.__yaverNetHook = true;

  const MAX_BODY = 256 * 1024;
  const BUFFER_MAX = 300;
  let state = 'pending'; // pending | on | off
  const buffer = [];

  const post = (entry) => window.postMessage({ __yaverNet: 1, entry }, location.origin === 'null' ? '*' : location.origin);
  function emit(entry) {
    if (state === 'off') return;
    if (state === 'on') post(entry);
    else if (buffer.length < BUFFER_MAX) buffer.push(entry);
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.__yaverNetCtl === undefined) return;
    state = e.data.__yaverNetCtl ? 'on' : 'off';
    const pending = buffer.splice(0);
    if (state === 'on') pending.forEach(post);
  });

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  function truncate(text) {
    if (typeof text !== 'string') return { body: text ?? null, truncated: false, size: 0 };
    return text.length > MAX_BODY
      ? { body: text.slice(0, MAX_BODY), truncated: true, size: text.length }
      : { body: text, truncated: false, size: text.length };
  }

  function headersToObj(h) {
    const out = {};
    try {
      if (!h) return out;
      if (h instanceof Headers) h.forEach((v, k) => (out[k] = v));
      else if (Array.isArray(h)) h.forEach(([k, v]) => (out[String(k).toLowerCase()] = String(v)));
      else for (const k of Object.keys(h)) out[k.toLowerCase()] = String(h[k]);
    } catch {}
    return out;
  }

  function serializeBody(body) {
    try {
      if (body === undefined || body === null) return null;
      if (typeof body === 'string') return body;
      if (body instanceof URLSearchParams) return body.toString();
      if (body instanceof FormData) {
        const o = {};
        body.forEach((v, k) => {
          const val = typeof v === 'string' ? v : `[dosya: ${v.name || 'blob'}, ${v.size} bayt]`;
          if (k in o) o[k] = [].concat(o[k], val);
          else o[k] = val;
        });
        return JSON.stringify({ __formData: o });
      }
      if (body instanceof Blob) return `[blob: ${body.type || 'bilinmiyor'}, ${body.size} bayt]`;
      if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return `[binary: ${body.byteLength} bayt]`;
      if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) return '[stream]';
      return String(body);
    } catch {
      return '[okunamadı]';
    }
  }

  const TEXTUAL = /json|text\/|xml|javascript|x-www-form-urlencoded|graphql|problem/i;

  async function readFetchResponse(res) {
    const type = res.headers.get('content-type') || '';
    if (/event-stream/i.test(type)) return '[event-stream]';
    if (type && !TEXTUAL.test(type)) {
      const len = res.headers.get('content-length');
      return `[binary: ${type}${len ? `, ${len} bayt` : ''}]`;
    }
    return res.text();
  }

  function base(kind, method, url, reqHeaders, reqBody) {
    const r = truncate(reqBody);
    return {
      id: uid(),
      kind,
      method,
      url,
      startedAt: Date.now(),
      pagePath: location.pathname + location.search,
      reqHeaders,
      reqBody: r.body,
      reqTrunc: r.truncated,
      reqSize: r.size,
    };
  }

  function finish(entry, t0, extra) {
    const res = truncate(extra.resBody);
    emit({
      ...entry,
      ...extra,
      resBody: res.body,
      resTrunc: res.truncated,
      resSize: extra.resSize ?? res.size,
      duration: Math.round(performance.now() - t0),
    });
  }

  // ---------------- fetch ----------------
  const origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function fetch(input, init) {
      const t0 = performance.now();
      let entry = null;
      let bodyPromise = Promise.resolve(null);
      try {
        const req = input instanceof Request ? input : null;
        const url = new URL(req ? req.url : String(input), location.href).href;
        const method = String(init?.method || req?.method || 'GET').toUpperCase();
        const headers = { ...headersToObj(req?.headers), ...headersToObj(init?.headers) };
        if (init && 'body' in init) bodyPromise = Promise.resolve(serializeBody(init.body));
        else if (req && method !== 'GET' && method !== 'HEAD') bodyPromise = req.clone().text().catch(() => null);
        entry = { kind: 'fetch', method, url, headers };
      } catch {}

      const p = origFetch.apply(this, arguments);
      if (!entry) return p;

      p.then(
        async (res) => {
          try {
            const e = base('fetch', entry.method, entry.url, entry.headers, await bodyPromise);
            const body = await readFetchResponse(res.clone()).catch(() => '[okunamadı]');
            finish(e, t0, {
              status: res.status,
              statusText: res.statusText,
              resHeaders: headersToObj(res.headers),
              resType: res.headers.get('content-type') || '',
              resBody: body,
              redirected: res.redirected,
            });
          } catch {}
        },
        async (err) => {
          try {
            const e = base('fetch', entry.method, entry.url, entry.headers, await bodyPromise);
            finish(e, t0, { status: 0, error: err?.name === 'AbortError' ? 'İptal edildi' : String(err?.message || err) });
          } catch {}
        }
      );
      return p;
    };
  }

  // ---------------- XMLHttpRequest ----------------
  const XHR = XMLHttpRequest.prototype;
  const origOpen = XHR.open;
  const origSend = XHR.send;
  const origSetHeader = XHR.setRequestHeader;

  XHR.open = function (method, url) {
    try {
      this.__yaver = { method: String(method).toUpperCase(), url: new URL(String(url), location.href).href, headers: {} };
    } catch {
      this.__yaver = null;
    }
    return origOpen.apply(this, arguments);
  };

  XHR.setRequestHeader = function (k, v) {
    try {
      if (this.__yaver) this.__yaver.headers[String(k).toLowerCase()] = String(v);
    } catch {}
    return origSetHeader.apply(this, arguments);
  };

  XHR.send = function (body) {
    const meta = this.__yaver;
    if (meta) {
      const t0 = performance.now();
      const e = base('xhr', meta.method, meta.url, meta.headers, serializeBody(body));
      this.addEventListener('loadend', () => {
        try {
          const headers = {};
          (this.getAllResponseHeaders() || '').trim().split(/\r?\n/).forEach((line) => {
            const i = line.indexOf(':');
            if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
          });
          const type = headers['content-type'] || '';
          let resBody;
          const rt = this.responseType;
          if (rt === '' || rt === 'text') resBody = type && !TEXTUAL.test(type) ? `[binary: ${type}]` : this.responseText;
          else if (rt === 'json') resBody = this.response == null ? '' : JSON.stringify(this.response);
          else resBody = `[${rt}: ${type || 'bilinmiyor'}]`;
          finish(e, t0, {
            status: this.status,
            statusText: this.statusText,
            resHeaders: headers,
            resType: type,
            resBody,
            error: this.status === 0 ? 'Ağ hatası, CORS ya da iptal' : undefined,
          });
        } catch {}
      });
    }
    return origSend.apply(this, arguments);
  };
})();
