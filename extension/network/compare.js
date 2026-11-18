// İki kayıtlı isteği yan yana karşılaştırma (örn. aynı endpoint'in QA ve UAT yanıtı).
// JSON gövdeler alan alan düzleştirilip eşleştirilir; farklı / sadece birinde olan / aynı alanlar listelenir.
import { h } from '../lib/ui.js';
import { parseMaybeJson, statusClass } from '../lib/nethelpers.js';

const MAX_ROWS = 3000;

/** Aynı endpoint'i farklı kayıtlarda bulmak için: sorgu atılır, sayısal/uuid parçalar :id olur. */
export function endpointKey(e) {
  let path = e.path || '';
  try {
    path = new URL(e.url).pathname;
  } catch {}
  path = path
    .split('/')
    .map((seg) => (/^\d+$/.test(seg) || /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(seg) ? ':id' : seg))
    .join('/');
  return `${e.method} ${path}`;
}

function flatten(value, prefix = '', out = new Map()) {
  if (out.size > MAX_ROWS) return out;
  if (value !== null && typeof value === 'object') {
    const entries = Array.isArray(value) ? value.map((v, i) => [`[${i}]`, v]) : Object.entries(value).map(([k, v]) => [/^[A-Za-z_$][\w$]*$/.test(k) ? (prefix ? `.${k}` : k) : `[${JSON.stringify(k)}]`, v]);
    if (!entries.length) out.set(prefix || '(kök)', Array.isArray(value) ? '[]' : '{}');
    for (const [k, v] of entries) flatten(v, prefix + k, out);
  } else {
    out.set(prefix || '(kök)', JSON.stringify(value));
  }
  return out;
}

/** İki JSON değerinin alan bazında farkı */
export function diffJson(a, b) {
  const fa = flatten(a);
  const fb = flatten(b);
  const keys = [...new Set([...fa.keys(), ...fb.keys()])];
  return keys.map((k) => {
    const va = fa.get(k);
    const vb = fb.get(k);
    const kind = va === undefined ? 'onlyB' : vb === undefined ? 'onlyA' : va === vb ? 'same' : 'diff';
    return { path: k, a: va, b: vb, kind };
  });
}

function sideCard(e, label, profileName, pill) {
  return h(
    'div',
    { class: 'cmp-side' },
    h('div', { class: 'cmp-label' }, label, pill(e)),
    h('div', {}, h('span', { class: `method m-${e.method}` }, e.method), ' ', h('span', { class: `status ${statusClass(e.status)}` }, e.status || 'ERR'), h('span', { class: 'muted' }, ` · ${e.duration ?? '–'} ms`)),
    h('div', { class: 'mono cmp-url', title: e.url }, e.url),
    h('div', { class: 'muted', style: { fontSize: '11px' } }, `${profileName(e)} · ${new Date(e.t).toLocaleString('tr-TR')}`)
  );
}

function diffTable(rows, { onlyDiffs }) {
  const counts = { diff: 0, onlyA: 0, onlyB: 0, same: 0 };
  rows.forEach((r) => counts[r.kind]++);
  const shown = onlyDiffs ? rows.filter((r) => r.kind !== 'same') : rows;
  const label = { diff: 'farklı', onlyA: 'sadece A', onlyB: 'sadece B', same: 'aynı' };
  return {
    counts,
    el: shown.length
      ? h(
          'table',
          { class: 'cmp-table' },
          h('tr', {}, h('th', {}, 'Alan'), h('th', {}, 'A'), h('th', {}, 'B')),
          shown.slice(0, 1500).map((r) =>
            h(
              'tr',
              { class: `cmp-${r.kind}`, title: label[r.kind] },
              h('td', { class: 'mono' }, r.path),
              h('td', { class: 'mono' }, r.a ?? '—'),
              h('td', { class: 'mono' }, r.b ?? '—')
            )
          )
        )
      : h('div', { class: 'none' }, onlyDiffs ? 'Fark yok, iki taraf aynı.' : '(boş)'),
  };
}

