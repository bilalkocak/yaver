// yaver — config modeli ve yardımcılar.
// Config chrome.storage.local içinde "config" anahtarında JSON olarak durur.
//
// Temel kavram: "kayıt" (profile) = klasör + başlatma komutu + adres + env satırları.
// Aynı uygulamanın farklı ortamları ayrı kayıtlardır; aynı adresi (portu) paylaşırlar.

export const CONFIG_KEY = 'config';

export const DEFAULT_LOGIN = {
  path: '/login',
  username:
    'input[type=email], input[autocomplete=username], input[name*=user i], input[name*=mail i], input[id*=user i], input[id*=mail i], input[type=text]',
  password: 'input[type=password]',
  submit: 'button[type=submit], input[type=submit]',
  extra: [],
};

export const DEFAULT_NETWORK = {
  enabled: true,
  maxEntries: 2000,
  maxBodyKB: 100,
  include: ['*'],
  exclude: [
    '*.js', '*.mjs', '*.ts', '*.tsx', '*.css', '*.scss', '*.map', '*.html',
    '*.svg', '*.png', '*.jpg', '*.jpeg', '*.gif', '*.webp', '*.ico',
    '*.woff', '*.woff2', '*.ttf', '*.eot',
    '*/@vite/*', '*/@fs/*', '*/@id/*', '*/node_modules/*', '*/__vite_ping*',
    '*hot-update*', '*/sockjs-node/*', '*/__webpack*', '*/assets/i18n/*',
  ],
  redactHeaders: [],
};

export const PALETTE = ['#16a34a', '#d97706', '#dc2626', '#2563eb', '#7c3aed', '#0891b2', '#db2777', '#64748b'];

export const EXAMPLE_CONFIG = {
  agent: { url: 'http://127.0.0.1:7777', token: '' },
  ui: { banner: true, topLine: true, titlePrefix: true },
  network: { ...DEFAULT_NETWORK, exclude: [...DEFAULT_NETWORK.exclude] },
  profiles: [
    {
      id: 'shop-admin-acme-uat',
      name: 'Shop Admin · Acme UAT',
      group: 'Shop',
      color: '#dc2626',
      cwd: '~/projects/shop',
      command: 'yarn run dev:admin',
      url: 'http://localhost:4200',
      env: [
        { key: 'VITE_API_URL', value: 'https://acme-uat-api.ornek.com' },
        { key: 'VITE_TENANT', value: 'acme' },
      ],
      login: { path: '/login' },
    },
    {
      id: 'shop-admin-globex-qa',
      name: 'Shop Admin · Globex QA',
      group: 'Shop',
      color: '#d97706',
      cwd: '~/projects/shop',
      command: 'yarn run dev:admin',
      url: 'http://localhost:4200',
      env: [
        { key: 'VITE_API_URL', value: 'https://globex-qa-api.ornek.com' },
        { key: 'VITE_TENANT', value: 'globex' },
      ],
      login: { path: '/login' },
    },
    {
      id: 'shop-user-acme-uat',
      name: 'Shop User · Acme UAT',
      group: 'Shop',
      color: '#dc2626',
      cwd: '~/projects/shop',
      command: 'yarn run dev:user',
      url: 'http://localhost:4201',
      env: [
        { key: 'VITE_API_URL', value: 'https://acme-uat-api.ornek.com' },
        { key: 'VITE_TENANT', value: 'acme' },
      ],
      login: { path: '/login' },
    },
    {
      id: 'crm-admin-dev',
      name: 'CRM Admin · DEV',
      group: 'CRM',
      color: '#16a34a',
      cwd: '~/projects/crm-admin',
      command: 'npm run dev',
      url: 'http://localhost:4300',
      env: [{ key: 'VITE_API_URL', value: 'https://crm-dev-api.ornek.com' }],
      login: { path: '/login' },
    },
  ],
  accounts: [
    { id: 'ortak-admin', label: 'Ortak admin', username: 'admin@ornek.com', password: '', profiles: ['*Admin*'] },
    { id: 'ortak-user', label: 'Ortak kullanıcı', username: 'user@ornek.com', password: '', profiles: ['*User*'] },
    { id: 'acme-uat-admin', label: 'Acme UAT admin', username: 'admin@acme.ornek.com', password: '', profiles: ['shop-admin-acme-uat'] },
  ],
};

