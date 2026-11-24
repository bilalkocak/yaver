import {
  loadConfig,
  saveConfig,
  validateConfig,
  normalizeConfig,
  EXAMPLE_CONFIG,
  DEFAULT_NETWORK,
  PALETTE,
  accountMatches,
  groupEnvRows,
  groupLinks,
  itemApplies,
  altPortOf,
  runSpec,
  portOf,
} from '../lib/config.js';
import * as agent from '../lib/agent.js';
import { parseDotenv, mergeEnv, toDotenv } from '../lib/dotenv.js';
import { analyzeTurbo } from '../lib/turbo.js';
import { h, download, copyText } from '../lib/ui.js';
import { field, text, number, secret, toggle, lines, chips, scope, rows, slugify, uniqueId } from './fields.js';

const $ = (s) => document.querySelector(s);

let cfg;
let savedJson = '';
let section = 'profiles';
let jsonDraft = null; // JSON bölümünde uygulanmamış metin
const openCards = new WeakSet();
const autoId = new WeakSet(); // adından otomatik id alan yeni kayıtlar
const inspected = new WeakMap(); // kayıt → agent klasör inceleme sonucu

const SECTIONS = [
  ['profiles', 'Kayıtlar', () => cfg.profiles.length],
  ['groups', 'Gruplar', () => groupNames().length],
  ['accounts', 'Hesaplar', () => cfg.accounts.length],
  null,
  ['network', 'Network'],
  ['general', 'Genel'],
  ['json', 'JSON'],
];

// ---------- genel yardımcılar ----------

/** Bir kartı kendi kendini yeniden çizebilen bir eleman olarak bağlar. */
function mount(build) {
  let el = build(redraw);
  function redraw() {
    const next = build(redraw);
    el.replaceWith(next);
    el = next;
  }
  return el;
}

function setOrDelete(obj, key, value) {
  const empty = value === '' || value === null || value === undefined || (Array.isArray(value) && !value.length);
  if (empty) delete obj[key];
  else obj[key] = value;
}

const ensure = (obj, key) => (obj[key] ||= {});

function changed() {
  $('#dirty').hidden = !(JSON.stringify(cfg) !== savedJson || jsonDraft !== null);
  renderNav();
}

function message(kind, msg, list) {
  const box = $('#messages');
  box.replaceChildren(h('div', { class: `msg ${kind}` }, msg, list?.length ? h('ul', {}, list.map((x) => h('li', {}, x))) : null));
  if (kind === 'ok') setTimeout(() => box.replaceChildren(), 3000);
}

function warnings(c) {
  const out = [];
  for (const p of c.profiles) {
    const n = `Kayıt "${p.name || p.id}"`;
    if (!p.cwd) out.push(`${n}: klasör seçilmemiş (başlatılamaz).`);
    if (!p.command) out.push(`${n}: başlatma komutu yok.`);
  }
  for (const a of c.accounts) {
    const n = `Hesap "${a.label || a.id}"`;
    if (!a.password) out.push(`${n}: şifre girilmemiş.`);
    if (!c.profiles.some((p) => accountMatches(a, p))) out.push(`${n}: hiçbir kayıtta görünmüyor.`);
  }
  return out;
}

function moveItem(list, i, dir) {
  const j = i + dir;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
}

function renameProfileRef(oldId, newId) {
  if (!oldId || oldId === newId) return;
  for (const a of cfg.accounts) if (a.profiles) a.profiles = a.profiles.map((x) => (x === oldId ? newId : x));
  for (const g of Object.values(cfg.groups || {})) {
    for (const item of [...(g.env || []), ...(g.links || [])]) if (item.profiles) item.profiles = item.profiles.map((x) => (x === oldId ? newId : x));
  }
}

function agentError(e) {
  if (e.code === 'OFFLINE') return 'Bunun için agent çalışıyor olmalı (node agent/yaver-agent.mjs).';
  if (e.code === 'BAD_TOKEN') return 'Agent token’ı yanlış. Genel → Agent bölümünden düzelt.';
  return e.message;
}

// ---------- navigasyon ----------

function renderNav() {
  $('#nav').replaceChildren(
    ...SECTIONS.map((s) =>
      s
        ? h('a', { href: `#${s[0]}`, class: section === s[0] ? 'on' : '' }, s[1], s[2] ? h('span', { class: 'n' }, s[2]()) : null)
        : h('div', { class: 'sep' })
    )
  );
}

function go(next) {
  if (section === 'json' && next !== 'json' && jsonDraft !== null && !applyJson()) {
    history.replaceState(null, '', '#json'); // hashchange tetiklemeden geri dön, hata mesajı kalsın
    renderNav();
    return;
  }
  section = SECTIONS.some((s) => s?.[0] === next) ? next : 'profiles';
  $('#messages').replaceChildren();
  render();
}

function render() {
  renderNav();
  const builders = { profiles: viewProfiles, groups: viewGroups, accounts: viewAccounts, network: viewNetwork, general: viewGeneral, json: viewJson };
  $('#view').replaceChildren(builders[section]());
}

function head(title, desc, ...actions) {
  return h('div', { class: 'v-head' }, h('div', { class: 'grow' }, h('h1', {}, title), desc ? h('p', {}, desc) : null), actions);
}

// ---------- Kayıtlar ----------

let focusProfile = null; // yeni eklenen kayıt: çizilince ilk alanına odaklan

/** Kayıtları gruplarına ayırır (ilk görünme sırasıyla); grupsuzlar en sonda, '' anahtarıyla. */
function profileSections() {
  const map = new Map();
  for (const p of cfg.profiles) {
    const g = p.group || '';
    if (!map.has(g)) map.set(g, []);
    map.get(g).push(p);
  }
  const loose = map.get('');
  if (loose) map.delete(''), map.set('', loose);
  return map;
}

function viewProfiles() {
  const groups = [...new Set(cfg.profiles.map((p) => p.group).filter(Boolean))];
  const sections = profileSections();
  const grouped = groups.length > 0;
  const cards = (list) => list.map((p) => mount((redraw) => profileCard(p, cfg.profiles.indexOf(p), redraw, grouped)));
  return h(
    'div',
    {},
    head(
      'Kayıtlar',
      'Her kayıt bir çalıştırma şekli: klasör + komut + env satırları. Aynı uygulamanın farklı ortamları için ayrı kayıt aç; “Çoğalt” ile kopyalayıp sadece farklı satırları değiştir.',
      h('button', { class: 'primary', onclick: () => addProfile() }, '+ Yeni kayıt')
    ),
    h('datalist', { id: 'groups' }, groups.map((g) => h('option', { value: g }))),
    !cfg.profiles.length
      ? h('div', { class: 'empty' }, 'Henüz kayıt yok. “Yeni kayıt” ile başla.')
      : !grouped
        ? cards(cfg.profiles)
        : [...sections].map(([name, list]) =>
            h(
              'section',
              { class: 'p-group' },
              h(
                'div',
                { class: 'p-group-head' },
                h('h2', { class: name ? '' : 'loose' }, name || 'Grupsuz'),
                h('span', { class: 'n' }, list.length),
                h('span', { class: 'grow' }),
                name ? h('a', { href: '#groups', class: 'small-link', title: `“${name}” grubunun ortak env ve linkleri` }, 'Grup ayarları') : null,
                h('button', { class: 'small ghost', title: name ? `“${name}” grubuna yeni kayıt` : 'Grupsuz yeni kayıt', onclick: () => addProfile(name) }, '+ Kayıt')
              ),
              cards(list)
            )
          )
  );
}

