// Arsip chat terenkripsi di IndexedDB browser ini.
// Kunci AES-GCM 256-bit diturunkan dari kata sandi (PBKDF2-SHA256, 600.000 iterasi) dan hanya
// ada di memori tab. Tanpa kata sandi, isi arsip tidak bisa dibaca, termasuk oleh server mana pun.

const DB = 'ruangchat', STORE = 'kv', CHECK = 'ruangchat-v1';
const enc = new TextEncoder(), dec = new TextDecoder();

function idb() {
  return new Promise((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}
async function tx(mode, fn) {
  const db = await idb();
  return new Promise((ok, no) => {
    const t = db.transaction(STORE, mode), rq = fn(t.objectStore(STORE));
    let res;
    if (rq) rq.onsuccess = () => { res = rq.result; };
    t.oncomplete = () => { db.close(); ok(res); };
    t.onerror = t.onabort = () => { db.close(); no(t.error); };
  });
}
const get = k => tx('readonly', s => s.get(k));
const put = (k, v) => tx('readwrite', s => s.put(v, k));
const del = k => tx('readwrite', s => s.delete(k));

async function derive(pass, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function seal(key, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
  return { iv, ct: new Uint8Array(ct) };
}
async function unseal(key, box) {
  return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.iv }, key, box.ct)));
}

let key = null, queue = Promise.resolve();
// Semua penulisan dijalankan berurutan supaya indeks tidak saling menimpa.
const serial = fn => (queue = queue.then(fn, fn));

export const vault = {
  get open() { return !!key; },
  async exists() { return !!(await get('meta')); },
  async create(pass) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), k = await derive(pass, salt);
    await put('meta', { v: 1, salt, check: await seal(k, CHECK) });
    await put('index', await seal(k, []));
    await put('prefs', await seal(k, {}));
    key = k;
    navigator.storage?.persist?.().catch(() => {});
  },
  async unlock(pass) {
    const m = await get('meta'); if (!m) return false;
    const k = await derive(pass, m.salt);
    try { if ((await unseal(k, m.check)) !== CHECK) return false; } catch { return false; }
    key = k; return true;
  },
  lock() { key = null; },
  async list() { const b = await get('index'); return b ? unseal(key, b) : []; },
  async load(id) { return unseal(key, await get('chat:' + id)); },
  save(chat) {
    return serial(async () => {
      await put('chat:' + chat.id, await seal(key, chat));
      const idx = (await this.list()).filter(c => c.id !== chat.id);
      idx.unshift({ id: chat.id, title: chat.title, updated: chat.updated });
      await put('index', await seal(key, idx));
    });
  },
  remove(id) {
    return serial(async () => {
      await del('chat:' + id);
      await put('index', await seal(key, (await this.list()).filter(c => c.id !== id)));
    });
  },
  async prefs() { const b = await get('prefs'); return b ? unseal(key, b) : {}; },
  savePrefs(p) { return serial(async () => put('prefs', await seal(key, p))); },
  async wipe() {
    key = null;
    await new Promise((ok, no) => { const r = indexedDB.deleteDatabase(DB); r.onsuccess = ok; r.onerror = () => no(r.error); r.onblocked = ok; });
  }
};
