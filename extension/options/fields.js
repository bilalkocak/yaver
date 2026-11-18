// Ayarlar formu için küçük, durumsuz form bileşenleri.
// Her bileşen değeri dışarıdan alır, değişikliği callback ile bildirir (yeniden çizim çağıranın işi).
import { h } from '../lib/ui.js';

export function field(label, control, hint, { wide = false, invalid = false } = {}) {
  // <label> değil <div>: label içindeki ilk butona tıklamayı yönlendirir (chip'ler yanlışlıkla seçilirdi).
  return h(
    'div',
    { class: `field ${wide ? 'wide' : ''} ${invalid ? 'invalid' : ''}` },
    h('span', { class: 'f-label' }, label),
    control,
    hint ? h('span', { class: 'f-hint' }, hint) : null
  );
}

export function text(value, onInput, { placeholder = '', mono = false, type = 'text', onChange, list, invalid } = {}) {
  const el = h('input', {
    type,
    value: value ?? '',
    placeholder,
    class: `${mono ? 'mono' : ''} ${invalid ? 'invalid' : ''}`,
    list,
    spellcheck: 'false',
    autocomplete: 'off',
  });
  el.addEventListener('input', () => onInput?.(el.value));
  if (onChange) el.addEventListener('change', () => onChange(el.value));
  return el;
}

export function number(value, onInput, { min, max, step = 1 } = {}) {
  const el = h('input', { type: 'number', value: value ?? '', min, max, step });
  el.addEventListener('input', () => onInput(el.value === '' ? null : Number(el.value)));
  return el;
}

export function secret(value, onInput, { placeholder = '' } = {}) {
  const input = text(value, onInput, { type: 'password', placeholder });
  const btn = h('button', { type: 'button', class: 'icon', title: 'Göster / gizle' }, '👁');
  btn.addEventListener('click', () => {
    input.type = input.type === 'password' ? 'text' : 'password';
  });
  return h('div', { class: 'secret' }, input, btn);
}

export function select(value, options, onChange) {
  const el = h(
    'select',
    {},
    options.map((o) => h('option', { value: o.value, selected: o.value === value }, o.label))
  );
  el.addEventListener('change', () => onChange(el.value));
  return el;
}

export function toggle(checked, onChange, label, hint) {
  const input = h('input', { type: 'checkbox', checked: !!checked });
  input.addEventListener('change', () => onChange(input.checked));
  return h(
    'label',
    { class: 'toggle' },
    input,
    h('span', { class: 'track' }),
    h('span', { class: 't-text' }, label, hint ? h('small', {}, hint) : null)
  );
}

export function lines(list, onChange, { placeholder = '', rows = 4 } = {}) {
  const el = h('textarea', { rows, placeholder, class: 'mono', spellcheck: 'false' }, (list || []).join('\n'));
  el.addEventListener('input', () =>
    onChange(
      el.value
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
  return el;
}

/** Çoklu seçim chip'leri. selected: id listesi. */
export function chips(selected, options, onChange, { emptyLabel } = {}) {
  const set = new Set(selected || []);
  return h(
    'div',
    { class: 'chips' },
    options.length
      ? options.map((o) =>
          h(
            'button',
            {
              type: 'button',
              class: `chip ${set.has(o.id) ? 'on' : ''}`,
              style: o.color ? { '--chip': o.color } : undefined,
              onclick: () => {
                if (set.has(o.id)) set.delete(o.id);
                else set.add(o.id);
                onChange(options.map((x) => x.id).filter((id) => set.has(id)));
              },
            },
            o.name || o.id
          )
        )
      : h('span', { class: 'muted' }, emptyLabel || 'Henüz tanımlı değil')
  );
}

/**
 * Hesap kapsamı: "Tümü" ya da seçili id'ler + joker desenler (örn. *-admin).
 * Boş liste ya da "*" = tümü.
 */
export function scope(list, options, onChange, { patternHint = 'desen, örn. *-admin' } = {}) {
  const current = list && list.length ? list : ['*'];
  const all = current.includes('*');
  const ids = new Set(options.map((o) => o.id));
  const chosen = new Set(current.filter((x) => ids.has(x)));
  const patterns = current.filter((x) => x !== '*' && !ids.has(x));

  const emit = (nextChosen, nextPatterns) => {
    const out = [...options.map((o) => o.id).filter((id) => nextChosen.has(id)), ...nextPatterns];
    onChange(out.length ? out : ['*']);
  };

  const input = h('input', { class: 'pattern-input mono', placeholder: patternHint, spellcheck: 'false' });
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const v = input.value.trim();
    if (!v) return;
    if (v === '*') return onChange(['*']);
    emit(all ? new Set() : chosen, [...(all ? [] : patterns), v]);
  });

  return h(
    'div',
    { class: 'chips' },
    h(
      'button',
      { type: 'button', class: `chip ${all ? 'on' : ''}`, onclick: () => onChange(['*']) },
      'Tümü'
    ),
    options.map((o) =>
      h(
        'button',
        {
          type: 'button',
          class: `chip ${!all && chosen.has(o.id) ? 'on' : ''}`,
          style: o.color ? { '--chip': o.color } : undefined,
          onclick: () => {
            const next = new Set(all ? [] : chosen);
            if (next.has(o.id)) next.delete(o.id);
            else next.add(o.id);
            emit(next, all ? [] : patterns);
          },
        },
        o.name || o.id
      )
    ),
    !all
      ? patterns.map((p) =>
          h(
            'span',
            { class: 'chip on pattern', title: 'Joker desen' },
            p,
            h(
              'button',
              { type: 'button', class: 'x', onclick: () => emit(chosen, patterns.filter((x) => x !== p)) },
              '×'
            )
          )
        )
      : null,
    input
  );
}

/** Anahtar/değer satırları (örn. login ek alanları). */
export function rows(list, columns, onChange, { addLabel = 'Satır ekle' } = {}) {
  const items = (list || []).map((x) => ({ ...x }));
  const commit = () => onChange(items.filter((it) => columns.some((c) => (it[c.key] ?? '') !== '')));
  const wrap = h('div', { class: 'rows' });
  const render = () => {
    wrap.replaceChildren(
      ...items.map((it, i) =>
        h(
          'div',
          { class: 'kv-row' },
          columns.map((c) =>
            text(it[c.key], (v) => {
              it[c.key] = v;
              commit();
            }, { placeholder: c.placeholder, mono: c.mono })
          ),
          h(
            'button',
            {
              type: 'button',
              class: 'icon danger',
              title: 'Sil',
              onclick: () => {
                items.splice(i, 1);
                commit();
                render();
              },
            },
            '×'
          )
        )
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'link',
          onclick: () => {
            items.push(Object.fromEntries(columns.map((c) => [c.key, ''])));
            render();
            wrap.querySelectorAll('.kv-row:last-of-type input')[0]?.focus();
          },
        },
        `+ ${addLabel}`
      )
    );
  };
  render();
  return wrap;
}

export function slugify(s) {
  const map = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', İ: 'i' };
  return String(s || '')
    .replace(/[çğıöşüİ]/gi, (c) => map[c.toLowerCase()] || map[c] || c)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function uniqueId(base, taken) {
  let id = base || 'yeni';
  let i = 2;
  while (taken.includes(id)) id = `${base || 'yeni'}-${i++}`;
  return id;
}