/** Kaydı kendi grubu içinde bir üst/alt kayıtla yer değiştirir. */
function moveProfile(p, dir) {
  const i = cfg.profiles.indexOf(p);
  const g = p.group || '';
  for (let j = i + dir; j >= 0 && j < cfg.profiles.length; j += dir) {
    if ((cfg.profiles[j].group || '') !== g) continue;
    [cfg.profiles[i], cfg.profiles[j]] = [cfg.profiles[j], cfg.profiles[i]];
    return;
  }
}

function addProfile(group = '') {
  const p = {
    id: uniqueId('yeni-kayit', cfg.profiles.map((x) => x.id)),
    name: '',
    group,
    color: PALETTE[cfg.profiles.length % PALETTE.length],
    cwd: '',
    command: '',
    url: 'http://localhost:',
    env: [],
    login: { path: '/login' },
  };
  if (!group) delete p.group;
  // gruba eklenen kayıt grubunun sonuna, grupsuz kayıt listenin sonuna
  const last = group ? cfg.profiles.findLastIndex((x) => x.group === group) : -1;
  cfg.profiles.splice(last >= 0 ? last + 1 : cfg.profiles.length, 0, p);
  openCards.add(p);
  autoId.add(p);
  focusProfile = p;
  changed();
  render();
}

function duplicateProfile(p, index) {
  const copy = structuredClone(p);
  copy.name = `${p.name || p.id} (kopya)`;
  copy.id = uniqueId(slugify(copy.name), cfg.profiles.map((x) => x.id));
  cfg.profiles.splice(index + 1, 0, copy);
  openCards.add(copy);
  autoId.add(copy);
  if (inspected.has(p)) inspected.set(copy, inspected.get(p));
  changed();
  render();
}

function profileCard(p, index, redraw, grouped = false) {
  const open = openCards.has(p);
  const titleEl = h('b', {}, p.name || '(adsız kayıt)');
  const urlEl = h('span', { class: 'mono' }, p.url || '');
  const swatch = h('span', { class: 'swatch', style: { background: p.color || 'var(--muted)' } });
  const envCount = (p.env || []).filter((r) => r.key && !r.off).length;

  const headEl = h(
    'div',
    {
      class: 'card-head',
      onclick: () => {
        if (open) openCards.delete(p);
        else openCards.add(p);
        redraw();
      },
    },
    h('span', { class: 'caret' }, '▸'),
    swatch,
    h('div', { class: 't' }, titleEl, urlEl),
    p.group && !grouped ? h('span', { class: 'badge' }, p.group) : null,
    h('span', { class: 'sum' }, [p.command, `${envCount} env`].filter(Boolean).join(' · ')),
    h(
      'div',
      { class: 'acts', onclick: (e) => e.stopPropagation() },
      h('button', { class: 'icon ghost', title: 'Yukarı', onclick: () => (moveProfile(p, -1), changed(), render()) }, '↑'),
      h('button', { class: 'icon ghost', title: 'Aşağı', onclick: () => (moveProfile(p, 1), changed(), render()) }, '↓'),
      h('button', { class: 'icon ghost', title: 'Çoğalt', onclick: () => duplicateProfile(p, index) }, '⧉'),
      h(
        'button',
        {
          class: 'icon ghost danger',
          title: 'Sil',
          onclick: () => {
            if (!confirm(`"${p.name || p.id}" kaydı silinsin mi?`)) return;
            cfg.profiles.splice(index, 1);
            changed();
            render();
          },
        },
        '🗑'
      )
    )
  );
  if (!open) return h('div', { class: 'card' }, headEl);

  let idInput;
  let urlInvalid = false;
  try {
    const u = new URL(p.url);
    urlInvalid = ['localhost', '127.0.0.1'].includes(u.hostname) && !u.port;
  } catch {
    urlInvalid = true;
  }

  const colorInput = h('input', { type: 'color', value: p.color || '#64748b' });
  const setColor = (c) => {
    p.color = c;
    colorInput.value = c;
    swatch.style.background = c;
    changed();
  };
  colorInput.addEventListener('input', () => setColor(colorInput.value));

  const body = h(
    'div',
    { class: 'card-body' },
    h(
      'fieldset',
      {},
      h('legend', {}, 'Genel'),
      h(
        'div',
        { class: 'grid' },
        field(
          'Ad',
          text(p.name, (v) => {
            p.name = v;
            titleEl.textContent = v || '(adsız kayıt)';
            if (autoId.has(p)) {
              const next = uniqueId(slugify(v) || 'yeni-kayit', cfg.profiles.filter((x) => x !== p).map((x) => x.id));
              renameProfileRef(p.id, next);
              p.id = next;
              idInput.value = next;
            }
            changed();
          }, { placeholder: 'Shop User · Acme UAT' }),
          'Ortamı da ada yaz; arama ve sayfadaki bant bu adı kullanır.'
        ),
        field(
          'Renk',
          h(
            'div',
            { class: 'inline' },
            colorInput,
            h('div', { class: 'palette' }, PALETTE.map((c) => h('button', { type: 'button', class: 'sw-btn', style: { background: c }, title: c, onclick: () => setColor(c) })))
          ),
          'Sayfadaki bant ve launcher’da. UAT gibi riskli ortamlara kırmızı ver.'
        ),
        field('Grup', text(p.group, (v) => (setOrDelete(p, 'group', v), changed()), { placeholder: 'Shop', list: 'groups', onChange: () => render() }), h('span', {}, 'Burada, popup’ta ve launcher’da kayıtları gruplar. Gruptaki tüm kayıtlara ortak env ve link: ', h('a', { href: '#groups' }, 'Gruplar'), '.')),
        field(
          'Adres',
          text(p.url, (v) => {
            p.url = v;
            urlEl.textContent = v;
            changed();
          }, { mono: true, placeholder: 'http://localhost:4201', onChange: () => redraw() }),
          'Uygulamanın tarayıcıda açıldığı adres (port dahil).',
          { invalid: urlInvalid }
        )
      )
    ),
    runFieldset(p, redraw),
    envFieldset(p),
    h(
      'fieldset',
      {},
      h('legend', {}, 'Hızlı linkler'),
      inheritedLinks(p),
      field(
        '',
        rows(p.links, [{ key: 'label', placeholder: 'ad, örn. Sunucu, Swagger' }, { key: 'url', placeholder: 'https://…', mono: true }], (v) => (setOrDelete(p, 'links', v), changed()), { addLabel: 'Link ekle' }),
        'Kartlarda, popup’ta ve terminalde (/kayıt /sunucu) görünür. Sunucu adresi, Swagger, Kibana gibi.',
        { wide: true }
      )
    ),
    loginFieldset(p),
    h(
      'fieldset',
      {},
      h('legend', {}, 'Network kaydı'),
      toggle(p.network?.enabled !== false, (v) => {
        if (v) {
          if (p.network) delete p.network.enabled;
        } else ensure(p, 'network').enabled = false;
        if (p.network && !Object.keys(p.network).length) delete p.network;
        changed();
      }, 'Bu kaydın API isteklerini kaydet'),
      h(
        'details',
        {},
        h('summary', { class: 'f-hint', style: { cursor: 'pointer', margin: '6px 0' } }, 'Kayda özel URL filtreleri'),
        h(
          'div',
          { class: 'grid' },
          field('Sadece bunları kaydet', lines(p.network?.include, (v) => {
            setOrDelete(ensure(p, 'network'), 'include', v);
            if (!Object.keys(p.network).length) delete p.network;
            changed();
          }, { placeholder: '*/api/*', rows: 3 }), 'Her satır bir desen. Boşsa genel ayar kullanılır.'),
          field('Ayrıca hariç tut', lines(p.network?.exclude, (v) => {
            setOrDelete(ensure(p, 'network'), 'exclude', v);
            if (!Object.keys(p.network).length) delete p.network;
            changed();
          }, { placeholder: '*/health', rows: 3 }), 'Genel hariç tutma listesine eklenir.')
        )
      )
    ),
    h('div', { class: 'f-hint', style: { paddingTop: '10px' } }, 'ID: ', (idInput = text(p.id, null, {
      mono: true,
      onChange: (v) => {
        const next = slugify(v) || p.id;
        const taken = cfg.profiles.filter((x) => x !== p).map((x) => x.id);
        const finalId = taken.includes(next) ? uniqueId(next, taken) : next;
        autoId.delete(p);
        renameProfileRef(p.id, finalId);
        p.id = finalId;
        idInput.value = finalId;
        changed();
      },
    })))
  );
  idInput.classList.add('id-input');
  if (focusProfile === p) {
    focusProfile = null;
    setTimeout(() => body.querySelector('input')?.focus(), 0);
  }
  return h('div', { class: 'card open' }, headEl, body);
}

