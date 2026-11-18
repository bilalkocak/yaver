// Network kayıtları için ortak yardımcılar (tam ekran network sayfası ve popup kullanır).

export const isError = (e) => !!e.error || e.status === 0 || e.status >= 400;
export const statusClass = (s) => `s${s ? String(s)[0] : 0}`;

export function parseMaybeJson(text) {
  if (typeof text !== 'string') return undefined;
  const t = text.trim();
  if (!t || !/^[[{"]|^-?\d|^(true|false|null)$/.test(t)) return undefined;
  try {
    return JSON.parse(t);
  } catch {
    return undefined;
  }
}

export function prettyText(text) {
  const json = parseMaybeJson(text);
  return json !== undefined ? JSON.stringify(json, null, 2) : text ?? '';
}

const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

export function toCurl(e, body) {
  const parts = [`curl -X ${e.method} ${shq(e.url)}`];
  for (const [k, v] of Object.entries(e.reqHeaders || {})) {
    if (['content-length', 'host'].includes(k)) continue;
    parts.push(`  -H ${shq(`${k}: ${v}`)}`);
  }
  if (body.reqBody && !/^\[(blob|binary|stream)/.test(body.reqBody)) {
    const json = parseMaybeJson(body.reqBody);
    if (json && json.__formData) {
      for (const [k, v] of Object.entries(json.__formData)) parts.push(`  -F ${shq(`${k}=${v}`)}`);
    } else parts.push(`  --data-raw ${shq(body.reqBody)}`);
  }
  return parts.join(' \\\n');
}
