// Terminal tarzı komut satırı: "/kayıt /hesap-ya-da-eylem"
//
//   /           → kayıtlar listelenir, yazdıkça daralır
//   Tab         → seçili öneriyi tamamlar (sonra ikinci adımın önerileri gelir)
//   ↑ ↓         → öneriler arasında gezinir (Shift+Tab da geri gider)
//   Enter       → çalıştırır: sadece kayıt → aç, kayıt + hesap → giriş, kayıt + eylem → eylem
//   Esc         → temizler
//
// Genel komutlar (kayıttan bağımsız): /hepsini-durdur, /ayarlar, /network
import { accountsFor, altPortOf, linksOf } from './config.js';
import { profileState, isLive } from './status.js';
import { h } from './ui.js';

const slug = (s) =>
  String(s || '')
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşü]/g, (c) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' })[c])
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'link';

const norm = (s) =>
  String(s || '')
    .toLocaleLowerCase('tr')
    .replace(/[·_\-/.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** query'deki tüm kelimeler metinde geçiyorsa eşleşir; id'ye tam/önek uyum öne çıkar. */
function rank(items, query) {
  const q = norm(query);
  const tokens = q ? q.split(' ') : [];
  return items
    .map((it, i) => {
      const hay = norm(`${it.token} ${it.label} ${it.search || ''}`);
      if (!tokens.every((t) => hay.includes(t))) return null;
      const id = norm(it.token);
      const score = !q ? 0 : id === q ? 3 : id.startsWith(q) ? 2 : norm(it.label).startsWith(q) ? 1 : 0;
      return { it, score, i };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((x) => x.it);
}

function actionsFor(cfg, st, profile) {
  const s = profileState(cfg, st, profile);
  const list = [
    { kind: 'action', token: 'aç', label: 'Aç', desc: 'Uygulamayı bu sekmede aç' },
    { kind: 'action', token: 'başlat', label: s.live ? 'Yeniden başlat' : s.kind === 'other' ? 'Başlat (çalışanı değiştir)' : 'Başlat', desc: profile.command, search: 'start yeniden restart' },
  ];
  if ((s.kind === 'other' || s.kind === 'external') && altPortOf(profile).mode !== 'off') {
    list.push({ kind: 'action', token: 'ayrı-port', label: 'Ayrı portta başlat', desc: 'Diğeri çalışmaya devam etsin', search: 'port 3001' });
  }
  if (s.live) list.push({ kind: 'action', token: 'durdur', label: 'Durdur', search: 'stop' });
  list.push({ kind: 'action', token: 'network', label: 'Network kayıtları', search: 'istek request' });
  if (s.proc) list.push({ kind: 'action', token: 'log', label: 'Log', search: 'çıktı' });
  return list;
}

export function attachPalette({ input, menu, hint, getCfg, getState, onRun, onChange, enabled }) {
  let items = [];
  let active = 0;
  let parsed = null;

  const isOn = () => (enabled ? enabled() : true) && input.value.startsWith('/');

  /** "/a /b" → { parts: ['a','b'], seg: şu an yazılan bölüm, query } */
  function parse() {
    const cfg = getCfg();
    const st = getState?.() || {};
    const raw = input.value.slice(1);
    let parts = raw.split('/');
    // "/kayıt system-admin" → "/" koymadan devam edilen ikinci bölüm
    if (parts.length === 1) {
      const m = parts[0].match(/^(\S+)\s+(\S.*)$/);
      if (m && cfg.profiles.some((p) => norm(p.id) === norm(m[1]))) parts = [m[1] + ' ', m[2]];
    }
    let seg = parts.length - 1;
    let query = parts[seg];
    const resolved = [];

    // tamamlanmış bölümleri çöz
    for (let i = 0; i < parts.length; i++) {
      const text = parts[i].trim();
      const pool = i === 0 ? firstItems(cfg, st) : resolved[0]?.kind === 'profile' ? secondItems(cfg, st, resolved[0].profile) : [];
      const exact = pool.find((x) => norm(x.token) === norm(text));
      resolved[i] = exact || null;
    }
    // "…kayıt " gibi sonda boşlukla tamamlanmış bölüm → sonraki bölümün önerileri
    if (/\s$/.test(parts[seg]) && resolved[seg]?.kind === 'profile' && seg < 1) {
      seg += 1;
      query = '';
    }
    const pool = seg === 0 ? firstItems(cfg, st) : seg === 1 && resolved[0]?.kind === 'profile' ? secondItems(cfg, st, resolved[0].profile) : [];
    return { parts, seg, query: query.trim(), resolved, pool };
  }

  function firstItems(cfg, st) {
    return [...profileItems(cfg, st), ...globalItems(cfg, st)];
  }

  /** Kayıttan bağımsız komutlar */
  function globalItems(cfg, st) {
    const live = (st.processes || []).filter(isLive);
    const names = live.map((p) => cfg.profiles.find((x) => x.id === (p.meta?.profileId || p.id))?.name || p.id);
    return [
      {
        kind: 'global',
        token: 'hepsini-durdur',
        label: 'Tümünü durdur',
        desc: live.length ? `${live.length} çalışan: ${names.join(', ')}` : 'yaver ile çalışan kayıt yok',
        search: 'stop all kapat tümü hepsi durdur',
        disabled: !live.length,
        count: live.length,
      },
      { kind: 'global', token: 'ayarlar', label: 'Ayarlar', desc: 'Kayıtlar, hesaplar, agent', search: 'settings options config' },
      { kind: 'global', token: 'network', label: 'Network kayıtları', desc: 'Tüm kayıtların istekleri', search: 'istek request' },
    ];
  }

  function profileItems(cfg, st) {
    return cfg.profiles.map((p) => {
      const s = profileState(cfg, st, p);
      return { kind: 'profile', token: p.id, label: p.name || p.id, desc: p.group || '', color: p.color, status: s.live ? 'çalışıyor' : '', search: p.group, profile: p };
    });
  }

  function secondItems(cfg, st, profile) {
    const accounts = accountsFor(cfg, profile).map((a) => ({
      kind: 'account',
      token: a.id,
      label: a.label || a.username,
      desc: a.password ? a.username : `${a.username} · şifre yok`,
      search: a.username,
      account: a,
      disabled: !a.password,
    }));
    const links = linksOf(profile, cfg).map((l) => ({
      kind: 'link',
      token: slug(l.label),
      label: l.label,
      desc: l.url,
      search: `link ${l.url}`,
      url: l.url,
    }));
    return [...accounts, ...links, ...actionsFor(cfg, st, profile)];
  }

  /** Enter'a basılınca ne olacağı */
  function plan() {
    if (!parsed) return null;
    const pick = (i) => (i === parsed.seg ? items[active] || parsed.resolved[i] : parsed.resolved[i]);
    const first = pick(0);
    if (!first) return null;
    if (first.kind === 'global') return parsed.parts.length > 1 ? null : { global: first.token, item: first };
    // ikinci bölüm sadece kullanıcı onu yazmaya başladıysa ("/" ya da metin) dikkate alınır; aksi halde kayıt açılır
    const second = parsed.parts.length > 1 ? pick(1) : null;
    if (parsed.seg >= 1 && parsed.query && !second) return null; // ikinci bölüm yazılmış ama eşleşmiyor
    if (second?.kind === 'link') return { profile: first.profile, link: second.url, second };
    return { profile: first.profile, account: second?.kind === 'account' ? second.account : null, action: second?.kind === 'action' ? second.token : second ? null : 'aç', second };
  }

  function render() {
    if (!isOn()) {
      menu.hidden = true;
      menu.replaceChildren();
      return;
    }
    parsed = parse();
    items = rank(parsed.pool, parsed.query).slice(0, 8);
    if (active >= items.length) active = Math.max(0, items.length - 1);

    menu.replaceChildren(
      ...(items.length
        ? items.map((it, i) =>
            h(
              'div',
              {
                class: `pl-item ${i === active ? 'on' : ''} ${it.disabled ? 'off' : ''}`,
                onmousedown: (e) => {
                  e.preventDefault();
                  active = i;
                  complete();
                },
              },
              it.kind === 'profile' ? h('span', { class: 'pl-sw', style: { background: it.color || 'var(--muted)' } }) : h('span', { class: `pl-ic ${it.kind}` }, it.kind === 'account' ? '@' : it.kind === 'global' ? '»' : it.kind === 'link' ? '↗' : '›'),
              h('span', { class: 'pl-main' }, h('b', {}, it.label), it.desc ? h('small', {}, it.desc) : null),
              it.status ? h('span', { class: 'pl-st' }, it.status) : null,
              h('code', { class: 'pl-tok' }, `/${it.token}`)
            )
          )
        : [h('div', { class: 'pl-empty' }, parsed.seg === 0 ? 'Eşleşen kayıt yok' : 'Eşleşen hesap ya da eylem yok')])
    );
    menu.hidden = false;

    const p = plan();
    const what = !p
      ? 'Eşleşme yok'
      : p.global
        ? [h('b', {}, p.item.label), p.item.disabled ? ` · ${p.item.desc}` : p.item.count ? ` · ${p.item.count} kayıt durdurulacak` : '']
        : p.account
        ? [h('b', {}, p.profile.name), ' → ', h('b', {}, p.account.label || p.account.username), ' ile giriş']
        : [h('b', {}, p.profile.name), ' → ', h('b', {}, p.second ? p.second.label : 'aç')];
    hint.replaceChildren(h('span', {}, '↵ ', what, h('span', { class: 'pl-keys' }, '   ·   Tab tamamla · ↑↓ seç · Esc temizle')));
    hint.hidden = false;
    onChange?.({ ...parsed, items });
  }

  function complete() {
    const it = items[active];
    if (!it || !parsed) return;
    const parts = parsed.parts.slice(0, parsed.seg);
    parts[parsed.seg] = it.token;
    input.value = '/' + parts.map((x) => x.trim()).join(' /') + (parsed.seg === 0 && it.kind === 'profile' ? ' ' : '');
    active = 0;
    render();
    input.setSelectionRange(input.value.length, input.value.length);
  }

  input.addEventListener('input', () => {
    active = 0;
    render();
  });
  input.addEventListener('blur', () => setTimeout(() => (menu.hidden = true), 120));
  input.addEventListener('focus', () => isOn() && render());

  return {
    isOn,
    render,
    /** keydown'u palet işlediyse true döner */
    handleKey(e) {
      if (!isOn()) return false;
      if (e.key === 'Tab') {
        e.preventDefault();
        if (e.shiftKey) active = (active - 1 + items.length) % Math.max(items.length, 1);
        else complete();
        if (e.shiftKey) render();
        return true;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (items.length) active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        render();
        return true;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        input.value = '';
        render();
        onChange?.(null);
        return true;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const p = plan();
        if (p && !p.second?.disabled && !p.item?.disabled) onRun(p);
        return true;
      }
      return false;
    },
  };
}