const inspectTried = new WeakSet();

/** Komut Turborepo üzerinden çalışıyorsa: env'lerin süzüleceği uyarısı + tek tıkla düzeltmeler. */
function turboWarning(p, info, redraw) {
  const t = analyzeTurbo(p.command, info?.exists ? info.scripts : {}, info?.packageManager);
  if (!t) return null;
  const set = (cmd) => {
    p.command = cmd;
    changed();
    redraw();
    message('ok', `Komut “${cmd}” olarak değişti. Kaydet’e bas, sonra kaydı yeniden başlat.`);
  };
  return h(
    'div',
    { class: 'turbo-warn field wide' },
    h('b', {}, '⚠ Bu komut Turborepo üzerinden çalışıyor'),
    h(
      'div',
      {},
      t.viaScript ? [h('code', {}, t.viaScript), ' script’i → ', h('code', {}, t.turboCmd), '. '] : [h('code', {}, t.turboCmd), '. '],
      'Turbo, turbo.json’da tanımlanmayan env’leri uygulamaya geçirmez; ',
      h('code', {}, 'NEXT_PUBLIC_'),
      ' dışındakiler (örn. PRODUCT_NAME, API_BASE_URL) ulaşmaz ve projedeki .env devreye girer.'
    ),
    h(
      'div',
      { class: 'inline', style: { flexWrap: 'wrap' } },
      t.bypass
        ? h('button', { type: 'button', class: 'primary', onclick: () => set(t.bypass), title: 'Önerilen: turbo aradan çıkar, env’ler doğrudan uygulamaya gider' }, 'Turbo’yu atla: ', h('code', {}, t.bypass))
        : null,
      h('button', { type: 'button', onclick: () => set(t.loose), title: 'Turbo kalır ama tüm env’leri geçirir' }, 'Turbo kalsın: ', h('code', {}, '--env-mode=loose'), ' ekle')
    )
  );
}

function runFieldset(p, redraw) {
  const info = inspected.get(p);
  // Turbo kontrolü için script'leri bilmek gerekiyor: klasör seçiliyse bir kez sessizce incele
  if (p.cwd && !info && !inspectTried.has(p)) {
    inspectTried.add(p);
    agent
      .inspect(cfg.agent, p.cwd)
      .then((r) => {
        inspected.set(p, r);
        redraw();
      })
      .catch(() => {});
  }
  const scripts = info?.exists ? Object.keys(info.scripts || {}) : [];
  const runCmd = (s) => (info?.packageManager === 'yarn' ? `yarn run ${s}` : `${info?.packageManager || 'npm'} run ${s}`);

  const doInspect = async () => {
    if (!p.cwd) return;
    try {
      const r = await agent.inspect(cfg.agent, p.cwd);
      inspected.set(p, r);
      if (!r.exists) message('error', `Klasör bulunamadı: ${r.cwd}`);
    } catch (e) {
      message('error', agentError(e));
    }
    redraw();
  };

  const pickBtn = h('button', { type: 'button', class: 'primary' }, 'Seç…');
  pickBtn.addEventListener('click', async () => {
    pickBtn.disabled = true;
    pickBtn.textContent = 'Pencere açık…';
    try {
      const r = await agent.pickFolder(cfg.agent, p.cwd);
      if (r.path) {
        p.cwd = r.path;
        changed();
        await doInspect();
        return;
      }
    } catch (e) {
      message('error', agentError(e));
    }
    pickBtn.disabled = false;
    pickBtn.textContent = 'Seç…';
  });

  return h(
    'fieldset',
    {},
    h('legend', {}, 'Çalıştırma'),
    h(
      'div',
      { class: 'grid' },
      field(
        'Klasör',
        h(
          'div',
          { class: 'inline' },
          text(p.cwd, (v) => (setOrDelete(p, 'cwd', v), changed()), { mono: true, placeholder: '~/projects/shop', onChange: () => doInspect() }),
          pickBtn
        ),
        '“Seç…” macOS klasör penceresini açar (agent gerekli). Yolu elle de yazabilirsin.',
        { wide: true }
      ),
      info?.exists && scripts.length
        ? h(
            'div',
            { class: 'inspect field wide' },
            h('div', { class: 'chips' }, h('span', { class: 'muted' }, `${info.name || 'package.json'} script’leri:`), scripts.map((s) =>
              h('button', { type: 'button', class: `chip ${p.command === runCmd(s) ? 'on' : ''}`, title: info.scripts[s], onclick: () => ((p.command = runCmd(s)), changed(), redraw()) }, s)
            ))
          )
        : null,
      field(
        'Başlatma komutu',
        text(p.command, (v) => (setOrDelete(p, 'command', v), changed()), { mono: true, placeholder: 'yarn run dev:admin', onChange: () => redraw() }),
        'Aşağıdaki env satırları bu komuta ortam değişkeni olarak verilir.',
        { wide: true }
      ),
      turboWarning(p, info, redraw),
      altPortField(p, redraw)
    )
  );
}

/** Varsayılan port doluyken "Ayrı portta başlat": port uygulamaya nasıl iletilsin? */
function altPortField(p, redraw) {
  const alt = altPortOf(p);
  const sel = h(
    'select',
    {},
    [
      ['env', 'PORT ortam değişkeni (Next.js, CRA, Express)'],
      ['arg', 'Komuta argüman ekle (Vite vb.)'],
      ['off', 'Kapalı'],
    ].map(([v, l]) => h('option', { value: v, selected: alt.mode === v }, l))
  );
  sel.addEventListener('change', () => {
    p.altPort = { ...(p.altPort || {}), mode: sel.value };
    if (sel.value === 'env') delete p.altPort.arg;
    if (sel.value === 'env' && Object.keys(p.altPort).length === 1) delete p.altPort;
    changed();
    redraw();
  });
  const preview = runSpec({ ...p, command: p.command || 'npm run dev' }, { port: (portOf(p.url) || 3000) + 1 });
  return h(
    'div',
    { class: 'field wide' },
    h('span', { class: 'f-label' }, 'Ayrı portta başlatma'),
    h(
      'div',
      { class: 'inline' },
      sel,
      alt.mode === 'arg'
        ? text(p.altPort?.arg, (v) => {
            p.altPort = { ...(p.altPort || {}), mode: 'arg' };
            setOrDelete(p.altPort, 'arg', v);
            changed();
          }, { mono: true, placeholder: '--port {port}', onChange: () => redraw() })
        : null
    ),
    h(
      'span',
      { class: 'f-hint' },
      alt.mode === 'off'
        ? 'Bu kayıt sadece kendi adresinde başlatılır.'
        : [
            'Varsayılan port doluyken popup ve launcher’da “Ayrı portta” butonu çıkar; boştaki ilk porta başlatılır. Örnek: ',
            h('code', {}, alt.mode === 'env' ? `PORT=${preview.meta.port} ${preview.command}` : preview.command),
          ]
    )
  );
}

