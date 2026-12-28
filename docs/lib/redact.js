// Sensor data pribadi sebelum teks dikirim ke penyedia API.
// Nilai asli diganti kode seperti [NAMA_1], [NOMOR_1], [EMAIL_1]. Peta kode -> nilai asli
// hanya disimpan di perangkat (di arsip terenkripsi), dan dipakai untuk mengembalikan
// nilai asli di jawaban yang tampil di layar.

const TAG = /\[(NAMA|NOMOR|EMAIL)_\d+\]/;
const TAGS = /\[(NAMA|NOMOR|EMAIL)_\d+\]/g;
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const newMap = () => ({ v: {}, p: {} }); // v: nilai ternormalisasi -> kode, p: kode -> nilai asli

function tagFor(map, kind, raw, norm) {
  if (map.v[norm]) return map.v[norm];
  const n = Object.keys(map.p).filter(k => k.startsWith(`[${kind}_`)).length + 1;
  const tag = `[${kind}_${n}]`;
  map.v[norm] = tag; map.p[tag] = raw;
  return tag;
}

// Jalankan fn hanya pada bagian teks yang belum berupa kode, supaya kode tidak tersensor dua kali.
const onPlain = (t, fn) => t.split(/(\[(?:NAMA|NOMOR|EMAIL)_\d+\])/).map((s, i) => (i % 2 ? s : fn(s))).join('');

export function redact(text, map, words = []) {
  if (!text) return text;
  let t = onPlain(text, s => s.replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu,
    m => tagFor(map, 'EMAIL', m, 'e:' + m.toLowerCase())));
  const list = [...new Set(words.map(w => w.trim()).filter(w => w.length >= 2))].sort((a, b) => b.length - a.length);
  if (list.length) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${list.map(esc).join('|')})(?![\\p{L}\\p{N}_])`, 'giu');
    t = onPlain(t, s => s.replace(re, m => tagFor(map, 'NAMA', m, 'n:' + m.toLocaleLowerCase())));
  }
  // Deret angka minimal 9 digit (boleh dipisah spasi atau tanda hubung): nomor HP, NIK, rekening, kartu.
  t = onPlain(t, s => s.replace(/(?<![\p{L}\p{N}])\+?\d(?:[ -]?\d){8,}(?![\p{L}\p{N}])/gu,
    m => tagFor(map, 'NOMOR', m, 'd:' + m.replace(/\D/g, ''))));
  return t;
}

export const restore = (text, map) => (text && map ? text.replace(TAGS, m => map.p[m] ?? m) : text);
export const hasTags = text => TAG.test(text || '');

export function countTags(text) {
  const c = {}; // jumlah kode unik per jenis
  for (const t of new Set((text || '').match(TAGS) || [])) { const k = t.slice(1, t.indexOf('_')); c[k] = (c[k] || 0) + 1; }
  return c;
}
