// "acme uat admin" gibi serbest metni kayıt + hesap seçimine çevirir.
import { accountsFor } from './config.js';

const norm = (s) =>
  String(s || '')
    .toLocaleLowerCase('tr')
    .replace(/[·_\-/]+/g, ' ');
const profileText = (p) => norm(`${p.name} ${p.group || ''} ${p.id}`);
const accountText = (a) => norm(`${a.label || ''} ${a.username || ''} ${a.id}`);

/**
 * Her kayıt, içinde geçen kelime sayısıyla puanlanır. Kayıtta geçmeyen kelimeler hesap seçmek için kullanılır.
 * @returns {{ profile: object|null, account: object|null, empty: boolean, matches: object[] }}
 */
export function search(cfg, q, { preferId } = {}) {
  const tokens = norm(q).split(/\s+/).filter(Boolean);
  if (!tokens.length) return { profile: null, account: null, empty: true, matches: [] };

  const scored = cfg.profiles
    .map((p) => {
      const text = profileText(p);
      const hits = tokens.filter((t) => text.includes(t));
      return { p, score: hits.length + (p.id === preferId ? 0.1 : 0), hits };
    })
    .filter((x) => x.score >= 1)
    .sort((a, b) => b.score - a.score);

  const best = scored[0];
  if (!best) return { profile: null, account: null, empty: false, matches: [] };

  const rest = tokens.filter((t) => !best.hits.includes(t));
  const accounts = accountsFor(cfg, best.p);
  let account = null;
  let accScore = 0;
  for (const a of accounts) {
    const s = rest.filter((t) => accountText(a).includes(t)).length;
    if (s > accScore) {
      account = a;
      accScore = s;
    }
  }
  return { profile: best.p, account: account || accounts[0] || null, empty: false, matches: scored.map((x) => x.p) };
}