function envFieldset(p) {
  return h('fieldset', {}, h('legend', {}, 'Env satırları'), mount((redraw) => h('div', {}, inheritedEnv(p, redraw), envEditor(p, redraw))));
}

/** Kaydın grubundan gelen ortak linkler (salt okunur; kayıtta aynı ad/adres varsa kaydınki geçer). */
function inheritedLinks(p) {
  if (!p.group) return null;
  const list = groupLinks(cfg, p).filter((l) => l.url);
  if (!list.length) return null;
  const own = (p.links || []).filter((l) => l.url);
  const overridden = (l) => own.some((o) => o.url === l.url || (l.label && (o.label || '').toLocaleLowerCase('tr') === l.label.toLocaleLowerCase('tr')));
  return h(
    'div',
    { class: 'inherited' },
    h('div', { class: 'inh-head' }, h('span', {}, `“${p.group}” grubundan gelen linkler`), h('a', { href: '#groups' }, 'Grubu düzenle →')),
    list.map((l) =>
      h(
        'div',
        { class: `inh-row ${overridden(l) ? 'over' : ''}` },
        h('code', { class: 'k' }, l.label || '—'),
        h('span', { class: 'eq' }, '→'),
        h('code', { class: 'v', title: l.url }, l.url),
        overridden(l) ? h('span', { class: 'tag', title: 'Bu kayıtta aynı adda ya da adreste bir link var' }, 'bu kayıtta değiştirildi') : h('span', {})
      )
    )
  );
}

/** Kaydın grubundan gelen ortak env satırları (salt okunur; istenirse kayıtta ezilir). */
function inheritedEnv(p, redraw) {
  if (!p.group) return null;
  const rows = groupEnvRows(cfg, p).filter((r) => r.key && !r.off);
  if (!rows.length) {
    return h('div', { class: 'f-hint', style: { marginBottom: '10px' } }, `“${p.group}” grubundan bu kayda gelen ortak env satırı yok. `, h('a', { href: '#groups' }, 'Gruplar’dan ekle'));
  }
  const own = new Set((p.env || []).filter((r) => r.key && !r.off).map((r) => r.key));
  return h(
    'div',
    { class: 'inherited' },
    h('div', { class: 'inh-head' }, h('span', {}, `“${p.group}” grubundan gelen`), h('a', { href: '#groups' }, 'Grubu düzenle →')),
    rows.map((r) =>
      h(
        'div',
        { class: `inh-row ${own.has(r.key) ? 'over' : ''}` },
        h('code', { class: 'k' }, r.key),
        h('span', { class: 'eq' }, '='),
        h('code', { class: 'v' }, r.value),
        own.has(r.key)
          ? h('span', { class: 'tag', title: 'Aşağıdaki satırlarda bu kayda özel bir değer var' }, 'bu kayıtta değiştirildi')
          : h('button', { type: 'button', class: 'link', onclick: () => (p.env.push({ key: r.key, value: r.value }), changed(), redraw()) }, 'Bu kayıtta değiştir')
      )
    )
  );
}

/**
 * Env satırları düzenleyicisi. p: env dizisi olan herhangi bir nesne (kayıt ya da grup).
 * opts.allowFile: projedeki .env'den alma (kayıtlar için), opts.onChange: her değişiklikte, opts.hint: alttaki açıklama.
 */
function envEditor(p, redraw, opts = {}) {
  const touch = () => {
    opts.onChange?.();
    changed();
  };
  if (!p.env) p.env = [];
  const info = inspected.get(p);
  let panel = envEditor.panel?.get(p) || null; // 'paste' | 'file' | null
  const setPanel = (v) => {
    (envEditor.panel ||= new WeakMap()).set(p, v);
    redraw();
  };

  const rowsEl = p.env.map((row, i) => {
    const on = h('input', { type: 'checkbox', checked: !row.off, title: 'Kapalı satırlar gönderilmez' });
    on.addEventListener('change', () => {
      if (on.checked) delete row.off;
      else row.off = true;
      touch();
      redraw();
    });
    const key = text(row.key, (v) => {
      row.key = v.trim();
      key.classList.toggle('invalid', !!row.key && !/^[A-Za-z_][\w.]*$/.test(row.key));
      touch();
    }, { mono: true, placeholder: 'VITE_API_URL' });
    const value = text(row.value, (v) => ((row.value = v), touch()), { mono: true, placeholder: 'değer' });
    const sc = opts.scope ? opts.scope.itemScope(row, opts.scope.members, touch, redraw) : null;
    return [
      h(
        'div',
        { class: `env-row ${row.off ? 'off' : ''} ${sc ? 'scoped' : ''}` },
        on,
        key,
        h('span', { class: 'eq' }, '='),
        value,
        sc?.btn,
        h('button', { type: 'button', class: 'icon ghost', title: 'Yukarı', onclick: () => (moveItem(p.env, i, -1), touch(), redraw()) }, '↑'),
        h('button', { type: 'button', class: 'icon ghost danger', title: 'Sil', onclick: () => (p.env.splice(i, 1), touch(), redraw()) }, '×')
      ),
      sc?.panel,
    ];
  });

  let panelEl = null;
  if (panel === 'paste') {
    const ta = h('textarea', { rows: 6, class: 'mono', placeholder: 'VITE_API_URL=https://...\nVITE_TENANT=acme', spellcheck: 'false' });
    const apply = (replace) => {
      const parsed = parseDotenv(ta.value);
      if (!parsed.length) return message('warn', 'Yapıştırılan metinde KEY=değer satırı bulunamadı.');
      p.env = replace ? parsed : mergeEnv(p.env, parsed);
      touch();
      setPanel(null);
    };
    panelEl = h(
      'div',
      { class: 'inspect' },
      h('div', {}, '.env içeriğini yapıştır. Aynı anahtarlar güncellenir, yeniler eklenir.'),
      ta,
      h('div', { class: 'inline' }, h('button', { type: 'button', class: 'primary', onclick: () => apply(false) }, 'Ekle / güncelle'), h('button', { type: 'button', onclick: () => apply(true) }, 'Tümünü değiştir'), h('button', { type: 'button', class: 'ghost', onclick: () => setPanel(null) }, 'Vazgeç'))
    );
    setTimeout(() => ta.focus(), 0);
  } else if (panel === 'file') {
    const files = info?.exists ? info.envFiles : null;
    panelEl = h(
      'div',
      { class: 'inspect' },
      !p.cwd
        ? h('div', {}, 'Önce klasör seç.')
        : !files
          ? h('div', {}, 'Klasör inceleniyor… (agent gerekli)')
          : files.length
            ? [
                h('div', {}, 'Hangi dosyadan alınsın? Aynı anahtarlar güncellenir, yeniler eklenir.'),
                h('div', { class: 'chips' }, files.map((f) =>
                  h('button', {
                    type: 'button',
                    class: 'chip',
                    onclick: async () => {
                      try {
                        const r = await agent.readEnv(cfg.agent, p.cwd, f);
                        p.env = mergeEnv(p.env, r.entries);
                        touch();
                        message('ok', `${f} dosyasından ${r.entries.length} satır alındı.`);
                        setPanel(null);
                      } catch (e) {
                        message('error', agentError(e));
                      }
                    },
                  }, f)
                )),
              ]
            : h('div', {}, 'Klasörde .env dosyası bulunamadı.'),
      h('div', {}, h('button', { type: 'button', class: 'ghost', onclick: () => setPanel(null) }, 'Vazgeç'))
    );
    if (p.cwd && !info) {
      agent.inspect(cfg.agent, p.cwd).then((r) => {
        inspected.set(p, r);
        redraw();
      }).catch((e) => message('error', agentError(e)));
    }
  }

  return h(
    'div',
    { class: 'env-editor' },
    p.env.length ? h('div', { class: 'env-rows' }, rowsEl) : h('div', { class: 'muted', style: { fontSize: '13px', marginBottom: '6px' } }, 'Henüz env satırı yok.'),
    h(
      'div',
      { class: 'env-actions' },
      h('button', {
        type: 'button',
        class: 'link',
        onclick: () => {
          p.env.push({ key: '', value: '' });
          touch();
          redraw();
          setTimeout(() => [...document.querySelectorAll('.env-row input.mono')].filter((x) => !x.value).shift()?.focus(), 0);
        },
      }, '+ Satır ekle'),
      h('button', { type: 'button', class: 'link', onclick: () => setPanel(panel === 'paste' ? null : 'paste') }, 'Toplu yapıştır'),
      opts.allowFile === false ? null : h('button', { type: 'button', class: 'link', onclick: () => setPanel(panel === 'file' ? null : 'file') }, 'Projedeki .env dosyasından al'),
      p.env.length ? h('button', { type: 'button', class: 'link', onclick: async () => (await copyText(toDotenv(p.env))) && message('ok', '.env olarak kopyalandı.') }, '.env olarak kopyala') : null
    ),
    panelEl,
    h('div', { class: 'f-hint' }, opts.hint || 'Bu değerler komuta ortam değişkeni olarak verilir ve projedeki .env dosyalarındaki aynı adlı değerlerin önüne geçer (Vite, CRA).')
  );
}

