// Ambil teks dari file lampiran di browser, tanpa library: PDF, Word (.docx), Excel (.xlsx),
// PowerPoint (.pptx), dan file teks. Hanya teks yang dikirim ke AI, jadi sensor bisa diterapkan.

export const ACCEPT = '.pdf,.docx,.xlsx,.pptx,.txt,.md,.csv,.tsv,.json,.xml,.html,.htm,.log,.yaml,.yml';
export const MAX_CHARS = 150000; // kira-kira 40 rb token per file
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|xml|html?|log|ya?ml)$/i;

const td = new TextDecoder();
const latin1 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return s; };
const concat = (parts, n) => { const o = new Uint8Array(n); let p = 0; for (const c of parts) { o.set(c, p); p += c.length; } return o; };

// Dekompresi yang tetap mengembalikan hasil parsial kalau data terpotong atau ada sisa byte.
async function inflate(bytes, fmt) {
  const ds = new DecompressionStream(fmt), w = ds.writable.getWriter();
  w.write(bytes).catch(() => {}); w.close().catch(() => {});
  const r = ds.readable.getReader(), parts = []; let n = 0;
  try { for (;;) { const { done, value } = await r.read(); if (done) break; parts.push(value); n += value.length; } } catch { /* sisa data diabaikan */ }
  return concat(parts, n);
}

export async function extractFile(file) {
  const name = file.name || 'file', ext = (/\.([^.]+)$/.exec(name) || [, ''])[1].toLowerCase();
  if (file.size > 20e6) throw new Error(`${name} terlalu besar (maksimal 20 MB).`);
  let text, info = '';
  try {
    if (ext === 'pdf' || file.type === 'application/pdf') {
      const r = await pdfText(new Uint8Array(await file.arrayBuffer()), name); text = r.text;
      info = `${r.pages} halaman` + (r.empty ? `, ${r.empty} sebagian besar gambar` : '');
    } else if (ext === 'docx') text = docxText(await unzip(await file.arrayBuffer(), n => n === 'word/document.xml'));
    else if (ext === 'xlsx') text = xlsxText(await unzip(await file.arrayBuffer(), n => n.startsWith('xl/') && /\.(xml|rels)$/.test(n) && !n.startsWith('xl/media/')));
    else if (ext === 'pptx') { const r = pptxText(await unzip(await file.arrayBuffer(), n => /^ppt\/slides\/slide\d+\.xml$/.test(n))); text = r.text; info = `${r.slides} slide`; }
    else if (/^(doc|xls|ppt)$/.test(ext)) throw new Error(`${name}: format lama .${ext} belum didukung. Simpan ulang sebagai .${ext}x lalu lampirkan lagi.`);
    else if (TEXT_EXT.test(name) || file.type.startsWith('text/') || file.type === 'application/json') text = await file.text();
    else throw new Error(`${name}: jenis file ini belum didukung. Yang bisa: PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), dan file teks.`);
  } catch (e) {
    if (e.message.startsWith(name)) throw e;
    throw new Error(`${name} gagal dibaca: ${e.message}`);
  }
  text = text.replace(/\r\n?/g, '\n').replace(/[^\S\n]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) throw new Error(`${name}: tidak ada teks yang bisa dibaca.`);
  const cut = text.length > MAX_CHARS;
  if (cut) text = text.slice(0, MAX_CHARS);
  return { name, text, info, cut };
}

// ---------- ZIP (Office Open XML) ----------
async function unzip(buf, want) {
  const v = new DataView(buf), u8 = new Uint8Array(buf), out = {};
  let e = buf.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('file rusak atau bukan dokumen Office');
  let p = v.getUint32(e + 16, true);
  for (let i = 0, n = v.getUint16(e + 10, true); i < n; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('struktur zip rusak');
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true);
    const name = td.decode(u8.subarray(p + 46, p + 46 + nl)), off = v.getUint32(p + 42, true);
    p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    if (!want(name)) continue;
    const start = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true), data = u8.subarray(start, start + size);
    if (method === 0) out[name] = data;
    else if (method === 8) out[name] = await inflate(data, 'deflate-raw');
    else throw new Error('metode kompresi tidak didukung');
  }
  return out;
}
function xml(bytes) {
  if (!bytes) throw new Error('isi dokumen tidak ditemukan');
  const d = new DOMParser().parseFromString(td.decode(bytes), 'application/xml');
  if (d.getElementsByTagName('parsererror').length) throw new Error('XML dokumen rusak');
  return d;
}
const all = (el, ln) => [...el.getElementsByTagName('*')].filter(e => e.localName === ln);
const kids = (el, ln) => [...el.children].filter(e => e.localName === ln);