export async function loadConfig() {
  const data = await chrome.storage.local.get(CONFIG_KEY);
  return normalizeConfig(data[CONFIG_KEY] || structuredClone(EXAMPLE_CONFIG));
}

export async function saveConfig(cfg) {
  await chrome.storage.local.set({ [CONFIG_KEY]: cfg });
}

export function normalizeConfig(cfg) {
  const c = { ...cfg };
  c.agent = { url: 'http://127.0.0.1:7777', token: '', ...(c.agent || {}) };
  c.ui = { banner: true, topLine: true, titlePrefix: true, ...(c.ui || {}) };
  c.network = { ...DEFAULT_NETWORK, ...(c.network || {}) };
  c.profiles = Array.isArray(c.profiles) ? c.profiles : [];
  c.accounts = Array.isArray(c.accounts) ? c.accounts : [];
  for (const p of c.profiles) {
    if (!Array.isArray(p.env)) p.env = [];
    if (p.links !== undefined && !Array.isArray(p.links)) delete p.links;
  }
  c.groups = c.groups && typeof c.groups === 'object' && !Array.isArray(c.groups) ? c.groups : {};
  for (const [name, g] of Object.entries(c.groups)) {
    if (!g || !Array.isArray(g.env)) c.groups[name] = { ...(g || {}), env: [] };
    if (c.groups[name].links !== undefined && !Array.isArray(c.groups[name].links)) delete c.groups[name].links;
    const g2 = c.groups[name];
    for (const item of [...g2.env, ...(g2.links || [])]) {
      if (item && item.profiles !== undefined && !Array.isArray(item.profiles)) delete item.profiles;
    }
    // eski yapı: grup düzeyinde tek seçim (groups[ad].profiles) → seçimi olmayan her satıra/linke taşınır
    if (g2.profiles !== undefined) {
      if (Array.isArray(g2.profiles)) {
        for (const item of [...g2.env, ...(g2.links || [])]) if (item && !item.profiles) item.profiles = [...g2.profiles];
      }
      delete g2.profiles;
    }
  }
  // eski (tenant/ortam) yapıdan kalan alanlar
  delete c.projects;
  delete c.tenants;
  delete c.environments;
  return c;
}

export function validateConfig(cfg) {
  const errors = [];
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return ['Config bir JSON nesnesi olmalı.'];
  for (const [key, label] of [['profiles', 'Kayıt'], ['accounts', 'Hesap']]) {
    const list = cfg[key];
    if (list === undefined) continue;
    if (!Array.isArray(list)) {
      errors.push(`"${key}" bir dizi olmalı.`);
      continue;
    }
    const seen = new Set();
    list.forEach((item, i) => {
      if (!item?.id) errors.push(`${label} #${i + 1}: "id" eksik.`);
      else if (seen.has(item.id)) errors.push(`${label} "${item.id}": id tekrar ediyor.`);
      else seen.add(item.id);
    });
  }
  for (const p of cfg.profiles || []) {
    const name = p.name || p.id;
    try {
      new URL(p.url);
    } catch {
      errors.push(`Kayıt "${name}": adres geçerli değil (örn. http://localhost:4200).`);
    }
    if (p.env !== undefined && !Array.isArray(p.env)) errors.push(`Kayıt "${name}": "env" bir dizi olmalı.`);
    for (const row of p.env || []) {
      if (row.key && !/^[A-Za-z_][\w.]*$/.test(row.key)) errors.push(`Kayıt "${name}": "${row.key}" geçerli bir env adı değil.`);
    }
    for (const l of p.links || []) {
      if (!l.url) continue;
      try {
        new URL(l.url);
      } catch {
        errors.push(`Kayıt "${name}": "${l.url}" geçerli bir link değil.`);
      }
    }
  }
  for (const a of cfg.accounts || []) {
    if (!a.username) errors.push(`Hesap "${a.label || a.id}": kullanıcı adı eksik.`);
  }
  for (const [name, g] of Object.entries(cfg.groups || {})) {
    for (const row of g?.env || []) {
      if (row.key && !/^[A-Za-z_][\w.]*$/.test(row.key)) errors.push(`Grup "${name}": "${row.key}" geçerli bir env adı değil.`);
    }
    for (const l of g?.links || []) {
      if (!l.url) continue;
      try {
        new URL(l.url);
      } catch {
        errors.push(`Grup "${name}": "${l.url}" geçerli bir link değil.`);
      }
    }
  }
  return errors;
}