function loginFieldset(p) {
  const login = ensure(p, 'login');
  const clearAll = ['localStorage', 'sessionStorage', 'indexedDB', 'cookies'];
  return h(
    'fieldset',
    {},
    h('legend', {}, 'Otomatik giriş'),
    h(
      'div',
      { class: 'grid' },
      field('Giriş sayfası yolu', text(login.path, (v) => (setOrDelete(login, 'path', v), changed()), { mono: true, placeholder: '/login' })),
      field('Gönder butonu', text(login.submit, (v) => (setOrDelete(login, 'submit', v), changed()), { mono: true, placeholder: 'otomatik' }), 'CSS seçici. Boşsa form gönderilir.'),
      field('Kullanıcı adı alanı', text(login.username, (v) => (setOrDelete(login, 'username', v), changed()), { mono: true, placeholder: 'otomatik (email / username alanı)' }), 'CSS seçici, örn. input[name=email]'),
      field('Şifre alanı', text(login.password, (v) => (setOrDelete(login, 'password', v), changed()), { mono: true, placeholder: 'otomatik (input[type=password])' })),
      field(
        'Ek alanlar',
        rows(login.extra, [{ key: 'selector', placeholder: 'seçici, örn. select[name=tenant]', mono: true }, { key: 'value', placeholder: 'değer, örn. {VITE_TENANT}', mono: true }], (v) => (setOrDelete(login, 'extra', v), changed()), { addLabel: 'Alan ekle' }),
        h('span', {}, 'Değerde env adları yer tutucu olarak kullanılabilir: ', h('code', {}, '{VITE_TENANT}'), '.'),
        { wide: true }
      ),
      field(
        'Girişten önce temizle',
        chips(login.clear || clearAll, clearAll.map((id) => ({ id, name: id })), (v) => {
          if (v.length === clearAll.length) delete login.clear;
          else login.clear = v;
          changed();
        }),
        'Cookie’ler porta değil host’a bağlıdır; temizlemek localhost’taki diğer uygulamaları da etkiler.',
        { wide: true }
      )
    )
  );
}

// ---------- Gruplar ----------

function groupNames() {
  return [...new Set([...cfg.profiles.map((p) => p.group).filter(Boolean), ...Object.keys(cfg.groups || {})])];
}

/** Grupta env satırı ya da link kalmadıysa grup kaydını kaldırır. */
function pruneGroup(name) {
  const g = cfg.groups[name];
  if (!g) return;
  if (!g.links?.length) delete g.links;
  if (!g.env?.length && !g.links) delete cfg.groups[name];
  else if (!g.env) g.env = [];
}

/**
 * Grubun env ve link dizilerine kararlı bir erişim: cfg.groups[ad].env / .links'i okur/yazar.
 * Grup henüz kayıtlı değilse satırlar geçici dizilerde tutulur, ilk değişiklikte cfg'ye yazılır;
 * env satırları da linkler de boşalınca grup kaydı kalkar.
 */
const groupOwners = new Map();
function groupOwner(name) {
  if (!groupOwners.has(name)) {
    const pending = { env: [], links: [] };
    const owner = {};
    for (const key of ['env', 'links']) {
      Object.defineProperty(owner, key, {
        get: () => (cfg.groups?.[name] ? cfg.groups[name][key] || [] : pending[key]),
        set: (rows) => {
          pending[key] = rows;
          cfg.groups[name] = { env: [], ...(cfg.groups[name] || {}), [key]: rows };
          pruneGroup(name);
        },
      });
    }
    groupOwners.set(name, owner);
  }
  return groupOwners.get(name);
}

const sameScope = (a, b) => JSON.stringify(a.profiles || null) === JSON.stringify(b.profiles || null);

function renameGroup(oldName, newName) {
  if (!newName || newName === oldName) return;
  if (groupNames().includes(newName) && !confirm(`“${newName}” adında bir grup zaten var. İki grup birleştirilsin mi?`)) return render();
  // birleştirmede "tüm kayıtlar" satırları kendi eski grubunun kayıtlarına sabitlenir, öbür grubun kayıtlarına taşmaz
  const idsOf = (n) => cfg.profiles.filter((p) => p.group === n).map((p) => p.id);
  const pin = (items, ids) => (items || []).map((x) => (x.profiles || !ids ? { ...x } : { ...x, profiles: ids }));
  const merging = idsOf(newName).length > 0 && idsOf(oldName).length > 0;
  const oldG = cfg.groups[oldName] || {};
  const newG = cfg.groups[newName] || {};
  const env = [...pin(newG.env, merging && idsOf(newName)), ...pin(oldG.env, merging && idsOf(oldName))];
  const links = [...pin(newG.links, merging && idsOf(newName)), ...pin(oldG.links, merging && idsOf(oldName))];
  const dedupe = (list, same) => list.filter((x, i) => list.findIndex((y) => same(x, y)) === i);
  for (const p of cfg.profiles) if (p.group === oldName) p.group = newName;
  delete cfg.groups[oldName];
  cfg.groups[newName] = {
    ...newG,
    env: dedupe(env, (a, b) => a.key === b.key && a.value === b.value && sameScope(a, b)),
    links: dedupe(links, (a, b) => a.url === b.url && a.label === b.label && sameScope(a, b)),
  };
  pruneGroup(newName);
  groupOwners.delete(oldName);
  groupOwners.delete(newName);
  changed();
  render();
}

function viewGroups() {
  const names = groupNames();
  return h(
    'div',
    {},
    head(
      'Gruplar',
      'Bir gruptaki kayıtlara ortak env satırları ve hızlı linkler ver. Her satır ve link varsayılan olarak gruptaki tüm kayıtlara gider; yanındaki kayıt seçiciyle sadece bazılarına verebilirsin. Böylece aynı adda (örn. Deployment) farklı kayıtlara farklı linkler tanımlanabilir. Kayıtta aynı anahtar ya da link adı varsa kaydınki geçerli olur. Bir kaydın grubu, kayıt ayarlarındaki “Grup” alanından gelir.'
    ),
    names.length
      ? names.map((n) => mount((redraw) => groupCard(n, redraw)))
      : h('div', { class: 'empty' }, 'Henüz grup yok. Kayıtlar’da bir kayda grup adı ver (örn. Shop).')
  );
}

