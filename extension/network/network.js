import { loadConfig, byId } from '../lib/config.js';
import { listSince, getBody, clearAll } from '../lib/netstore.js';
import { h, send, download, copyText, formatBytes, formatTime } from '../lib/ui.js';
import { jsonTree } from './jsontree.js';
import { renderCompare, endpointKey } from './compare.js';
import { isError, statusClass, parseMaybeJson, prettyText, toCurl } from '../lib/nethelpers.js';

const $ = (s) => document.querySelector(s);
const MAX_ROWS = 1000;

let cfg;
let entries = []; // artan sırada
let lastSeq = 0;
let selected = null;
let recording = true;
let filtered = [];
let pendingSeq = null; // ?seq= ile açılınca seçilecek istek
let compareBase = null; // "karşılaştırmak için işaretle" ile seçilen istek

const filters = { q: '', profile: '', group: '', method: '', status: '' };

// ---------- yardımcılar ----------

const profileOf = (e) => (e.profileId ? byId(cfg.profiles, e.profileId) : null);

function toast(msg) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const t = h('div', { class: 'toast' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 1600);
}

function envPill(e) {
  const p = profileOf(e);
  const full = p?.name || e.profileId || 'bilinmeyen kayıt';
  // "Shop Admin · Acme UAT" → listede kısa "Acme UAT", tam ad tooltip'te
  const label = full.split('·').pop().trim();
  const env = { color: p?.color };
  return h('span', { class: 'pill', style: { background: env.color || 'var(--muted)' }, title: full }, label);
}

function matches(e) {
  if (filters.profile && e.profileId !== filters.profile) return false;
  if (filters.group && (profileOf(e)?.group || '') !== filters.group) return false;
  if (filters.method && e.method !== filters.method) return false;
  if (filters.status === 'err') {
    if (!isError(e)) return false;
  } else if (filters.status && String(e.status)[0] !== filters.status) return false;
  if (filters.q) {
    const hay = `${e.method} ${e.status} ${e.url}`.toLowerCase();
    if (!filters.q.split(/\s+/).every((t) => hay.includes(t))) return false;
  }
  return true;
}

// ---------- liste ----------

function renderList() {
  filtered = entries.filter(matches).reverse().slice(0, MAX_ROWS);
  const rows = $('#rows');
  $('#count').textContent = `${entries.length} kayıt${filtered.length !== entries.length ? ` · ${filtered.length} gösteriliyor` : ''}`;

  if (!filtered.length) {
    rows.replaceChildren(
      h(
        'div',
        { class: 'empty' },
        entries.length
          ? 'Filtreyle eşleşen kayıt yok.'
          : h('div', {}, 'Henüz kayıt yok. ', h('b', {}, 'yaver’de tanımlı bir kaydın'), ' adresini açtığında API istekleri burada görünecek.', recording ? '' : h('div', {}, h('br'), 'Kayıt şu an ', h('b', {}, 'kapalı'), '.'))
      )
    );
    return;
  }

  const frag = document.createDocumentFragment();
  for (const e of filtered) {
    frag.append(
      h(
        'div',
        {
          class: `row ${isError(e) ? 'err' : ''} ${selected?.seq === e.seq ? 'sel' : ''}`,
          'data-seq': e.seq,
          onclick: () => select(e.seq),
        },
        h('span', { class: 'time' }, formatTime(e.t)),
        h('span', {}, envPill(e)),
        h('span', { class: `method m-${e.method}` }, e.method),
        h('span', { class: `status ${statusClass(e.status)}` }, e.status || 'ERR'),
        h('span', { class: 'path', title: e.url }, e.path),
        h('span', { class: 'num' }, e.duration != null ? `${e.duration} ms` : '–'),
        h('span', { class: 'num' }, formatBytes(e.resSize))
      )
    );
  }
  rows.replaceChildren(frag);
}

// ---------- detay ----------