function docxText(f) {
  const body = kids(xml(f['word/document.xml']).documentElement, 'body')[0], out = [];
  const para = p => {
    let s = '';
    for (const n of p.getElementsByTagName('*')) {
      if (n.localName === 't') s += n.textContent;
      else if (n.localName === 'tab') s += '\t';
      else if (n.localName === 'br' || n.localName === 'cr') s += '\n';
    }
    return s;
  };
  const walk = el => {
    for (const c of el.children) {
      if (c.localName === 'p') out.push(para(c));
      else if (c.localName === 'tbl') for (const tr of kids(c, 'tr')) out.push(kids(tr, 'tc').map(tc => kids(tc, 'p').map(para).join(' ').trim()).join(' | '));
      else if (c.localName === 'sdt') kids(c, 'sdtContent').forEach(walk);
    }
  };
  if (body) walk(body);
  return out.join('\n');
}

function xlsxText(f) {
  const ss = f['xl/sharedStrings.xml'] ? all(xml(f['xl/sharedStrings.xml']), 'si').map(si => all(si, 't').map(t => t.textContent).join('')) : [];
  const rel = {};
  if (f['xl/_rels/workbook.xml.rels']) for (const r of all(xml(f['xl/_rels/workbook.xml.rels']), 'Relationship')) rel[r.getAttribute('Id')] = r.getAttribute('Target');
  const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const col = ref => { let n = 0; for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
  const csv = v => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return all(xml(f['xl/workbook.xml']), 'sheet').map((sh, i) => {
    let t = rel[sh.getAttributeNS(R_NS, 'id')] || `worksheets/sheet${i + 1}.xml`;
    t = t.replace(/^\//, ''); if (!t.startsWith('xl/')) t = 'xl/' + t;
    if (!f[t]) return '';
    const rows = all(xml(f[t]), 'row').map(row => {
      const cells = [];
      for (const c of kids(row, 'c')) {
        const ty = c.getAttribute('t'), v = kids(c, 'v')[0]?.textContent ?? '';
        cells[c.getAttribute('r') ? col(c.getAttribute('r')) : cells.length] =
          ty === 's' ? ss[+v] ?? '' : ty === 'inlineStr' ? kids(c, 'is')[0]?.textContent ?? '' : ty === 'b' ? (v === '1' ? 'TRUE' : 'FALSE') : v;
      }
      return Array.from(cells, x => csv(x ?? '')).join(',');
    });
    while (rows.length && !rows.at(-1).replace(/,/g, '')) rows.pop();
    return `## Sheet: ${sh.getAttribute('name')}\n${rows.join('\n')}`;
  }).filter(Boolean).join('\n\n');
}

function pptxText(f) {
  const names = Object.keys(f).sort((a, b) => +/(\d+)\.xml$/.exec(a)[1] - +/(\d+)\.xml$/.exec(b)[1]);
  const text = names.map((n, i) => {
    const lines = all(xml(f[n]), 'p').filter(p => p.namespaceURI?.includes('drawingml')).map(p => all(p, 't').map(t => t.textContent).join('')).filter(Boolean);
    return `--- Slide ${i + 1} ---\n${lines.join('\n')}`;
  }).join('\n\n');
  return { text, slides: names.length };
}

// ---------- PDF ----------
class N { constructor(n) { this.n = n; } }   // nama, mis. /Font
class S { constructor(s) { this.s = s; } }   // string (byte sebagai latin1)
class R { constructor(r) { this.r = r; } }   // referensi objek
class Op { constructor(o) { this.o = o; } }  // operator/kata kunci
class D {}                                    // dictionary
const WS = '\0\t\n\f\r ', DELIM = '()<>[]{}/%';
const isWs = c => WS.includes(c);
function skip(s, p) {
  for (;;) {
    while (p < s.length && isWs(s[p])) p++;
    if (s[p] !== '%') return p;
    while (p < s.length && s[p] !== '\n' && s[p] !== '\r') p++;
  }
}
function parse(s, p, refs = true) {
  p = skip(s, p);
  const c = s[p];
  if (p >= s.length) throw new Error('eof');
  if (c === '/') {
    let e = p + 1; while (e < s.length && !isWs(s[e]) && !DELIM.includes(s[e])) e++;
    return [new N(s.slice(p + 1, e).replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))), e];
  }
  if (c === '<' && s[p + 1] === '<') {
    const d = new D(); p += 2;
    for (;;) {
      p = skip(s, p);
      if (s[p] === '>' && s[p + 1] === '>') return [d, p + 2];
      let k, v; [k, p] = parse(s, p, refs);
      if (!(k instanceof N)) throw new Error('dict');
      [v, p] = parse(s, p, refs); d[k.n] = v;
    }
  }
  if (c === '<') {
    const e = s.indexOf('>', p); if (e < 0) throw new Error('hex');
    const h = s.slice(p + 1, e).replace(/[^0-9a-fA-F]/g, ''); let o = '';
    for (let i = 0; i < h.length; i += 2) o += String.fromCharCode(parseInt((h.slice(i, i + 2) + '0').slice(0, 2), 16));
    return [new S(o), e + 1];
  }
  if (c === '(') {
    let depth = 1, i = p + 1, o = '';
    while (i < s.length) {
      const ch = s[i++];
      if (ch === '\\') {
        const n = s[i++];
        if (n === 'n') o += '\n'; else if (n === 'r') o += '\r'; else if (n === 't') o += '\t'; else if (n === 'b') o += '\b'; else if (n === 'f') o += '\f';
        else if (n >= '0' && n <= '7') { let d = n; while (d.length < 3 && s[i] >= '0' && s[i] <= '7') d += s[i++]; o += String.fromCharCode(parseInt(d, 8) & 255); }
        else if (n === '\r') { if (s[i] === '\n') i++; } else if (n !== '\n') o += n;
      } else if (ch === '(') { depth++; o += ch; } else if (ch === ')') { if (--depth === 0) break; o += ch; } else o += ch;
    }
    return [new S(o), i];
  }
  if (c === '[') {
    const a = []; p++;
    for (;;) { p = skip(s, p); if (s[p] === ']') return [a, p + 1]; let v; [v, p] = parse(s, p, refs); a.push(v); }
  }
  if (c === ']' || c === '>' || c === ')' || c === '{' || c === '}') return [new Op(c), p + 1];
  let e = p; while (e < s.length && !isWs(s[e]) && !DELIM.includes(s[e])) e++;
  const tok = s.slice(p, e);
  if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(tok)) {
    if (refs && /^\d+$/.test(tok)) { const m = /^\s+(\d+)\s+R(?![^\s/[\]<>()%])/.exec(s.slice(e, e + 24)); if (m) return [new R(+tok), e + m[0].length]; }
    return [+tok, e];
  }
  if (tok === 'true') return [true, e]; if (tok === 'false') return [false, e]; if (tok === 'null') return [null, e];
  return [new Op(tok), e];
}