// ---------- eşleştirme ----------

function escapeRe(s) {
  return s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

export function globMatch(pattern, value) {
  if (pattern === '*') return true;
  const re = new RegExp('^' + String(pattern).split('*').map(escapeRe).join('.*') + '$', 'i');
  return re.test(value ?? '');
}

export const byId = (list, id) => list.find((x) => x.id === id) || null;

/** Hesap kapsamı: kayıt id'si ya da kayıt adına uyan joker desenler. Boş = tümü. */
export function accountMatches(account, profile) {
  const list = account.profiles;
  if (!list || !list.length) return true;
  return list.some((p) => globMatch(p, profile.id) || globMatch(p, profile.name || ''));
}

/** Kayda uyan hesaplar; kayda özel olanlar önce, "tümü" olanlar en sonda. */
export function accountsFor(cfg, profile) {
  if (!profile) return [];
  const rank = (a) => {
    const list = a.profiles || [];
    if (!list.length || list.includes('*')) return 0;
    return list.includes(profile.id) ? 2 : 1;
  };
  return cfg.accounts
    .filter((a) => accountMatches(a, profile))
    .sort((x, y) => rank(y) - rank(x));
}

function normHost(host) {
  return ['127.0.0.1', '[::1]', '::1', '0.0.0.0'].includes(host) ? 'localhost' : host;
}

export function originKey(url) {
  try {
    const u = new URL(url);
    const port = u.port || (u.protocol === 'https:' ? '443' : '80');
    return `${u.protocol}//${normHost(u.hostname)}:${port}`;
  } catch {
    return null;
  }
}

/** Bu adreste çalışabilecek kayıtlar (aynı uygulamanın farklı ortamları). */
export function profilesForUrl(cfg, url) {
  const key = originKey(url);
  if (!key) return [];
  return cfg.profiles.filter((p) => originKey(p.url) === key);
}

export function fillTemplate(str, vars) {
  return String(str).replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m));
}

export function loginSpec(profile) {
  return { ...DEFAULT_LOGIN, ...(profile.login || {}) };
}

/**
 * Grubun bir ortak env satırı / linki bu kayda uygulanıyor mu?
 * item.profiles yoksa gruptaki tüm kayıtlar; varsa sadece listedeki kayıt id'leri.
 * Böylece aynı adda birden fazla link (ya da aynı anahtarda env satırı) farklı kayıtlara gidebilir.
 */
export function itemApplies(item, profile) {
  return !Array.isArray(item?.profiles) || item.profiles.includes(profile.id);
}

/** Kayda grubundan gelen ortak env satırları (Ayarlar → Gruplar). */
export function groupEnvRows(cfg, profile) {
  const g = profile?.group && cfg?.groups?.[profile.group];
  if (!g) return [];
  return (g.env || []).filter((r) => itemApplies(r, profile));
}

/**
 * Kayda verilecek env: önce grubun ortak satırları, sonra kaydın kendi satırları
 * (aynı anahtar varsa kaydınki geçerli). cfg verilmezse sadece kaydın satırları.
 */
export function envObject(profile, cfg) {
  const out = {};
  for (const row of [...groupEnvRows(cfg, profile), ...(profile.env || [])]) {
    if (row.key && !row.off) out[row.key] = row.value ?? '';
  }
  return out;
}

export function portOf(url) {
  try {
    const u = new URL(url);
    return Number(u.port || (u.protocol === 'https:' ? 443 : 80));
  } catch {
    return null;
  }
}