function kvTable(obj) {
  const keys = Object.keys(obj || {});
  if (!keys.length) return h('div', { class: 'none' }, '(yok)');
  return h(
    'table',
    { class: 'kv' },
    keys.map((k) => h('tr', {}, h('td', {}, k), h('td', {}, Array.isArray(obj[k]) ? obj[k].join(', ') : String(obj[k]))))
  );
}

function bodyView(text, contentType) {
  if (text === null || text === undefined || text === '') return { node: h('div', { class: 'none' }, '(boş)'), kind: '' };
  const json = parseMaybeJson(text);
  if (json && typeof json === 'object' && json.__formData) {
    return { node: kvTable(json.__formData), kind: 'FormData' };
  }
  if (json !== undefined) return { node: isObject(json) ? jsonTree(json) : h('pre', {}, JSON.stringify(json)), kind: 'JSON' };
  if (/x-www-form-urlencoded/i.test(contentType || '') || /^[\w.%[\]-]+=[^\s]*(&[\w.%[\]-]+=[^\s]*)*$/.test(text)) {
    try {
      return { node: kvTable(Object.fromEntries(new URLSearchParams(text))), kind: 'form' };
    } catch {}
  }
  return { node: h('pre', {}, text), kind: 'metin' };
}

function section(title, content, { open = true, hint = '', copy = null, trunc = false } = {}) {
  return h(
    'details',
    { class: 'sec', open },
    h(
      'summary',
      {},
      title,
      hint ? h('span', { class: 'hint' }, hint) : null,
      h('span', { class: 'grow' }),
      copy
        ? h(
            'button',
            {
              class: 'small',
              onclick: async (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                if (await copyText(copy())) toast('Kopyalandı');
              },
            },
            'Kopyala'
          )
        : null
    ),
    content,
    trunc ? h('div', { class: 'trunc' }, 'Gövde çok büyük olduğu için kısaltıldı.') : null
  );
}