const WIN = [...new TextDecoder('windows-1252').decode(Uint8Array.from({ length: 256 }, (_, i) => i))];
const GLYPH = {
  space: ' ', exclam: '!', quotedbl: '"', numbersign: '#', dollar: '$', percent: '%', ampersand: '&', quotesingle: "'", parenleft: '(', parenright: ')',
  asterisk: '*', plus: '+', comma: ',', hyphen: '-', period: '.', slash: '/', colon: ':', semicolon: ';', less: '<', equal: '=', greater: '>', question: '?',
  at: '@', bracketleft: '[', backslash: '\\', bracketright: ']', asciicircum: '^', underscore: '_', grave: '`', braceleft: '{', bar: '|', braceright: '}',
  asciitilde: '~', zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  fi: 'fi', fl: 'fl', ff: 'ff', ffi: 'ffi', ffl: 'ffl', quoteleft: '‘', quoteright: '’', quotedblleft: '“', quotedblright: '”', quotesinglbase: '‚',
  quotedblbase: '„', endash: '–', emdash: '—', bullet: '•', minus: '−', periodcentered: '·', ellipsis: '…', dagger: '†', daggerdbl: '‡', degree: '°',
  plusminus: '±', multiply: '×', divide: '÷', mu: 'μ', mu1: 'μ', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', kappa: 'κ', lambda: 'λ',
  pi: 'π', sigma: 'σ', tau: 'τ', theta: 'θ', omega: 'ω', Delta: 'Δ', Omega: 'Ω', greaterequal: '≥', lessequal: '≤', notequal: '≠', approxequal: '≈',
  infinity: '∞', arrowright: '→', arrowleft: '←', copyright: '©', registered: '®', trademark: '™', section: '§', paragraph: '¶', germandbls: 'ß',
  dotlessi: 'ı', exclamdown: '¡', questiondown: '¿', guillemotleft: '«', guillemotright: '»', florin: 'ƒ', Euro: '€', sterling: '£', yen: '¥', cent: '¢'
};
const MARK = { acute: '\u0301', grave: '\u0300', circumflex: '\u0302', dieresis: '\u0308', tilde: '\u0303', cedilla: '\u0327', ring: '\u030a', caron: '\u030c' };
function glyph(n) {
  if (n in GLYPH) return GLYPH[n];
  if (/^[A-Za-z]$/.test(n)) return n;
  let m = /^uni([0-9A-Fa-f]{4})/.exec(n); if (m) return String.fromCharCode(parseInt(m[1], 16));
  m = /^u([0-9A-Fa-f]{4,6})$/.exec(n); if (m) return String.fromCodePoint(parseInt(m[1], 16));
  m = /^([A-Za-z])(acute|grave|circumflex|dieresis|tilde|cedilla|ring|caron)$/.exec(n); if (m) return (m[1] + MARK[m[2]]).normalize('NFC');
  if (n.includes('.')) return glyph(n.split('.')[0]);
  return '';
}
const SYMBOL = { a: 'α', b: 'β', c: 'χ', d: 'δ', e: 'ε', g: 'γ', h: 'η', l: 'λ', m: 'μ', n: 'ν', p: 'π', q: 'θ', r: 'ρ', s: 'σ', t: 'τ', w: 'ω', D: 'Δ', W: 'Ω', S: 'Σ', '\xb1': '±', '\xb3': '≥', '\xa3': '≤', '\xb4': '×', '\xb0': '°', '\xae': '→', '\xb9': '≠', '\xbb': '≈', '\xa5': '∞', '-': '−' };

