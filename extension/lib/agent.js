// yaver-agent (yerel Node süreci) ile konuşan küçük istemci.

export class AgentError extends Error {
  constructor(message, code, details) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

export async function call(agentCfg, path, { method = 'GET', body, timeout = 5000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  let res;
  try {
    res = await fetch(agentCfg.url.replace(/\/$/, '') + path, {
      method,
      headers: { 'content-type': 'application/json', 'x-yaver-token': agentCfg.token || '' },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch {
    throw new AgentError('Agent çalışmıyor. Terminalde: node agent/yaver-agent.mjs', 'OFFLINE');
  } finally {
    clearTimeout(timer);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new AgentError(data.error || `Agent hatası (${res.status})`, data.code, data.details);
  return data;
}

export const status = (cfg) => call(cfg, '/status');
export const start = (cfg, spec) => call(cfg, '/start', { method: 'POST', body: spec, timeout: 15000 });
export const stop = (cfg, id) => call(cfg, '/stop', { method: 'POST', body: { id }, timeout: 15000 });
export const freePort = (cfg, from) => call(cfg, `/free-port?from=${from}`);
export const inspect =(cfg, cwd) => call(cfg, '/inspect', { method: 'POST', body: { cwd } });
export const pickFolder = (cfg, start) =>
  call(cfg, '/pick-folder', { method: 'POST', body: { start }, timeout: 5 * 60 * 1000 });
export const readEnv = (cfg, cwd, file) => call(cfg, '/read-env', { method: 'POST', body: { cwd, file } });
export const logs = (cfg, id, since = 0) =>
  call(cfg, `/logs?id=${encodeURIComponent(id)}&since=${since}`);