const openScopes = new WeakSet(); // kayıt seçicisi açık olan grup satırları / linkleri

/**
 * Grup satırının (env ya da link) hangi kayıtlara uygulanacağı.
 * item.profiles yoksa tüm kayıtlar. Döner: { btn: özet buton, panel: açıkken chip'ler }.
 */
function itemScope(item, members, touch, redraw) {
  const ids = members.map((p) => p.id);
  const scoped = Array.isArray(item.profiles);
  const sel = scoped ? item.profiles.filter((id) => ids.includes(id)) : ids;
  const open = openScopes.has(item);
  const set = (next) => {
    if (next.length === ids.length && ids.length) delete item.profiles;
    else item.profiles = next;
    touch();
    redraw();
  };
  const names = members.filter((p) => sel.includes(p.id)).map((p) => p.name || p.id);
  const btn = h(
    'button',
    {
      type: 'button',
      class: `small scope-btn ${scoped ? 'on' : ''} ${scoped && !sel.length ? 'none' : ''}`,
      title: scoped ? (names.length ? names.join('\n') : 'Hiçbir kayda uygulanmıyor') : 'Gruptaki tüm kayıtlara uygulanır',
      onclick: () => {
        if (open) openScopes.delete(item);
        else openScopes.add(item);
        redraw();
      },
    },
    !scoped ? 'Tüm kayıtlar' : sel.length ? `${sel.length} kayıt` : 'Hiçbiri',
    open ? ' ▴' : ' ▾'
  );
  const panel = open
    ? h(
        'div',
        { class: 'scope-panel' },
        chips(sel, members.map((p) => ({ id: p.id, name: p.name || p.id, color: p.color || 'var(--accent)' })), set, { emptyLabel: 'Grupta kayıt yok.' }),
        h(
          'div',
          { class: 'inline' },
          h('button', { type: 'button', class: 'link', onclick: () => set(ids) }, 'Tümünü seç'),
          h('button', { type: 'button', class: 'link', onclick: () => set([]) }, 'Hiçbirini seçme'),
          h('span', { class: 'f-hint' }, scoped ? 'Sadece seçili kayıtlara uygulanır; gruba sonradan eklenen kayıtları da buradan seçmen gerekir.' : 'Tümü seçiliyken gruba sonradan eklenen kayıtlar da otomatik dahil olur.')
        )
      )
    : null;
  return { btn, panel };
}

/** Grubun ortak linkleri: ad + adres + kayıt seçici. */
function groupLinksEditor(owner, members, redraw) {
  const list = owner.links;
  const touch = () => {
    owner.links = list;
    changed();
  };
  return h(
    'div',
    { class: 'rows' },
    list.map((l, i) => {
      const sc = itemScope(l, members, touch, redraw);
      return [
        h(
          'div',
          { class: 'kv-row' },
          text(l.label, (v) => ((l.label = v), touch()), { placeholder: 'ad, örn. Deployment, Swagger' }),
          text(l.url, (v) => ((l.url = v), touch()), { placeholder: 'https://…', mono: true }),
          sc.btn,
          h('button', { type: 'button', class: 'icon danger', title: 'Sil', onclick: () => (list.splice(i, 1), touch(), redraw()) }, '×')
        ),
        sc.panel,
      ];
    }),
    h(
      'button',
      {
        type: 'button',
        class: 'link',
        onclick: () => {
          list.push({ label: '', url: '' });
          touch();
          redraw();
          setTimeout(() => [...document.querySelectorAll('.group-links .kv-row input')].filter((x) => !x.value).shift()?.focus(), 0);
        },
      },
      '+ Ortak link ekle'
    )
  );
}

function groupCard(name, redraw) {
  const members = cfg.profiles.filter((p) => p.group === name);
  const owner = groupOwner(name);
  const envCount = owner.env.filter((r) => r.key && !r.off).length;
  const linkCount = owner.links.filter((l) => l.url).length;
  const overrides = owner.env
    .filter((r) => r.key && !r.off)
    .map((r) => [r.key, members.filter((p) => itemApplies(r, p) && (p.env || []).some((x) => x.key === r.key && !x.off))])
    .filter(([, ps]) => ps.length);

  return h(
    'div',
    { class: 'card open' },
    h(
      'div',
      { class: 'card-head', style: { cursor: 'default' } },
      h('div', { class: 't' }, h('b', {}, name), h('span', { class: 'mono' }, `${members.length} kayıt · ${envCount} ortak env · ${linkCount} ortak link`)),
      members.length ? null : h('span', { class: 'badge' }, 'kayıt yok'),
      owner.env.length || owner.links.length
        ? h(
            'div',
            { class: 'acts' },
            h(
              'button',
              {
                class: 'icon ghost danger',
                title: 'Grubun ortak env satırlarını ve linklerini sil',
                onclick: () => {
                  const parts = [owner.env.length ? `${owner.env.length} ortak env satırı` : '', owner.links.length ? `${owner.links.length} ortak linki` : ''].filter(Boolean).join(' ve ');
                  if (!confirm(`“${name}” grubunun ${parts} silinsin mi? Kayıtların kendi satırları ve linkleri etkilenmez.`)) return;
                  owner.env = [];
                  owner.links = [];
                  changed();
                  render();
                },
              },
              '🗑'
            )
          )
        : null
    ),
    h(
      'div',
      { class: 'card-body' },
      h(
        'fieldset',
        {},
        h('legend', {}, 'Grup'),
        h(
          'div',
          { class: 'grid' },
          field('Grup adı', text(name, null, { onChange: (v) => renameGroup(name, v.trim()) }), 'Değiştirirsen bu gruptaki kayıtların grup adı da değişir.'),
          field(
            'Bu gruptaki kayıtlar',
            h(
              'div',
              { class: 'chips' },
              members.length
                ? members.map((p) => h('span', { class: 'chip on', style: { '--chip': p.color || 'var(--accent)' } }, p.name || p.id))
                : h('span', { class: 'muted' }, 'Kayıt yok; satırlar bir kayda bu grup verilince uygulanır.')
            )
          )
        )
      ),
      h(
        'fieldset',
        {},
        h('legend', {}, 'Ortak env satırları'),
        envEditor(owner, redraw, {
          allowFile: false,
          scope: { members, itemScope },
          onChange: () => (owner.env = owner.env),
          hint: 'Her satır, kayıt seçicide seçili kayıtlara verilir (varsayılan: tümü). Aynı anahtarı farklı kayıtlara farklı değerle tanımlayabilirsin. Bir kayıtta aynı anahtar varsa kaydın kendi değeri geçerli olur.',
        }),
        overrides.length
          ? h(
              'div',
              { class: 'f-hint', style: { marginTop: '8px' } },
              'Kendi değerini kullanan kayıtlar: ',
              overrides.map(([k, ps], i) => [i ? ' · ' : '', h('code', {}, k), ' → ', ps.map((p) => p.name || p.id).join(', ')])
            )
          : null
      ),
      h(
        'fieldset',
        { class: 'group-links' },
        h('legend', {}, 'Ortak linkler'),
        field(
          '',
          groupLinksEditor(owner, members, redraw),
          'Her link, kayıt seçicide seçili kayıtların kartında, popup’ta ve terminalde görünür (varsayılan: tümü). Aynı adda birden fazla link ekleyip her birini farklı kayıtlara verebilirsin (örn. Initech’ler ve Globex’ler için ayrı Deployment). Bir kayıtta aynı adda ya da aynı adreste link varsa kaydınki geçerli olur.',
          { wide: true }
        )
      )
    )
  );
}

// ---------- Hesaplar ----------

let accountFilter = '';

