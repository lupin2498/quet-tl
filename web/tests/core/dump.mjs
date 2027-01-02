// Chạy lõi web (core.js do TeaVM sinh) trên Node với đúng các phép của RefCore.java / DumpCore --word, ghi kết quả cùng định
// dạng để compare.py đối chiếu với bản JVM.
//   node dump.mjs <core.js> img <thư-mục-ảnh-ppm> <thư-mục-kết-quả>
//   node dump.mjs <core.js> word <thư-mục-trang-word> <thư-mục-kết-quả> <vispell.txt|none>
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [corePath, kind, inDir, outDir, spellPath] = process.argv.slice(2);
const core = await import(pathToFileURL(path.resolve(corePath)).href);
fs.mkdirSync(outDir, { recursive: true });

const COMBO = 1 << 16;
const MODES = [1, 2, 3, 4, 5, 6, 7, 8, 9, COMBO | (1 << 9) | (1 << 5), COMBO | (1 << 8) | (1 << 6) | (1 << 4)];

function readPpm(p) {
  const d = fs.readFileSync(p);
  let pos = 2;
  const vals = [];
  while (vals.length < 3) {
    while (d[pos] === 32 || d[pos] === 10 || d[pos] === 13 || d[pos] === 9) pos++;
    if (d[pos] === 35) { while (d[pos] !== 10) pos++; continue; }
    let v = 0;
    while (d[pos] >= 48 && d[pos] <= 57) v = v * 10 + (d[pos++] - 48);
    vals.push(v);
  }
  pos++;
  const [w, h] = vals;
  const px = new Int32Array(w * h);
  for (let i = 0; i < w * h; i++, pos += 3) px[i] = 0xFF000000 | (d[pos] << 16) | (d[pos + 1] << 8) | d[pos + 2];
  return { px, w, h };
}
const raw = (name, px) => fs.writeFileSync(path.join(outDir, name), Buffer.from(px.buffer, px.byteOffset, px.byteLength));
const f3 = (v) => v.toFixed(3);

function ops() {
  core.opsClear();
  core.opsAdd(0, 0.03, new Float32Array([0.20, 0.20, 0.45, 0.24, 0.60, 0.21]));
  core.opsAdd(1, 0, new Float32Array([0.55, 0.55, 0.80, 0.55, 0.80, 0.70, 0.55, 0.70]));
  core.opsAdd(2, 0.025, new Float32Array([0.30, 0.80, 0.40, 0.82]));
  core.opsAdd(3, 0.04, new Float32Array([0.15, 0.40, 0.50, 0.41]));
  core.opsAdd(4, 0, new Float32Array(0));
}

function readWords(p) {
  const texts = [], boxes = [], lines = [], confs = [];
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    if (line.trim().length === 0) continue;
    const t = line.split('\t');
    if (t.length < 6) continue;
    texts.push(t[5]);
    boxes.push(parseFloat(t[0]), parseFloat(t[1]), parseFloat(t[2]), parseFloat(t[3]));
    lines.push(parseInt(t[4], 10));
    confs.push(t.length > 6 ? parseFloat(t[6]) : 1);
  }
  return { texts: texts.join('\n'), boxes: new Float32Array(boxes), lines: new Int32Array(lines), confs: new Float32Array(confs), n: texts.length };
}

// FNV-1a 64 bit trên các byte r, g, b, a của từng điểm ảnh — đúng như DumpCore (để so mã băm ảnh nhận dạng lại / hình cắt)
function fnvPixels(px) {
  let hi = 0xcbf29ce4, lo = 0x84222325; // h = hi:lo
  const mul = (b) => {
    lo ^= b;
    // h *= 0x100000001b3 (= 2^40 + 0x1b3) theo modulo 2^64
    const l0 = lo & 0xFFFF, l1 = lo >>> 16, h0 = hi & 0xFFFF, h1 = hi >>> 16;
    let c0 = l0 * 0x1b3;
    let c1 = l1 * 0x1b3 + (c0 >>> 16);
    let c2 = h0 * 0x1b3 + (c1 >>> 16);
    let c3 = h1 * 0x1b3 + (c2 >>> 16);
    c0 &= 0xFFFF; c1 &= 0xFFFF; c2 &= 0xFFFF; c3 &= 0xFFFF;
    // + (h << 40): 40 = 32 + 8 -> phần thấp 24 bit của lo vào hi từ bit 8
    const add = (lo << 8) >>> 0;
    const nhi = (((c3 << 16) | c2) >>> 0) + add;
    lo = ((c1 << 16) | c0) >>> 0;
    hi = nhi >>> 0;
  };
  for (let i = 0; i < px.length; i++) {
    const c = px[i];
    mul((c >> 16) & 255);
    mul((c >> 8) & 255);
    mul(c & 255);
    mul((c >>> 24) & 255);
  }
  return hi.toString(16).padStart(8, '0') + lo.toString(16).padStart(8, '0');
}

