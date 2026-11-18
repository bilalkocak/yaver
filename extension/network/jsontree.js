// Katlanabilir ve aranabilir JSON görünümü.
// Her {} / [] bloğu tıklayınca açılır-kapanır. Arama anahtar ve değerlerde çalışır;
// eşleşmelerin üst blokları otomatik açılır, ↵ / ⇧↵ ile eşleşmeler arasında gezilir.
import { h } from '../lib/ui.js';

const isObj = (v) => v !== null && typeof v === 'object';
const lower = (s) => String(s).toLocaleLowerCase('tr');

function childPath(path, key, isArr) {
  if (isArr) return `${path}[${key}]`;
  if (/^[A-Za-z_$][\w$]*$/.test(key)) return path ? `${path}.${key}` : key;
  return `${path}[${JSON.stringify(key)}]`;
}

/** Ağacı önden (preorder) gezer: cb(value, path, depth, key, parentPath). */
function walk(value, cb, path = '', depth = 0, key = null, parent = null) {
  cb(value, path, depth, key, parent);
  if (!isObj(value)) return;
  if (Array.isArray(value)) value.forEach((v, i) => walk(v, cb, childPath(path, i, true), depth + 1, i, path));
  else for (const [k, v] of Object.entries(value)) walk(v, cb, childPath(path, k, false), depth + 1, k, path);
}