function bodyDiff(title, textA, textB, state, rerender) {
  const ja = parseMaybeJson(textA);
  const jb = parseMaybeJson(textB);
  const empty = (t) => t === null || t === undefined || t === '';
  if (empty(textA) && empty(textB)) return null;
  if (ja !== undefined && jb !== undefined) {
    const rows = diffJson(ja, jb);
    const { counts, el } = diffTable(rows, state);
    return h(
      'details',
      { class: 'sec', open: true },
      h(
        'summary',
        {},
        title,
        h('span', { class: 'hint' }, `${counts.diff} farklı · ${counts.onlyA} sadece A · ${counts.onlyB} sadece B · ${counts.same} aynı`)
      ),
      el
    );
  }
  // JSON değilse: yan yana ham metin
  const same = (textA ?? '') === (textB ?? '');
  return h(
    'details',
    { class: 'sec', open: true },
    h('summary', {}, title, h('span', { class: 'hint' }, same ? 'aynı' : 'farklı (JSON değil, ham metin)')),
    h('div', { class: 'cmp-raw' }, h('pre', {}, textA ?? '(boş)'), h('pre', {}, textB ?? '(boş)'))
  );
}

function queryDiff(a, b, state) {
  const q = (e) => {
    try {
      return Object.fromEntries(new URL(e.url).searchParams);
    } catch {
      return {};
    }
  };
  const qa = q(a);
  const qb = q(b);
  if (!Object.keys(qa).length && !Object.keys(qb).length) return null;
  const rows = diffJson(qa, qb);
  const { counts, el } = diffTable(rows, state);
  if (state.onlyDiffs && !counts.diff && !counts.onlyA && !counts.onlyB) return null;
  return h('details', { class: 'sec', open: true }, h('summary', {}, 'Query parametreleri', h('span', { class: 'hint' }, `${counts.diff + counts.onlyA + counts.onlyB} fark`)), el);
}

/**
 * Karşılaştırma ekranını container'a çizer.
 * @param a,b  kayıtlı istek özetleri; bodyA/bodyB: getBody() sonuçları
 */
export function renderCompare(container, { a, b, bodyA, bodyB, pill, profileName, onBack, onSwap }) {
  const state = { onlyDiffs: true };
  const draw = () => {
    const toggle = h('label', { class: 'cmp-toggle' }, h('input', { type: 'checkbox', checked: state.onlyDiffs, onchange: (ev) => ((state.onlyDiffs = ev.target.checked), draw()) }), 'Sadece farkları göster');
    const sameEndpoint = endpointKey(a) === endpointKey(b);
    container.replaceChildren(
      ...[
        h(
          'div',
          { class: 'd-head' },
          h('button', { class: 'small', onclick: onBack }, '← Detaya dön'),
          h('b', {}, 'Karşılaştırma'),
          h('button', { class: 'small', onclick: onSwap, title: 'A ile B’nin yerini değiştir' }, '⇄ Yer değiştir'),
          h('span', { style: { flex: '1' } }),
          toggle
        ),
        sameEndpoint ? null : h('div', { class: 'd-error', style: { borderColor: 'var(--warn)', color: 'var(--warn)' } }, 'Farklı endpoint’ler karşılaştırılıyor.'),
        h('div', { class: 'cmp-sides' }, sideCard(a, 'A', profileName, pill), sideCard(b, 'B', profileName, pill)),
        a.status !== b.status ? h('div', { class: 'cmp-note' }, `Durum kodu farklı: A ${a.status || 'ERR'} · B ${b.status || 'ERR'}`) : null,
        queryDiff(a, b, state),
        bodyDiff('Yanıt gövdesi', bodyA.resBody, bodyB.resBody, state, draw),
        bodyDiff('İstek gövdesi', bodyA.reqBody, bodyB.reqBody, state, draw),
      ].filter(Boolean)
    );
  };
  draw();
}