export function withPort(url, port) {
  const u = new URL(url);
  u.port = String(port);
  return u.href.replace(/\/$/, '');
}

/**
 * Kaydın farklı portta nasıl başlatılacağı.
 * mode: 'env' → PORT ortam değişkeni (Next.js, CRA, Express)
 *       'arg' → komutun sonuna argüman eklenir, örn. "--port {port}" (Vite)
 *       'off' → farklı portta başlatma kapalı
 */
export function altPortOf(profile) {
  const a = profile.altPort || {};
  return { mode: a.mode || 'env', arg: a.arg || '--port {port}', env: a.env || 'PORT' };
}

/** Agent'a gönderilecek başlatma tanımı. port verilirse kayıt o portta başlatılır. */
export function runSpec(profile, { port, cfg } = {}) {
  let command = profile.command || 'npm run dev';
  const env = envObject(profile, cfg);
  let url = profile.url;
  if (port && port !== portOf(profile.url)) {
    const alt = altPortOf(profile);
    url = withPort(profile.url, port);
    if (alt.mode === 'arg') {
      const arg = fillTemplate(alt.arg, { port });
      // npm run, script'e argüman geçirmek için "--" ister; yarn/pnpm istemez
      const sep = /^npm run\b/.test(command.trim()) && !/^--(\s|$)/.test(arg.trim()) && !/\s--(\s|$)/.test(command) ? ' --' : '';
      command = `${command}${sep} ${arg}`;
    } else {
      env[alt.env] = String(port);
    }
  }
  return {
    id: profile.id,
    cwd: profile.cwd,
    command,
    env,
    url,
    meta: { profileId: profile.id, name: profile.name, port: portOf(url), altPort: url !== profile.url },
  };
}

/** Global network ayarları + kayda özel override (profile.network). */
export function netSettings(cfg, profile) {
  const g = cfg.network || DEFAULT_NETWORK;
  const p = profile?.network || {};
  return {
    ...g,
    enabled: g.enabled !== false && p.enabled !== false,
    include: p.include || g.include || ['*'],
    exclude: [...(g.exclude || []), ...(p.exclude || [])],
  };
}

export function netUrlAllowed(settings, url) {
  const bare = String(url).split(/[?#]/)[0];
  if (!/^https?:/i.test(bare)) return false;
  if ((settings.exclude || []).some((p) => globMatch(p, bare))) return false;
  return (settings.include || ['*']).some((p) => globMatch(p, bare));
}

export function groupsOf(cfg) {
  const map = new Map();
  for (const p of cfg.profiles) {
    const g = p.group || 'Kayıtlar';
    if (!map.has(g)) map.set(g, []);
    map.get(g).push(p);
  }
  return map;
}

/** Kayda grubundan gelen ortak linkler (Ayarlar → Gruplar). */
export function groupLinks(cfg, profile) {
  const g = profile?.group && cfg?.groups?.[profile.group];
  if (!g) return [];
  return (g.links || []).filter((l) => itemApplies(l, profile));
}

/**
 * Kaydın hızlı linkleri (boş olanlar hariç): önce kaydın kendi linkleri, sonra grubun ortak linkleri.
 * Kayıtta aynı adda (ya da aynı adreste) bir link varsa grubunki atlanır. cfg verilmezse sadece kaydınkiler.
 */
export function linksOf(profile, cfg) {
  const own = (profile.links || []).filter((l) => l.url).map((l) => ({ label: l.label || hostLabel(l.url), url: l.url }));
  const labels = new Set(own.map((l) => l.label.toLocaleLowerCase('tr')));
  const urls = new Set(own.map((l) => l.url));
  const inherited = groupLinks(cfg, profile)
    .filter((l) => l.url)
    .map((l) => ({ label: l.label || hostLabel(l.url), url: l.url, group: profile.group }))
    .filter((l) => {
      const k = l.label.toLocaleLowerCase('tr');
      if (labels.has(k) || urls.has(l.url)) return false;
      labels.add(k); // grupta aynı adda iki link bu kayda düşerse ilki kalır
      urls.add(l.url);
      return true;
    });
  return [...own, ...inherited];
}

function hostLabel(url) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
