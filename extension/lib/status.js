// Bir kaydın o anki durumunu (çalışıyor, kapalı, başka kayıt çalışıyor…) hesaplar. Popup ve launcher kullanır.
import { byId, originKey } from './config.js';

export const isLive = (p) => !!p && (p.status === 'running' || p.status === 'starting');

/**
 * @param st   background "status" cevabı: { agentOnline, processes, active }
 * @param up   kaydın adresi cevap veriyor mu (true/false/undefined)
 */
export function profileState(cfg, st, profile, up) {
  // url: kaydın şu an (ya da başlatılınca) açılacağı adres
  const key = originKey(profile.url);
  const procs = st?.processes || [];
  const proc = procs.find((p) => p.id === profile.id);

  if (isLive(proc)) {
    const alt = proc.url && proc.url !== profile.url;
    return {
      kind: proc.status,
      text: `${proc.status === 'running' ? 'Çalışıyor' : 'Başlatılıyor…'}${alt ? ` · port ${new URL(proc.url).port}` : ''}`,
      color: profile.color || 'var(--ok)',
      live: true,
      url: proc.url,
      proc,
    };
  }
  const other = procs.find((p) => isLive(p) && originKey(p.url) === key);
  if (other) {
    const op = byId(cfg.profiles, other.meta?.profileId || other.id);
    return { kind: 'other', text: `Bu portta “${op?.name || other.id}” çalışıyor`, color: 'var(--muted)', other: op, proc, url: profile.url };
  }
  const act = st?.active?.[key];
  if (up && act?.source === 'manual' && act.profileId === profile.id) {
    return { kind: 'manual', text: 'Açık · bu kayıt olarak işaretli', color: profile.color || 'var(--ok)', proc };
  }
  if (proc?.status === 'failed') {
    return { kind: 'failed', text: `Hata ile durdu${proc.exitCode != null ? ` (kod ${proc.exitCode})` : ''}`, color: 'var(--danger)', proc };
  }
  if (up) {
    const marked = act?.source === 'manual' ? byId(cfg.profiles, act.profileId) : null;
    return {
      kind: 'external',
      text: marked ? `Açık · “${marked.name}” olarak işaretli` : 'Açık · yaver dışında başlatılmış',
      color: 'var(--ok)',
      proc,
    };
  }
  if (up === false) return { kind: 'off', text: proc?.status === 'exited' ? 'Durduruldu' : 'Kapalı', color: null, proc };
  return { kind: 'unknown', text: '…', color: null, proc };
}