const names = fs.readdirSync(inDir).sort();
const t0 = performance.now();

if (kind === 'img') {
  if (core.api() < 1) throw new Error('core.js không đúng phiên bản');
  const res = [];
  for (const n of names) {
    if (!n.endsWith('.ppm')) continue;
    const name = n.slice(0, -4);
    const { px: src, w, h } = readPpm(path.join(inDir, n));
    const q = core.detect(src.slice(), w, h);
    res.push('det ' + name + ' ' + w + ' ' + h + (q ? ' ' + Array.from(q, f3).join(' ') : ' none'));
    if (name.startsWith('edge_')) continue; // make_edge_scenes.py --ppm: chỉ so bộ tìm mép
    const wq = q && core.isConvex(q) ? q : new Float32Array([0, 0, w, 0, w, h, 0, h]);
    const os = core.outputSize(wq, w, h, -1, true, 900);
    const warped = core.warp(src, w, h, wq, os[0], os[1]);
    res.push('warp ' + name + ' ' + os[0] + ' ' + os[1]);
    raw(name + '.warp.raw', warped);
    for (const m of MODES) {
      const px = src.slice();
      core.enhance(px, w, h, m, true);
      raw(name + '.f' + m + '.raw', px);
    }
    let px = src.slice();
    core.enhance(px, w, h, 9, false);
    raw(name + '.f9ng.raw', px);
    px = src.slice();
    ops();
    core.applyErase(px, w, h);
    raw(name + '.erase.raw', px);
    res.push('finger ' + name + ' ' + (core.hasFinger(src.slice(), w, h) ? 1 : 0));
    res.push('size ' + name + ' ' + w + ' ' + h);
    // định dạng điểm ảnh của canvas: đổi chỗ đỏ / xanh hai lần phải trả lại ảnh cũ
    const sw = src.slice();
    core.swapRB(sw);
    const one = sw[0];
    core.swapRB(sw);
    for (let i = 0; i < sw.length; i++) if (sw[i] !== src[i]) throw new Error('swapRB sai ở ' + name);
    if (((one >> 16) & 255) !== (src[0] & 255) || (one & 255) !== ((src[0] >> 16) & 255)) throw new Error('swapRB không đổi kênh');
  }
  fs.writeFileSync(path.join(outDir, 'results.txt'), res.join('\n') + '\n');
  const jpegs = names.filter((n) => n.endsWith('.jpg')).map((n) => fs.readFileSync(path.join(inDir, n)));
  if (jpegs.length) {
    for (let m = 0; m < 3; m++) {
      core.pdfBegin();
      for (const j of jpegs) core.pdfAdd(new Int8Array(j.buffer, j.byteOffset, j.byteLength));
      const pdf = core.pdfEnd(m, 'Biên bản thử nghiệm số 12 — ấệữ');
      fs.writeFileSync(path.join(outDir, 'all.' + m + '.pdf'), Buffer.from(pdf.buffer, pdf.byteOffset, pdf.byteLength));
    }
    const info = core.jpegInfo(new Int8Array(jpegs[0].buffer, jpegs[0].byteOffset, jpegs[0].byteLength));
    if (!info || info[0] <= 0 || info[1] <= 0) throw new Error('jpegInfo sai');
  }
  console.log('JS (ảnh): ' + res.filter((l) => l.startsWith('det ')).length + ' ảnh, ' + Math.round(performance.now() - t0) + ' ms');
} else if (kind === 'word') {
  let syl = 0;
  if (spellPath && spellPath !== 'none') {
    const d = fs.readFileSync(spellPath);
    syl = core.spellLoad(new Int8Array(d.buffer, d.byteOffset, d.byteLength));
    if (syl <= 0) throw new Error('không nạp được dữ liệu sửa chính tả');
  }
  const MODE_NAMES = ['a4', 'letter', 'fit'];
  let pages = 0;
  const res = [];
  for (const n of names) {
    if (!n.endsWith('.ppm')) continue;
    const name = n.slice(0, -4);
    const wf = path.join(inDir, name + '.words.tsv');
    if (!fs.existsSync(wf)) continue;
    const { px, w, h } = readPpm(path.join(inDir, n));
    const words = readWords(wf);
    const wf2 = path.join(inDir, name + '.words2.tsv');
    const words2 = fs.existsSync(wf2) ? readWords(wf2) : null;
    pages++;
    for (let m = 0; m < 3; m++) {
      core.wordBegin();
      let info = core.wordAnalyze(px, w, h, words.texts, words.boxes, words.lines, words.confs, m);
      const tag = name + ' ' + MODE_NAMES[m];
      const rr = core.wordReread();
      const rereadN = info[2];
      const rereadLine = 'reread ' + tag + ' ' + rereadN + ' ' + (rr ? fnvPixels(rr) : 'none');
      if (words2) info = core.wordAnalyzeAgain(words2.texts, words2.boxes, words2.lines, words2.confs);
      const picLines = [];
      for (let i = 0; i < info[3]; i++) {
        const sz = core.wordPicSize(i);
        const pix = core.wordPic(i);
        if (pix.length !== sz[0] * sz[1]) throw new Error('kích thước hình sai: ' + name);
        picLines.push('pic ' + tag + ' ' + i + ' ' + sz[0] + ' ' + sz[1] + ' ' + pix.length + ' ' + fnvPixels(pix));
        core.wordSetPic(i, new Int8Array([255, 216, 255, 217]));
      }
      res.push('word ' + tag + ' lines=' + info[0] + ' tableBlocks=' + info[1] + ' pics=' + info[3]);
      res.push(rereadLine);
      for (const l of picLines) res.push(l);
      core.wordKeep();
      fs.writeFileSync(path.join(outDir, name + '.' + MODE_NAMES[m] + '.document.xml'), core.wordXml());
      if (m === 0) {
        const docx = core.wordEnd(name, '2026-01-02T03:04:05Z');
        fs.mkdirSync(path.join(outDir, 'docx'), { recursive: true });
        fs.writeFileSync(path.join(outDir, 'docx', name + '.docx'), Buffer.from(docx.buffer, docx.byteOffset, docx.byteLength));
      }
    }
  }
  fs.writeFileSync(path.join(outDir, 'word_results.txt'), res.join('\n') + '\n');
  // spell_cases.tsv -> spell.txt (cùng định dạng DumpCore.dumpSpell, trừ dòng đầu)
  const sf = path.join(inDir, 'spell_cases.tsv');
  if (syl > 0 && fs.existsSync(sf)) {
    const rawLines = fs.readFileSync(sf, 'utf8').split('\n');
    if (rawLines.length && rawLines[rawLines.length - 1] === '') rawLines.pop();
    const pgs = [];
    let cur = [];
    for (const l of rawLines) {
      if (l === '=====') { pgs.push(cur); cur = []; } else cur.push(l);
    }
    if (cur.length) pgs.push(cur);
    let out = '', nLines = 0, nChanged = 0, nUnstable = 0;
    for (const pg of pgs) {
      const r = core.spellPage(pg.join('\n')).split('\n');
      const r2 = core.spellPage(r.join('\n')).split('\n');
      for (let i = 0; i < pg.length; i++) {
        nLines++;
        if (r[i] !== pg[i]) nChanged++;
        if (r2[i] !== r[i]) nUnstable++;
        out += r[i] + '\n';
      }
      out += '=====\n';
    }
    fs.writeFileSync(path.join(outDir, 'spell.txt'), 'spell js ' + syl + ' ' + pgs.length + ' ' + nLines + ' ' + nChanged + ' ' + nUnstable + '\n' + out);
  }
  console.log('JS (Word): ' + pages + ' trang x 3 khổ giấy, ' + Math.round(performance.now() - t0) + ' ms');
} else {
  throw new Error('kiểu không rõ: ' + kind);
}