function viewAccounts() {
  const list = h('div', {});
  const draw = () => {
    const q = accountFilter.toLocaleLowerCase('tr');
    const items = cfg.accounts.filter((a) => !q || `${a.label} ${a.username} ${a.id}`.toLocaleLowerCase('tr').includes(q));
    list.replaceChildren(
      ...(items.length
        ? items.map((a) => mount((redraw) => accountCard(a, redraw)))
        : [h('div', { class: 'empty' }, cfg.accounts.length ? 'Aramayla eşleşen hesap yok.' : 'Henüz hesap yok.')])
    );
  };
  const search = text(accountFilter, (v) => {
    accountFilter = v;
    draw();
  }, { placeholder: 'Hesaplarda ara…' });
  search.style.width = '220px';
  draw();
  return h(
    'div',
    {},
    head(
      'Hesaplar',
      'Ortak hesapları bir kez tanımla, hangi kayıtlarda görüneceğini seç. Kayıt adına göre desen de verebilirsin: “*Admin*” adında Admin geçen tüm kayıtlar demek.',
      search,
      h('button', { class: 'primary', onclick: addAccount }, '+ Yeni hesap')
    ),
    list
  );
}

function addAccount() {
  const a = { id: uniqueId('hesap', cfg.accounts.map((x) => x.id)), label: '', username: '', password: '', profiles: ['*'] };
  cfg.accounts.unshift(a);
  autoId.add(a);
  accountFilter = '';
  changed();
  render();
  setTimeout(() => document.querySelector('#view .card input')?.focus(), 0);
}

function accountCard(a, redraw) {
  const where = cfg.profiles.filter((p) => accountMatches(a, p));
  const titleEl = h('b', {}, a.label || a.username || '(adsız hesap)');
  return h(
    'div',
    { class: 'card open' },
    h(
      'div',
      { class: 'card-head', style: { cursor: 'default' } },
      h('div', { class: 't' }, titleEl, h('span', { class: 'mono' }, a.username || '')),
      h(
        'div',
        { class: 'acts' },
        h('button', {
          class: 'icon ghost',
          title: 'Çoğalt',
          onclick: () => {
            const copy = structuredClone(a);
            copy.id = uniqueId(`${a.id}-kopya`, cfg.accounts.map((x) => x.id));
            copy.label = `${a.label || a.username} (kopya)`;
            cfg.accounts.splice(cfg.accounts.indexOf(a) + 1, 0, copy);
            changed();
            render();
          },
        }, '⧉'),
        h('button', {
          class: 'icon ghost danger',
          title: 'Sil',
          onclick: () => {
            if (!confirm(`"${a.label || a.username}" hesabı silinsin mi?`)) return;
            cfg.accounts.splice(cfg.accounts.indexOf(a), 1);
            changed();
            render();
          },
        }, '🗑')
      )
    ),
    h(
      'div',
      { class: 'card-body' },
      h(
        'div',
        { class: 'grid three', style: { paddingTop: '10px' } },
        field('Etiket', text(a.label, (v) => {
          a.label = v;
          titleEl.textContent = v || a.username || '(adsız hesap)';
          if (autoId.has(a)) a.id = uniqueId(slugify(v) || 'hesap', cfg.accounts.filter((x) => x !== a).map((x) => x.id));
          changed();
        }, { placeholder: 'Ortak admin' })),
        field('Kullanıcı adı / e-posta', text(a.username, (v) => ((a.username = v), changed()), { placeholder: 'admin@firma.com' })),
        field('Şifre', secret(a.password, (v) => ((a.password = v), changed()), { placeholder: 'şifre' }))
      ),
      h(
        'fieldset',
        {},
        h('legend', {}, 'Hangi kayıtlarda görünsün?'),
        scope(a.profiles, cfg.profiles.map((p) => ({ id: p.id, name: p.name || p.id, color: p.color })), (v) => ((a.profiles = v), changed(), redraw()), { patternHint: 'ad deseni, örn. *Admin* ↵' }),
        h(
          'div',
          { class: 'where', style: { marginTop: '8px' } },
          where.length
            ? ['Görüneceği kayıtlar (', String(where.length), '): ', where.map((p, i) => [i ? ', ' : '', h('b', {}, p.name || p.id)])]
            : h('span', { style: { color: 'var(--warn)' } }, 'Bu kapsamla hiçbir kayıtta görünmüyor.')
        )
      )
    )
  );
}

// ---------- Network ----------

function viewNetwork() {
  const n = cfg.network;
  return h(
    'div',
    {},
    head('Network kaydı', 'Kayıtların açık sekmelerindeki fetch/XHR istekleri, gövdeleriyle birlikte kaydedilir. Kayıtlar popup → Network ya da Alt+Shift+Y ile görüntülenir.'),
    h(
      'div',
      { class: 'card' },
      h(
        'div',
        { class: 'card-body', style: { borderTop: 'none' } },
        h('fieldset', {}, toggle(n.enabled !== false, (v) => ((n.enabled = v), changed()), 'Network kaydını aç', 'Kapalıyken hiçbir kayıt için istek tutulmaz.')),
        h(
          'fieldset',
          {},
          h('legend', {}, 'Saklama'),
          h(
            'div',
            { class: 'grid' },
            field('En fazla kayıt', number(n.maxEntries, (v) => ((n.maxEntries = v || 2000), changed()), { min: 100, step: 100 }), 'Dolunca en eski kayıtlar silinir.'),
            field('Gövde sınırı (KB)', number(n.maxBodyKB, (v) => ((n.maxBodyKB = v || 100), changed()), { min: 1 }), 'Bundan büyük gövdeler kısaltılır.')
          )
        ),
        h(
          'fieldset',
          {},
          h('legend', {}, 'Hangi istekler'),
          h(
            'div',
            { class: 'grid' },
            field('Sadece bunları kaydet', lines(n.include, (v) => ((n.include = v.length ? v : ['*']), changed()), { placeholder: '*' }), h('span', {}, 'Her satır bir desen. Örn. sadece backend için ', h('code', {}, '*/api/*'), '.')),
            field(
              'Hariç tut',
              lines(n.exclude, (v) => ((n.exclude = v), changed()), { rows: 8 }),
              h('span', {}, 'Statik dosyalar ve Vite/webpack istekleri. ', h('button', { type: 'button', class: 'link', onclick: () => ((n.exclude = [...DEFAULT_NETWORK.exclude]), changed(), render()) }, 'Varsayılana dön'))
            ),
            field(
              'Gizlenecek başlıklar',
              text((n.redactHeaders || []).join(', '), (v) => ((n.redactHeaders = v.split(',').map((s) => s.trim()).filter(Boolean)), changed()), { mono: true, placeholder: 'authorization, x-api-key' }),
              'Bu başlıkların değeri kaydedilmez.',
              { wide: true }
            )
          )
        )
      )
    )
  );
}

// ---------- Genel ----------

