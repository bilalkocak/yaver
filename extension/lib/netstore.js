// Network kayıtları için IndexedDB deposu.
// "entries": özet + header'lar (liste için hafif), "bodies": istek/yanıt gövdeleri (detayda okunur).
// Background ve extension sayfaları aynı origin'de olduğu için aynı veritabanını paylaşır.

const DB_NAME = 'yaver-net';
const VERSION = 1;
let dbPromise = null;

function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB_NAME, VERSION);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('entries')) d.createObjectStore('entries', { keyPath: 'seq', autoIncrement: true });
        if (!d.objectStoreNames.contains('bodies')) d.createObjectStore('bodies', { keyPath: 'seq' });
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  return dbPromise;
}

const done = (t) =>
  new Promise((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });

const result = (r) =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

/** items: [{ summary, body }] */
export async function addEntries(items, maxEntries = 2000) {
  if (!items.length) return;
  const d = await db();
  const t = d.transaction(['entries', 'bodies'], 'readwrite');
  const es = t.objectStore('entries');
  const bs = t.objectStore('bodies');
  for (const { summary, body } of items) {
    const r = es.add(summary);
    r.onsuccess = () => bs.put({ seq: r.result, ...body });
  }
  await done(t);
  await prune(maxEntries);
}

async function prune(max) {
  const d = await db();
  const t = d.transaction(['entries', 'bodies'], 'readwrite');
  const es = t.objectStore('entries');
  const count = await result(es.count());
  if (count > max) {
    const keys = await result(es.getAllKeys(null, count - max));
    if (keys.length) {
      const range = IDBKeyRange.upperBound(keys[keys.length - 1]);
      es.delete(range);
      t.objectStore('bodies').delete(range);
    }
  }
  await done(t);
}

export async function listSince(seq = 0) {
  const d = await db();
  return result(d.transaction('entries').objectStore('entries').getAll(IDBKeyRange.lowerBound(seq, true)));
}

export async function getBody(seq) {
  const d = await db();
  return (await result(d.transaction('bodies').objectStore('bodies').get(seq))) || {};
}

export async function clearAll() {
  const d = await db();
  const t = d.transaction(['entries', 'bodies'], 'readwrite');
  t.objectStore('entries').clear();
  t.objectStore('bodies').clear();
  await done(t);
}

/** Kayıt bazında istek ve hata sayıları. */
export async function countByProfile() {
  const d = await db();
  const all = await result(d.transaction('entries').objectStore('entries').getAll());
  const out = {};
  for (const e of all) {
    const c = (out[e.profileId || ''] ||= { total: 0, errors: 0 });
    c.total++;
    if (e.error || e.status >= 400 || e.status === 0) c.errors++;
  }
  return out;
}