async function select(seq) {
  const e = entries.find((x) => x.seq === seq);
  if (!e) return;
  selected = e;
  document.querySelectorAll('.row.sel').forEach((r) => r.classList.remove('sel'));
  const row = document.querySelector(`.row[data-seq="${seq}"]`);
  row?.classList.add('sel');
  row?.scrollIntoView({ block: 'nearest' });

  const body = await getBody(seq);
  if (selected?.seq !== seq) return;
  const project = profileOf(e);
  let query = {};
  try {
    const sp = new URL(e.url).searchParams;
    for (const [k, v] of sp) query[k] = k in query ? [].concat(query[k], v) : v;
  } catch {}
  const reqType = e.reqHeaders?.['content-type'] || '';
  const req = bodyView(body.reqBody, reqType);
  const res = bodyView(body.resBody, e.resType);

  const parts = [
    h(
      'div',
      { class: 'd-head' },
      h('span', { class: `method m-${e.method}` }, e.method),
      h('span', { class: `status ${statusClass(e.status)}` }, e.status ? `${e.status} ${e.statusText || ''}` : 'Hata'),
      envPill(e),
      h('span', { class: 'hint', style: { color: 'var(--muted)' } }, project?.name || e.profileId || e.appKey)
    ),
    h(
      'div',
      { class: 'd-url' },
      h('span', { class: 'u mono' }, e.url),
      h('button', { class: 'copy', title: 'URL’yi kopyala', onclick: async () => (await copyText(e.url)) && toast('URL kopyalandı') }, 'Kopyala')
    ),
    h(
      'div',
      { class: 'd-meta' },
      h('span', {}, new Date(e.t).toLocaleString('tr-TR')),
      h('span', {}, `${e.duration ?? '–'} ms`),
      h('span', {}, `yanıt ${formatBytes(e.resSize)}`),
      e.kind ? h('span', {}, e.kind === 'xhr' ? 'XHR' : 'fetch') : null,
      e.pagePath ? h('span', {}, `sayfa: ${e.pagePath}`) : null
    ),
    h(
      'div',
      { class: 'd-actions' },
      h('button', { class: 'primary', onclick: () => openReplay(e, body), title: 'İsteği düzenleyip uygulamanın sekmesinden tekrar gönder' }, '✎ Düzenle ve tekrar gönder'),
      compareBase && compareBase.seq !== e.seq
        ? h('button', { onclick: () => openCompare(compareBase, e), title: `A: ${compareBase.method} ${compareBase.path}` }, '⇄ İşaretliyle karşılaştır')
        : null,
      h(
        'button',
        {
          onclick: () => {
            compareBase = compareBase?.seq === e.seq ? null : e;
            toast(compareBase ? 'İşaretlendi; şimdi karşılaştırmak istediğin diğer isteği seç' : 'İşaret kaldırıldı');
            select(e.seq);
          },
        },
        compareBase?.seq === e.seq ? '✓ İşaretli (A)' : '⇄ Karşılaştırmak için işaretle'
      ),
      h('button', { onclick: async () => (await copyText(toCurl(e, body))) && toast('cURL kopyalandı') }, 'cURL kopyala'),
      h(
        'button',
        {
          onclick: async () =>
            (await copyText(
              JSON.stringify({ ...e, reqBody: parseMaybeJson(body.reqBody) ?? body.reqBody, resBody: parseMaybeJson(body.resBody) ?? body.resBody }, null, 2)
            )) && toast('Kayıt kopyalandı'),
        },
        'Tümünü JSON kopyala'
      )
    ),
    e.error ? h('div', { class: 'd-error' }, e.error) : null,
    similarSection(e),
    Object.keys(query).length ? section('Query parametreleri', kvTable(query)) : null,
    e.method !== 'GET' || body.reqBody
      ? section('İstek gövdesi', req.node, {
          hint: req.kind,
          copy: () => prettyText(body.reqBody),
          trunc: body.reqTrunc,
        })
      : null,
    section('Yanıt gövdesi', res.node, {
      hint: [res.kind, e.resType].filter(Boolean).join(' · '),
      copy: () => prettyText(body.resBody),
      trunc: body.resTrunc,
    }),
    section('İstek başlıkları', kvTable(e.reqHeaders), {
      open: false,
      hint: 'sadece uygulamanın açıkça eklediği başlıklar',
    }),
    section('Yanıt başlıkları', kvTable(e.resHeaders), { open: false }),
  ];
  $('#detail').replaceChildren(...parts.filter(Boolean));
}

// ---------- karşılaştırma ----------

/** Aynı endpoint'in diğer (öncelikle başka kayıtlardaki) son istekleri */
function similarSection(e) {
  const key = endpointKey(e);
  const others = entries
    .filter((x) => x.seq !== e.seq && endpointKey(x) === key)
    .sort((x, y) => (y.profileId !== e.profileId) - (x.profileId !== e.profileId) || y.seq - x.seq)
    .slice(0, 6);
  if (!others.length) return null;
  return section(
    'Bu endpoint diğer kayıtlarda',
    h(
      'div',
      { class: 'similar' },
      others.map((x) =>
        h(
          'div',
          { class: 'sim-row' },
          envPill(x),
          h('span', { class: `status ${statusClass(x.status)}` }, x.status || 'ERR'),
          h('span', { class: 'muted' }, `${formatTime(x.t).slice(0, 8)} · ${x.duration ?? '–'} ms`),
          h('span', { class: 'grow mono', title: x.url }, x.path),
          h('button', { class: 'small', onclick: () => openCompare(x, e) }, 'Karşılaştır')
        )
      )
    ),
    { hint: 'aynı metot ve yol (sayısal id’ler yok sayılır)' }
  );
}

async function openCompare(a, b) {
  const [bodyA, bodyB] = await Promise.all([getBody(a.seq), getBody(b.seq)]);
  renderCompare($('#detail'), {
    a,
    b,
    bodyA,
    bodyB,
    pill: envPill,
    profileName: (x) => profileOf(x)?.name || x.profileId || x.appKey || '?',
    onBack: () => select(b.seq),
    onSwap: () => openCompare(b, a),
  });
  $('#detail').scrollTop = 0;
}

