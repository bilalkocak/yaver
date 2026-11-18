// net-hook.js'ten gelen ham kayıtları filtreleyip depolama formatına çevirir (saf fonksiyon, test edilebilir).
import { netUrlAllowed } from './config.js';

function cut(text, maxBytes) {
  if (typeof text !== 'string' || text.length <= maxBytes) return { text, cut: false };
  return { text: text.slice(0, maxBytes), cut: true };
}

function redact(headers, names) {
  if (!headers || !names?.length) return headers || {};
  const lower = names.map((n) => n.toLowerCase());
  const out = {};
  for (const [k, v] of Object.entries(headers)) out[k] = lower.includes(k.toLowerCase()) ? '‹gizlendi›' : v;
  return out;
}

/**
 * @param {any[]} entries  net-hook kayıtları
 * @param {{ profileId: string|null, appKey: string, settings: any, tabId?: number|null }} ctx
 * @returns {{summary: object, body: object}[]}
 */
export function buildNetItems(entries, { profileId, appKey, settings, tabId = null }) {
  const maxBytes = (settings.maxBodyKB || 100) * 1024;
  const items = [];
  for (const e of entries || []) {
    if (!e?.url || !netUrlAllowed(settings, e.url)) continue;
    let u;
    try {
      u = new URL(e.url);
    } catch {
      continue;
    }
    const req = cut(e.reqBody, maxBytes);
    const res = cut(e.resBody, maxBytes);
    items.push({
      summary: {
        t: e.startedAt || Date.now(),
        profileId: profileId || null,
        appKey,
        kind: e.kind,
        method: e.method,
        url: e.url,
        host: u.host,
        path: u.pathname + u.search,
        status: e.status ?? 0,
        statusText: e.statusText || '',
        duration: e.duration ?? null,
        error: e.error || null,
        reqHeaders: redact(e.reqHeaders, settings.redactHeaders),
        resHeaders: redact(e.resHeaders, settings.redactHeaders),
        resType: e.resType || '',
        reqSize: e.reqSize || 0,
        resSize: e.resSize || 0,
        pagePath: e.pagePath || '',
        tabId,
      },
      body: {
        reqBody: req.text ?? null,
        reqTrunc: !!(e.reqTrunc || req.cut),
        resBody: res.text ?? null,
        resTrunc: !!(e.resTrunc || res.cut),
      },
    });
  }
  return items;
}