export function jsonTree(value) {
  const parentOf = new Map();
  const containers = [];
  let total = 0;
  walk(value, (v, path, depth, key, parent) => {
    total++;
    parentOf.set(path, parent);
    if (isObj(v)) containers.push({ path, depth });
  });

  // Küçük JSON'lar tamamen açık, büyükler ilk iki seviyede açık başlar.
  const openDepth = total <= 400 ? Infinity : 2;
  let expanded = new Set(containers.filter((c) => c.depth < openDepth).map((c) => c.path));

  let q = '';
  let matches = [];
  let cur = -1;
  const lineByPath = new Map();

  // ---------- çizim ----------

  function hl(text) {
    if (!q) return [text];
    const src = String(text);
    const low = lower(src);
    const out = [];
    let i = 0;
    let at;
    while ((at = low.indexOf(q, i)) !== -1) {
      if (at > i) out.push(src.slice(i, at));
      out.push(h('mark', {}, src.slice(at, at + q.length)));
      i = at + q.length;
    }
    if (i < src.length) out.push(src.slice(i));
    return out;
  }

  function primitive(v) {
    if (v === null) return h('span', { class: 'j-null' }, ...hl('null'));
    if (typeof v === 'string') return h('span', { class: 'j-str' }, ...hl(JSON.stringify(v)));
    if (typeof v === 'number') return h('span', { class: 'j-num' }, ...hl(String(v)));
    if (typeof v === 'boolean') return h('span', { class: 'j-bool' }, ...hl(String(v)));
    return h('span', {}, String(v));
  }

  function keyPart(key, path, inArray) {
    if (key === null) return null;
    if (inArray) return h('span', { class: 'jt-idx', title: path }, String(key));
    return [h('span', { class: 'j-key', title: path }, ...hl(JSON.stringify(key))), ': '];
  }

  function node(v, key, path, inArray, last) {
    const comma = last ? '' : ',';
    if (!isObj(v)) {
      const line = h('div', { class: 'jt-line' }, keyPart(key, path, inArray), primitive(v), comma);
      lineByPath.set(path, line);
      return line;
    }
    const isArr = Array.isArray(v);
    const entries = isArr ? v.map((x, i) => [i, x]) : Object.entries(v);
    const [open, close] = isArr ? ['[', ']'] : ['{', '}'];
    if (!entries.length) {
      const line = h('div', { class: 'jt-line' }, keyPart(key, path, inArray), open + close + comma);
      lineByPath.set(path, line);
      return line;
    }
    const isOpen = expanded.has(path);
    const wrap = h('div', { class: 'jt-node' });
    const head = h(
      'div',
      {
        class: 'jt-line jt-head',
        title: isOpen ? 'Daralt' : 'Aç',
        onclick: (e) => {
          if (e.target.closest('mark') && window.getSelection()?.toString()) return;
          if (expanded.has(path)) expanded.delete(path);
          else expanded.add(path);
          const next = node(v, key, path, inArray, last);
          wrap.replaceWith(next);
          markCurrent();
        },
      },
      h('span', { class: 'jt-caret' }, isOpen ? '▾' : '▸'),
      keyPart(key, path, inArray),
      open,
      isOpen ? null : [h('span', { class: 'jt-sum' }, ` ${entries.length} ${isArr ? 'öğe' : 'alan'} `), close + comma]
    );
    lineByPath.set(path, head);
    wrap.append(head);
    if (isOpen) {
      wrap.append(
        h('div', { class: 'jt-children' }, entries.map(([k, x], i) => node(x, k, childPath(path, k, isArr), isArr, i === entries.length - 1))),
        h('div', { class: 'jt-line jt-close' }, close + comma)
      );
    }
    return wrap;
  }

  const tree = h('div', { class: 'jt' });
  function render() {
    lineByPath.clear();
    tree.replaceChildren(node(value, null, '', false, true));
    markCurrent();
  }

  // ---------- arama ----------

  const input = h('input', { type: 'search', class: 'jt-search', placeholder: 'JSON’da ara… (↵ sonraki)', spellcheck: 'false' });
  const counter = h('span', { class: 'jt-count' });
  const prevBtn = h('button', { type: 'button', class: 'small', title: 'Önceki (⇧↵)' }, '↑');
  const nextBtn = h('button', { type: 'button', class: 'small', title: 'Sonraki (↵)' }, '↓');

  function updateCounter() {
    counter.textContent = !q ? '' : matches.length ? `${cur + 1} / ${matches.length}` : 'eşleşme yok';
    counter.classList.toggle('none', !!q && !matches.length);
    prevBtn.disabled = nextBtn.disabled = matches.length < 2;
  }

  function markCurrent() {
    tree.querySelectorAll('.jt-current').forEach((el) => el.classList.remove('jt-current'));
    if (cur < 0) return;
    const el = lineByPath.get(matches[cur]);
    if (el && el.isConnected) {
      el.classList.add('jt-current');
      el.scrollIntoView({ block: 'center' });
    }
  }

  function revealAncestors(path) {
    let p = parentOf.get(path);
    while (p !== null && p !== undefined) {
      expanded.add(p);
      p = parentOf.get(p);
    }
  }

  function runSearch() {
    q = lower(input.value.trim());
    matches = [];
    if (q) {
      walk(value, (v, path, depth, key) => {
        const keyHit = typeof key === 'string' && lower(key).includes(q);
        const valHit = !isObj(v) && lower(v === null ? 'null' : typeof v === 'string' ? JSON.stringify(v) : v).includes(q);
        if (keyHit || valHit) matches.push(path);
      });
      matches.forEach(revealAncestors);
    }
    cur = matches.length ? 0 : -1;
    render();
    updateCounter();
  }

  function step(dir) {
    if (!matches.length) return;
    cur = (cur + dir + matches.length) % matches.length;
    // kullanıcı arada bir bloğu kapatmış olabilir
    revealAncestors(matches[cur]);
    if (!lineByPath.get(matches[cur])?.isConnected) render();
    else markCurrent();
    updateCounter();
  }

  let timer;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(runSearch, 120);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      clearTimeout(timer);
      if (lower(input.value.trim()) !== q) runSearch();
      else step(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      input.value = '';
      runSearch();
    }
  });
  prevBtn.addEventListener('click', () => step(-1));
  nextBtn.addEventListener('click', () => step(1));

  const expandAll = () => {
    expanded = new Set(containers.map((c) => c.path));
    render();
  };
  const collapseAll = () => {
    expanded = new Set(['']);
    cur = -1;
    render();
    updateCounter();
  };

  const toolbar = h(
    'div',
    { class: 'jt-toolbar' },
    input,
    counter,
    prevBtn,
    nextBtn,
    h('span', { class: 'grow' }),
    h('button', { type: 'button', class: 'small', onclick: expandAll, title: 'Tüm blokları aç' }, 'Tümünü aç'),
    h('button', { type: 'button', class: 'small', onclick: collapseAll, title: 'Sadece en üst seviye açık kalsın' }, 'Tümünü kapat')
  );

  render();
  updateCounter();
  return h('div', { class: 'jt-wrap' }, toolbar, tree);
}