// ---------- düzenle ve tekrar gönder ----------

const isObject = (v) => v !== null && typeof v === 'object';
const NO_BODY = new Set(['GET', 'HEAD']);
// Tarayıcının kendisinin belirlediği, fetch ile elle verilemeyen başlıklar
const FORBIDDEN_HEADERS = new Set(['content-length', 'host', 'cookie', 'origin', 'referer', 'connection', 'accept-encoding', 'user-agent']);

function headersToText(obj) {
  return Object.entries(obj || {})
    .filter(([k]) => !FORBIDDEN_HEADERS.has(k.toLowerCase()))
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
}

function textToHeaders(text) {
  const out = {};
  for (const line of text.split('\n')) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const k = line.slice(0, i).trim();
    if (k && !FORBIDDEN_HEADERS.has(k.toLowerCase())) out[k] = line.slice(i + 1).trim();
  }
  return out;
}

function openReplay(e, body) {
  const original = body.reqBody ?? '';
  const parsedOriginal = parseMaybeJson(original);
  if (parsedOriginal && parsedOriginal.__formData) {
    toast('FormData (dosya yükleme) istekleri şimdilik tekrar gönderilemiyor');
    return;
  }
  if (/^\[(blob|binary|stream)/.test(original)) {
    toast('İkili (binary) gövdeli istekler tekrar gönderilemiyor');
    return;
  }

  const method = h('select', {}, ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((m) => h('option', { selected: m === e.method }, m)));
  const url = h('input', { class: 'mono', value: e.url, spellcheck: 'false' });
  const headers = h('textarea', { class: 'mono', rows: 4, spellcheck: 'false', placeholder: 'Ad: değer' }, headersToText(e.reqHeaders));
  const bodyTa = h('textarea', { class: 'mono', rows: 12, spellcheck: 'false', placeholder: '(gövde yok)' }, parsedOriginal !== undefined ? JSON.stringify(parsedOriginal, null, 2) : original);
  const bodyState = h('span', { class: 'r-state' });
  const result = h('div', { class: 'r-result' });
  const sendBtn = h('button', { class: 'primary' }, 'Gönder');

  const checkBody = () => {
    const t = bodyTa.value.trim();
    bodyTa.disabled = NO_BODY.has(method.value);
    if (bodyTa.disabled) return (bodyState.textContent = `${method.value} isteğinde gövde gönderilmez`), (bodyState.className = 'r-state');
    if (!t) return (bodyState.textContent = 'boş'), (bodyState.className = 'r-state');
    try {
      JSON.parse(t);
      bodyState.textContent = '✓ geçerli JSON';
      bodyState.className = 'r-state ok';
    } catch (err) {
      const looksJson = /^[[{]/.test(t);
      bodyState.textContent = looksJson ? `✗ JSON hatası: ${err.message}` : 'düz metin olarak gönderilecek';
      bodyState.className = `r-state ${looksJson ? 'bad' : ''}`;
    }
  };
  bodyTa.addEventListener('input', checkBody);
  method.addEventListener('change', checkBody);
  bodyTa.addEventListener('keydown', (ev) => {
    if (ev.key === 'Tab') {
      ev.preventDefault();
      bodyTa.setRangeText('  ', bodyTa.selectionStart, bodyTa.selectionEnd, 'end');
    }
  });

  const format = () => {
    try {
      bodyTa.value = JSON.stringify(JSON.parse(bodyTa.value), null, 2);
      checkBody();
    } catch {
      toast('Gövde geçerli JSON değil');
    }
  };

  const doSend = async () => {
    const hdrs = textToHeaders(headers.value);
    let payload = NO_BODY.has(method.value) ? undefined : bodyTa.value;
    if (payload !== undefined && payload.trim()) {
      try {
        payload = JSON.stringify(JSON.parse(payload)); // biçimlendirmeyi sıkıştır
        if (!Object.keys(hdrs).some((k) => k.toLowerCase() === 'content-type')) hdrs['Content-Type'] = 'application/json';
      } catch {
        if (/^[[{]/.test(payload.trim()) && !confirm('Gövde geçerli JSON değil. Yine de düz metin olarak gönderilsin mi?')) return;
      }
    } else payload = undefined;

    sendBtn.disabled = true;
    sendBtn.textContent = 'Gönderiliyor…';
    result.replaceChildren(h('div', { class: 'muted' }, 'Uygulamanın sekmesinden gönderiliyor…'));
    try {
      const r = await send({
        type: 'replay',
        appKey: e.appKey,
        tabId: e.tabId,
        request: { method: method.value, url: url.value.trim(), headers: hdrs, body: payload },
      });
      const json = parseMaybeJson(r.body);
      result.replaceChildren(...[
        h(
          'div',
          { class: 'd-head' },
          h('span', { class: `status ${statusClass(r.status)}` }, r.status ? `${r.status} ${r.statusText || ''}` : 'Hata'),
          h('span', { class: 'hint', style: { color: 'var(--muted)' } }, `${r.duration} ms · ${formatBytes((r.body || '').length)}`),
          h('span', { class: 'hint', style: { color: 'var(--muted)' } }, 'Bu istek listeye de kaydedildi.')
        ),
        r.error
          ? h(
              'div',
              { class: 'd-error' },
              r.error,
              r.status === 0
                ? h('div', { style: { marginTop: '6px', color: 'var(--muted)', fontSize: '12px' } }, 'Sunucuya hiç ulaşılamadı. Olası sebepler: backend ya da uygulama kapalı, adres yanlış, CORS isteği engelledi (başlıkları değiştirdiysen ön kontrol reddedilmiş olabilir) ya da sertifika hatası.')
                : null
            )
          : null,
        section('Yanıt gövdesi', json !== undefined && isObject(json) ? jsonTree(json) : h('pre', {}, r.body || '(boş)'), {
          hint: r.headers?.['content-type'] || '',
          copy: () => prettyText(r.body),
          trunc: r.truncated,
        }),
        section('Yanıt başlıkları', kvTable(r.headers), { open: false }),
      ].filter(Boolean));
    } catch (err) {
      result.replaceChildren(h('div', { class: 'd-error' }, err.message));
    } finally {
      sendBtn.disabled = false;
      sendBtn.textContent = 'Gönder';
    }
  };
  sendBtn.addEventListener('click', doSend);

  const editor = h(
    'div',
    { class: 'replay' },
    h(
      'div',
      { class: 'd-head' },
      h('button', { class: 'small', onclick: () => select(e.seq) }, '← Detaya dön'),
      h('b', {}, 'Düzenle ve tekrar gönder'),
      envPill(e)
    ),
    h('div', { class: 'r-line' }, method, url),
    h('div', { class: 'r-label' }, 'Başlıklar ', h('span', { class: 'muted' }, '(her satır “Ad: değer”; cookie gibi tarayıcı başlıkları otomatik eklenir)')),
    headers,
    h('div', { class: 'r-label' }, 'Gövde ', bodyState, h('span', { class: 'grow' }), h('button', { class: 'small', onclick: format }, 'Biçimlendir'), h('button', { class: 'small', onclick: () => ((bodyTa.value = parsedOriginal !== undefined ? JSON.stringify(parsedOriginal, null, 2) : original), checkBody()) }, 'Orijinale dön')),
    bodyTa,
    h('div', { class: 'r-line' }, sendBtn, h('span', { class: 'muted', style: { fontSize: '12px' } }, '⌘↵ ile de gönderebilirsin')),
    result
  );
  editor.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) {
      ev.preventDefault();
      doSend();
    }
  });
  $('#detail').replaceChildren(editor);
  checkBody();
  bodyTa.focus();
}

function renderEmptyDetail() {
  $('#detail').replaceChildren(
    h('div', { class: 'empty' }, 'Detayını görmek için soldan bir istek seç.', h('br'), h('br'), '↑ ↓ ile gezin · / ile ara')
  );
}

// ---------- veri ----------

async function poll() {
  try {
    const news = await listSince(lastSeq);
    if (news.length) {
      entries.push(...news);
      lastSeq = news[news.length - 1].seq;
      if (entries.length > 5000) entries = entries.slice(-5000);
      renderList();
      if (pendingSeq && entries.some((x) => x.seq === pendingSeq)) {
        select(pendingSeq);
        pendingSeq = null;
      }
    }
  } catch (e) {
    console.error(e);
  }
  setTimeout(poll, 1000);
}

function renderRec() {
  const b = $('#rec');
  b.classList.toggle('on', recording);
  b.textContent = recording ? 'Kayıt açık' : 'Kayıt kapalı';
}

function fillSelect(sel, label, items, key) {
  sel.replaceChildren(
    h('option', { value: '' }, label),
    ...items.map((it) => h('option', { value: it.id }, it.name || it.id))
  );
  sel.value = filters[key] || '';
  sel.addEventListener('change', () => {
    filters[key] = sel.value;
    renderList();
  });
}

async function init() {
  cfg = await loadConfig();
  const params = new URLSearchParams(location.search);
  filters.profile = params.get('profile') || '';
  pendingSeq = Number(params.get('seq')) || null;

  fillSelect($('#fProfile'), 'Tüm kayıtlar', cfg.profiles, 'profile');
  const groups = [...new Set(cfg.profiles.map((p) => p.group).filter(Boolean))].map((g) => ({ id: g, name: g }));
  fillSelect($('#fGroup'), 'Tüm gruplar', groups, 'group');
  for (const [id, key] of [['#fMethod', 'method'], ['#fStatus', 'status']]) {
    $(id).addEventListener('change', (ev) => {
      filters[key] = ev.target.value;
      renderList();
    });
  }
  $('#q').addEventListener('input', (ev) => {
    filters.q = ev.target.value.toLowerCase().trim();
    renderList();
  });

  try {
    recording = (await send({ type: 'getRecording' })).recording;
  } catch {}
  renderRec();
  $('#rec').addEventListener('click', async () => {
    recording = (await send({ type: 'setRecording', recording: !recording })).recording;
    renderRec();
    toast(recording ? 'Kayıt açıldı' : 'Kayıt durduruldu');
  });

  $('#clear').addEventListener('click', async () => {
    if (!confirm('Tüm network kayıtları silinsin mi?')) return;
    await clearAll();
    entries = [];
    selected = null;
    renderList();
    renderEmptyDetail();
  });

  $('#export').addEventListener('click', async () => {
    const list = entries.filter(matches);
    const out = [];
    for (const e of list) {
      const b = await getBody(e.seq);
      out.push({ ...e, reqBody: parseMaybeJson(b.reqBody) ?? b.reqBody, resBody: parseMaybeJson(b.resBody) ?? b.resBody, reqTrunc: b.reqTrunc, resTrunc: b.resTrunc });
    }
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    download(`yaver-network-${stamp}.json`, out);
  });

  document.addEventListener('keydown', (ev) => {
    const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
    if (ev.key === '/' && !typing) {
      ev.preventDefault();
      $('#q').focus();
      return;
    }
    if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
    if (typing) return;
    ev.preventDefault();
    if (!filtered.length) return;
    const i = selected ? filtered.findIndex((x) => x.seq === selected.seq) : -1;
    const next = ev.key === 'ArrowDown' ? Math.min(filtered.length - 1, i + 1) : Math.max(0, i - 1);
    select(filtered[next].seq);
  });

  renderEmptyDetail();
  renderList();
  poll();
}

init();