function parseCMap(t) {
  const map = new Map(); let bytes = 0;
  const hex = h => h.replace(/[^0-9a-fA-F]/g, '');
  const u16 = h => { h = hex(h); let o = ''; for (let i = 0; i + 4 <= h.length; i += 4) o += String.fromCharCode(parseInt(h.slice(i, i + 4), 16)); if (h.length === 2) o = String.fromCharCode(parseInt(h, 16)); return o; };
  const cs = /begincodespacerange\s*<([0-9a-fA-F\s]+)>/.exec(t); if (cs) bytes = hex(cs[1]).length / 2;
  for (const m of t.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
    for (const q of m[1].matchAll(/<([0-9a-fA-F\s]*)>\s*<([0-9a-fA-F\s]*)>/g)) map.set(parseInt(hex(q[1]) || '0', 16), u16(q[2]));
  for (const m of t.matchAll(/beginbfrange([\s\S]*?)endbfrange/g))
    for (const q of m[1].matchAll(/<([0-9a-fA-F\s]+)>\s*<([0-9a-fA-F\s]+)>\s*(<[0-9a-fA-F\s]*>|\[[^\]]*\])/g)) {
      const lo = parseInt(hex(q[1]), 16), hi = parseInt(hex(q[2]), 16);
      if (!(hi >= lo) || hi - lo > 65535) continue;
      if (q[3][0] === '[') [...q[3].matchAll(/<([0-9a-fA-F\s]*)>/g)].forEach((it, i) => map.set(lo + i, u16(it[1])));
      else { const b = u16(q[3]); if (!b) continue; const last = b.charCodeAt(b.length - 1); for (let c = lo; c <= hi; c++) map.set(c, b.slice(0, -1) + String.fromCharCode(last + c - lo)); }
    }
  return { map, bytes };
}
function ascii85(s) {
  s = s.replace(/\s/g, '').replace(/^<~/, '').replace(/~>.*$/, '');
  const out = []; let i = 0;
  while (i < s.length) {
    if (s[i] === 'z') { out.push(0, 0, 0, 0); i++; continue; }
    const g = s.slice(i, i + 5), pad = 5 - g.length; let n = 0;
    for (const ch of (g + 'uuuu').slice(0, 5)) n = n * 85 + (ch.charCodeAt(0) - 33);
    out.push(...[n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].slice(0, 4 - pad)); i += 5;
  }
  return Uint8Array.from(out);
}

