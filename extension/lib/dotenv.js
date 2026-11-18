// .env metnini sıralı { key, value } satırlarına çevirir ("Toplu yapıştır" için).
export function parseDotenv(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(?:export\s+)?([\w.-]+)\s*[=:]\s*(.*)$/);
    if (!m) continue;
    let v = m[2];
    if (v.startsWith('"')) {
      const end = v.match(/^"((?:[^"\\]|\\.)*)"/);
      v = end ? end[1].replace(/\\n/g, '\n').replace(/\\(["\\])/g, '$1') : v.slice(1);
    } else if (v.startsWith("'")) {
      const end = v.match(/^'([^']*)'/);
      v = end ? end[1] : v.slice(1);
    } else {
      v = v.replace(/\s+#.*$/, '').trim();
    }
    out.push({ key: m[1], value: v });
  }
  return out;
}

/** Satırları yeni değerlerle birleştirir: aynı anahtar güncellenir, yeniler sona eklenir. */
export function mergeEnv(rows, incoming) {
  const out = rows.map((r) => ({ ...r }));
  for (const n of incoming) {
    const hit = out.find((r) => r.key === n.key);
    if (hit) hit.value = n.value;
    else out.push({ key: n.key, value: n.value });
  }
  return out;
}

export function toDotenv(rows) {
  return rows
    .filter((r) => r.key)
    .map((r) => `${r.off ? '# ' : ''}${r.key}=${/[\s#"']/.test(r.value || '') ? JSON.stringify(r.value) : r.value || ''}`)
    .join('\n');
}