function viewGeneral() {
  const result = h('div', {});
  const test = async () => {
    result.replaceChildren(h('span', { class: 'muted' }, 'Bağlanılıyor…'));
    try {
      const s = await agent.status(cfg.agent);
      result.replaceChildren(h('span', { style: { color: 'var(--ok)', fontWeight: '600' } }, `✓ Agent bağlı · ${(s.processes || []).filter((p) => p.status === 'running').length} çalışan süreç`));
    } catch (e) {
      result.replaceChildren(h('span', { style: { color: 'var(--danger)', fontWeight: '600' } }, `✗ ${agentError(e)}`));
    }
  };
  return h(
    'div',
    {},
    head('Genel'),
    h(
      'div',
      { class: 'card' },
      h(
        'div',
        { class: 'card-body', style: { borderTop: 'none' } },
        h(
          'fieldset',
          {},
          h('legend', {}, 'Agent'),
          h(
            'div',
            { class: 'grid' },
            field('Adres', text(cfg.agent.url, (v) => ((cfg.agent.url = v), changed()), { mono: true, placeholder: 'http://127.0.0.1:7777' })),
            field('Token', secret(cfg.agent.token, (v) => ((cfg.agent.token = v.trim()), changed()), { placeholder: 'agent ilk açılışta terminale yazar' }), h('span', {}, h('code', {}, 'node agent/yaver-agent.mjs --print-token'), ' ile de görebilirsin.')),
            h('div', { class: 'field wide' }, h('div', { class: 'inline' }, h('button', { type: 'button', onclick: test }, 'Bağlantıyı test et'), result))
          )
        ),
        h(
          'fieldset',
          {},
          h('legend', {}, 'Sayfa üzerindeki göstergeler'),
          toggle(cfg.ui.topLine, (v) => ((cfg.ui.topLine = v), changed()), 'Üstte kayıt renginde çizgi'),
          toggle(cfg.ui.banner, (v) => ((cfg.ui.banner = v), changed()), 'Sol altta kayıt adı etiketi', 'Tıklayınca küçülür.'),
          toggle(cfg.ui.titlePrefix, (v) => ((cfg.ui.titlePrefix = v), changed()), 'Sekme başlığına ön ek', 'Kayıt adının son kısmı, örn. [Acme UAT] Dashboard')
        ),
        h(
          'fieldset',
          {},
          h('legend', {}, 'Sıfırla'),
          h('button', {
            type: 'button',
            class: 'danger',
            onclick: () => {
              if (!confirm('Tüm ayarlar örnek config ile değiştirilsin mi? Kaydet’e basana kadar hiçbir şey kaybolmaz.')) return;
              const token = cfg.agent.token;
              cfg = normalizeConfig(structuredClone(EXAMPLE_CONFIG));
              cfg.agent.token = token;
              changed();
              render();
            },
          }, 'Örnek config’i yükle')
        )
      )
    )
  );
}

// ---------- JSON ----------

function viewJson() {
  const ta = h('textarea', { spellcheck: 'false' }, jsonDraft ?? JSON.stringify(cfg, null, 2));
  ta.addEventListener('input', () => {
    jsonDraft = ta.value;
    changed();
  });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end');
    }
  });
  return h(
    'div',
    {},
    head(
      'JSON',
      'Tüm ayarlar tek bir JSON olarak. Değişiklikler “Forma uygula” ile formlara aktarılır, Kaydet ile saklanır.',
      h('button', {
        onclick: () => {
          try {
            ta.value = JSON.stringify(JSON.parse(ta.value), null, 2);
            jsonDraft = ta.value;
          } catch (e) {
            message('error', `JSON hatalı: ${e.message}`);
          }
        },
      }, 'Biçimlendir'),
      h('button', { class: 'primary', onclick: () => applyJson() && message('ok', 'Forma uygulandı. Saklamak için Kaydet’e bas.') }, 'Forma uygula')
    ),
    h(
      'div',
      { class: 'json-wrap' },
      ta,
      h(
        'div',
        { class: 'json-doc' },
        h('h3', {}, 'Yapı'),
        h('p', {}, h('code', {}, 'profiles'), ', ', h('code', {}, 'accounts'), ', ', h('code', {}, 'network'), ', ', h('code', {}, 'agent'), ', ', h('code', {}, 'ui'), '.'),
        h('h3', {}, 'Kayıt'),
        h('p', {}, h('code', {}, '{ id, name, color, group, cwd, command, url, env: [{ key, value, off? }], login, network }')),
        h('h3', {}, 'Hesap'),
        h('p', {}, h('code', {}, 'profiles'), ': kayıt id’leri ya da kayıt adına uyan desenler (', h('code', {}, '*Admin*'), '). Boş ya da ', h('code', {}, '*'), ' = tümü.'),
        h('h3', {}, 'Paylaşım'),
        h('p', {}, 'Takımla paylaşırken üstteki “Dışa aktar (şifresiz)” düğmesini kullan.')
      )
    )
  );
}

function applyJson() {
  if (jsonDraft === null) return true;
  let parsed;
  try {
    parsed = JSON.parse(jsonDraft);
  } catch (e) {
    message('error', `JSON hatalı: ${e.message}`);
    return false;
  }
  const errors = validateConfig(parsed);
  if (errors.length) {
    message('error', 'JSON uygulanmadı, şunları düzelt:', errors);
    return false;
  }
  cfg = normalizeConfig(parsed);
  jsonDraft = null;
  changed();
  return true;
}

// ---------- kaydet / içe-dışa aktar ----------

async function save() {
  if (section === 'json' && !applyJson()) return;
  for (const p of cfg.profiles) p.env = (p.env || []).filter((r) => r.key);
  for (const [name, g] of Object.entries(cfg.groups || {})) {
    g.env = (g.env || []).filter((r) => r.key);
    if (g.links) g.links = g.links.filter((l) => l.url);
    pruneGroup(name);
  }
  const errors = validateConfig(cfg);
  if (errors.length) return message('error', 'Kaydedilmedi, şunları düzelt:', errors);
  cfg = normalizeConfig(cfg);
  await saveConfig(cfg);
  savedJson = JSON.stringify(cfg);
  changed();
  const warn = warnings(cfg);
  if (warn.length) message('warn', 'Kaydedildi. Göz atmak isteyebileceğin noktalar:', warn);
  else message('ok', 'Kaydedildi.');
  render();
}

function exportConfig(safe) {
  if (section === 'json' && !applyJson()) return;
  const out = structuredClone(cfg);
  if (safe) {
    for (const a of out.accounts) a.password = '';
    out.agent.token = '';
  }
  download(safe ? 'yaver-config.paylasim.json' : 'yaver-config.json', out);
}

async function importConfig(file) {
  try {
    const incoming = JSON.parse(await file.text());
    const errors = validateConfig(incoming);
    if (errors.length) return message('error', 'Dosya içe aktarılamadı:', errors);
    const pw = new Map(cfg.accounts.map((a) => [a.id, a.password]));
    for (const a of incoming.accounts || []) if (!a.password && pw.get(a.id)) a.password = pw.get(a.id);
    if (incoming.agent && !incoming.agent.token && cfg.agent.token) incoming.agent.token = cfg.agent.token;
    cfg = normalizeConfig(incoming);
    jsonDraft = null;
    changed();
    render();
    message('ok', 'İçe aktarıldı. Boş şifreler mevcut hesaplardan dolduruldu. Kontrol edip Kaydet’e bas.');
  } catch (e) {
    message('error', `Dosya okunamadı: ${e.message}`);
  }
}

// ---------- başlangıç ----------

async function init() {
  cfg = await loadConfig();
  savedJson = JSON.stringify(cfg);
  if (cfg.profiles.length === 1) openCards.add(cfg.profiles[0]);

  $('#save').addEventListener('click', save);
  $('#exportSafe').addEventListener('click', () => exportConfig(true));
  $('#exportFull').addEventListener('click', () => exportConfig(false));
  $('#import').addEventListener('click', () => $('#file').click());
  $('#file').addEventListener('change', (e) => {
    if (e.target.files[0]) importConfig(e.target.files[0]);
    e.target.value = '';
  });
  window.addEventListener('hashchange', () => go(location.hash.slice(1)));
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 's') {
      e.preventDefault();
      save();
    }
  });
  window.addEventListener('beforeunload', (e) => {
    if (JSON.stringify(cfg) !== savedJson || jsonDraft !== null) e.preventDefault();
  });

  go(location.hash.slice(1) || 'profiles');
  changed();
}

init();