async function pdfText(u8, name) {
  const s = latin1(u8);
  if (!s.slice(0, 1024).includes('%PDF')) throw new Error('bukan file PDF');
  if (/\/Encrypt\s*(\d+\s+\d+\s+R|<<)/.test(s)) throw new Error(`${name}: PDF ini terkunci atau terenkripsi. Buka di aplikasi PDF, simpan ulang lewat Print → Save as PDF, atau kirim screenshot halamannya.`);
  const objs = new Map(), re = /(\d+)\s+\d+\s+obj\b/g;
  for (let m; (m = re.exec(s));) {
    let val, p;
    try { [val, p] = parse(s, re.lastIndex); } catch { continue; }
    let stream = null; p = skip(s, p);
    if (s.startsWith('stream', p)) {
      p += 6; if (s[p] === '\r') p++; if (s[p] === '\n') p++;
      const len = val instanceof D && typeof val.Length === 'number' ? val.Length : -1;
      let end = len >= 0 && s.startsWith('endstream', skip(s, p + len)) ? p + len : s.indexOf('endstream', p);
      if (end < 0) continue;
      re.lastIndex = end;
      if (len < 0) while (end > p && (u8[end - 1] === 10 || u8[end - 1] === 13)) end--;
      stream = u8.subarray(p, end);
    }
    objs.set(+m[1], { val, stream });
  }
  const res = (v, d = 0) => (v instanceof R && d < 32 ? res(objs.get(v.r)?.val, d + 1) : v);
  const decode = async o => {
    let data = o.stream; if (!data) return new Uint8Array();
    const f = res(o.val?.Filter), fs = f == null ? [] : Array.isArray(f) ? f.map(x => res(x)) : [f];
    for (const x of fs) {
      const n = x?.n;
      if (n === 'FlateDecode' || n === 'Fl') data = await inflate(data, 'deflate');
      else if (n === 'ASCII85Decode' || n === 'A85') data = ascii85(latin1(data));
      else if (n === 'ASCIIHexDecode' || n === 'AHx') { const h = latin1(data).replace(/[^0-9a-fA-F]/g, ''); data = Uint8Array.from(h.match(/../g) || [], b => parseInt(b, 16)); }
      else return null; // filter gambar atau LZW: bukan teks
    }
    return data;
  };
  // Objek di dalam object stream (PDF 1.5+).
  for (const o of [...objs.values()]) {
    if (!(o.val instanceof D) || o.val.Type?.n !== 'ObjStm' || !o.stream) continue;
    const data = await decode(o); if (!data) continue;
    const t = latin1(data), first = res(o.val.First), nums = t.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i + 1 < nums.length; i += 2) {
      if (objs.has(nums[i])) continue;
      try { objs.set(nums[i], { val: parse(t, first + nums[i + 1])[0], stream: null }); } catch { /* lewati */ }
    }
  }
  // Urutan halaman dari pohon /Pages; resource diwariskan dari induk.
  const pages = [], seen = new Set();
  const walk = (node, inh) => {
    const id = node instanceof R ? node.r : null; node = res(node);
    if (!(node instanceof D) || (id !== null && seen.has(id))) return;
    if (id !== null) seen.add(id);
    const r = node.Resources ?? inh;
    if (Array.isArray(res(node.Kids))) res(node.Kids).forEach(k => walk(k, r)); else pages.push({ node, res: r });
  };
  const root = [...s.matchAll(/\/Root\s+(\d+)\s+\d+\s+R/g)].pop();
  if (root) walk(res(new R(+root[1]))?.Pages, null);
  if (!pages.length) for (const o of objs.values()) if (o.val instanceof D && o.val.Type?.n === 'Page') pages.push({ node: o.val, res: o.val.Resources });
  if (!pages.length) throw new Error('struktur halaman PDF tidak ditemukan');

  const fonts = new Map();
  const font = async ref => {
    const k = ref instanceof R ? ref.r : ref;
    if (fonts.has(k)) return fonts.get(k);
    const fd = res(ref), f = { bytes: fd?.Subtype?.n === 'Type0' ? 2 : 1, uni: null, table: null };
    const tu = fd?.ToUnicode;
    if (tu instanceof R && objs.get(tu.r)?.stream) { const d = await decode(objs.get(tu.r)); if (d) f.uni = parseCMap(latin1(d)); }
    if (f.uni?.bytes) f.bytes = f.uni.bytes;
    if (f.bytes === 1) {
      f.table = /Symbol/.test(fd?.BaseFont?.n || '') ? WIN.map((ch, i) => SYMBOL[String.fromCharCode(i)] ?? ch) : WIN.slice();
      const enc = res(fd?.Encoding), diff = enc instanceof D ? res(enc.Differences) : null;
      if (Array.isArray(diff)) { let code = 0; for (const it of diff) { const v = res(it); if (typeof v === 'number') code = v; else if (v instanceof N) f.table[code++] = glyph(v.n); } }
    }
    fonts.set(k, f); return f;
  };
  const show = (str, f) => {
    if (!f) return str;
    let o = '';
    if (f.bytes === 2) for (let i = 0; i + 1 < str.length; i += 2) o += f.uni?.map.get((str.charCodeAt(i) << 8) | str.charCodeAt(i + 1)) ?? '';
    else for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); o += f.uni?.map.get(c) ?? f.table[c] ?? ''; }
    return o;
  };

  const run = async (bytes, resources, out, depth) => {
    const s2 = latin1(bytes), rs = res(resources), fontDict = res(rs?.Font), xo = res(rs?.XObject);
    let p = 0, st = [], cur = null, y = null;
    const nl = () => { if (out.length && !out[out.length - 1].endsWith('\n')) out.push('\n'); };
    const sp = () => { if (out.length && !/[\s]$/.test(out[out.length - 1])) out.push(' '); };
    while (p < s2.length) {
      let v; try { [v, p] = parse(s2, p, false); } catch { break; }
      if (!(v instanceof Op)) { st.push(v); continue; }
      const a = st; st = [];
      switch (v.o) {
        case 'Tf': cur = a[0] instanceof N && fontDict ? await font(fontDict[a[0].n]) : null; break;
        case 'Td': case 'TD': if (a[1]) { nl(); y = null; } else if (a[0] > 0) sp(); break;
        case 'Tm': if (y !== null && Math.abs(a[5] - y) > 1) nl(); else if (y !== null) sp(); y = a[5]; break;
        case 'T*': nl(); break;
        case 'Tj': if (a[0] instanceof S) out.push(show(a[0].s, cur)); break;
        case "'": case '"': nl(); if (a.at(-1) instanceof S) out.push(show(a.at(-1).s, cur)); break;
        case 'TJ': for (const it of a[0] || []) { if (it instanceof S) out.push(show(it.s, cur)); else if (typeof it === 'number' && it < -180) sp(); } break;
        case 'ET': sp(); break;
        case 'BI': { const id = s2.indexOf('ID', p); const ei = id < 0 ? -1 : s2.slice(id + 3).search(/\sEI(?=[\s]|$)/); p = ei < 0 ? s2.length : id + 3 + ei + 3; break; }
        case 'Do': {
          const ref = a[0] instanceof N && xo ? xo[a[0].n] : null, o = ref instanceof R ? objs.get(ref.r) : null;
          if (o?.val?.Subtype?.n === 'Image') imgs++;
          if (o && depth < 6 && o.val?.Subtype?.n === 'Form') { const d = await decode(o); if (d) await run(d, o.val.Resources ?? resources, out, depth + 1); }
          break;
        }
      }
    }
  };

  const parts = []; let imgs = 0, empty = 0;
  for (const [i, pg] of pages.slice(0, 400).entries()) {
    imgs = 0;
    let c = res(pg.node.Contents); c = Array.isArray(c) ? c : c == null ? [] : [pg.node.Contents];
    const chunks = [];
    for (const ref of c) { const o = ref instanceof R ? objs.get(ref.r) : null; const d = o && (await decode(o)); if (d) chunks.push(d, Uint8Array.of(10)); }
    const out = [];
    await run(concat(chunks, chunks.reduce((n, x) => n + x.length, 0)), pg.res, out, 0);
    const pageText = out.join('').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
    if (imgs && (pageText.match(/\p{L}/gu) || []).length < 500) empty++; // halaman yang isinya sebagian besar gambar
    parts.push(`--- Halaman ${i + 1} ---\n` + pageText);
    if (parts.reduce((n, x) => n + x.length, 0) > MAX_CHARS) break;
  }
  const text = parts.join('\n\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  const body = text.replace(/--- Halaman \d+ ---/g, ''), letters = (body.match(/\p{L}/gu) || []).length;
  const visible = body.replace(/\s/g, '').length;
  if (letters < 20 || letters / visible < 0.5)
    throw new Error(`${name}: teksnya tidak bisa dibaca (kemungkinan hasil scan atau font khusus). Kirim screenshot halamannya sebagai gambar.`);
  return { text, pages: pages.length, empty };
}
