// Chuyển các trang thử sang Word bằng ĐÚNG các thành phần của bản web — lõi JavaScript (core.js) + bộ nhận dạng chữ
// Tesseract.js + lớp nối app/js/ocrwords.js — nhưng chạy trong Node (không cần trình duyệt), để đo chất lượng chuyển sang
// Word với bộ nhận dạng THẬT trên các trang có đáp án (tests/tools/make_word_pages.py) và kiểm bằng check_docx.py.
//
//   node web/tests/core/ocr_pages.mjs <core.js> <thư-mục-trang (.ppm)> <thư-mục-ra> <vispell.txt|none> [lọc-tên]
//
// Ghi <tên>.docx, <tên>.words.tsv (+ .words2.tsv: lượt nhận dạng lại), in thời gian. Khác bản web ở hai chỗ nhỏ: trang
// nhỏ được phóng lên bằng nội suy song tuyến tính (trình duyệt: canvas), hình cắt nhúng vào Word là ảnh JPEG 1x1 (Node
// không có bộ mã hoá JPEG; trình duyệt dùng canvas). Biến môi trường: OCR_PSM / OCR_PSM2 (chế độ tách trang của lượt 1 /
// lượt nhận dạng lại; "11+6" = đọc hai lần rồi gộp, như ứng dụng), REREAD_DUMP=1 (ghi ảnh nhận dạng lại <tên>.reread.ppm;
// trang lớn: ghi thêm ảnh phân tích <tên>.ppm khớp với toạ độ trong file .tsv),
// DESKEW=0 (không nắn nghiêng trang trước khi nhận dạng — app/js/deskew.js — để đo riêng tác dụng của bước đó).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { wordsFromTesseract, wordsToTsv, mergeWords } from '../../app/js/ocrwords.js';
import { pageTilt, rotate } from '../../app/js/deskew.js';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const [, , corePath, inDir, outDir, vispell = 'none', filt = ''] = process.argv;
if (!corePath || !inDir || !outDir) {
  console.error('cách dùng: node ocr_pages.mjs <core.js> <thư-mục-trang> <thư-mục-ra> <vispell.txt|none> [lọc-tên]');
  process.exit(2);
}
const core = await import(pathToFileURL(path.resolve(corePath)).href);
const { createWorker, PSM } = require('tesseract.js');
fs.mkdirSync(outDir, { recursive: true });

// ảnh JPEG 1x1 hợp lệ (nền trắng) cho hình cắt
const JPEG_1X1 = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=',
  'base64');

function readPpm(file) {
  const buf = fs.readFileSync(file);
  let pos = 0;
  const tok = () => {
    while (buf[pos] === 0x23 || buf[pos] <= 32) {
      if (buf[pos] === 0x23) while (buf[pos] !== 10) pos++;
      pos++;
    }
    let s = '';
    while (buf[pos] > 32) s += String.fromCharCode(buf[pos++]);
    return s;
  };
  if (tok() !== 'P6') throw new Error('không phải P6: ' + file);
  const w = +tok(), h = +tok();
  tok();
  pos++;
  const px = new Int32Array(w * h);
  for (let i = 0, p = pos; i < w * h; i++, p += 3) px[i] = (255 << 24) | (buf[p] << 16) | (buf[p + 1] << 8) | buf[p + 2];
  return { px, w, h, file: buf };
}

/** Ảnh ARGB -> file PNM (P6) trong bộ nhớ để đưa cho Tesseract. */
function toPpm(px, w, h) {
  const head = Buffer.from('P6\n' + w + ' ' + h + '\n255\n', 'latin1');
  const body = Buffer.alloc(w * h * 3);
  for (let i = 0, p = 0; i < w * h; i++) {
    const c = px[i];
    body[p++] = (c >> 16) & 255;
    body[p++] = (c >> 8) & 255;
    body[p++] = c & 255;
  }
  return Buffer.concat([head, body]);
}

/** Phóng ảnh ARGB lên k lần (nội suy song tuyến tính) — như ứng dụng làm với trang nhỏ trước khi nhận dạng. */
function upscale(px, w, h, k) {
  const bw = Math.max(1, Math.round(w * k)), bh = Math.max(1, Math.round(h * k));
  const out = new Int32Array(bw * bh);
  for (let y = 0; y < bh; y++) {
    const fy = Math.min(h - 1, Math.max(0, (y + 0.5) * h / bh - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(h - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < bw; x++) {
      const fx = Math.min(w - 1, Math.max(0, (x + 0.5) * w / bw - 0.5));
      const x0 = Math.floor(fx), x1 = Math.min(w - 1, x0 + 1), tx = fx - x0;
      const a = px[y0 * w + x0], b = px[y0 * w + x1], c = px[y1 * w + x0], d = px[y1 * w + x1];
      let v = 255 << 24;
      for (let sh = 16; sh >= 0; sh -= 8) {
        const top = ((a >> sh) & 255) * (1 - tx) + ((b >> sh) & 255) * tx;
        const bot = ((c >> sh) & 255) * (1 - tx) + ((d >> sh) & 255) * tx;
        v |= Math.round(top * (1 - ty) + bot * ty) << sh;
      }
      out[y * bw + x] = v;
    }
  }
  return { px: out, w: bw, h: bh };
}

/** Thu nhỏ ảnh ARGB còn bw x bh (trung bình theo diện tích) — ảnh phân tích của trang lớn hơn 2400. */
function downscale(px, w, h, bw, bh) {
  const out = new Int32Array(bw * bh);
  for (let y = 0; y < bh; y++) {
    const fy0 = y * h / bh, fy1 = (y + 1) * h / bh;
    for (let x = 0; x < bw; x++) {
      const fx0 = x * w / bw, fx1 = (x + 1) * w / bw;
      let r = 0, g = 0, b = 0, sum = 0;
      for (let yy = Math.floor(fy0); yy < fy1 && yy < h; yy++) {
        const wy = Math.min(fy1, yy + 1) - Math.max(fy0, yy);
        for (let xx = Math.floor(fx0); xx < fx1 && xx < w; xx++) {
          const q = wy * (Math.min(fx1, xx + 1) - Math.max(fx0, xx)), c = px[yy * w + xx];
          r += q * ((c >> 16) & 255);
          g += q * ((c >> 8) & 255);
          b += q * (c & 255);
          sum += q;
        }
      }
      out[y * bw + x] = (255 << 24) | (Math.round(r / sum) << 16) | (Math.round(g / sum) << 8) | Math.round(b / sum);
    }
  }
  return out;
}

/** Trang nghiêng nhiều được quay thẳng lại trước khi nhận dạng và dàn trang, như ứng dụng. Trả về [ảnh ARGB, góc (độ)]. */
function deskewed(px, w, h) {
  if (process.env.DESKEW === '0') return [px, 0];
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0, o = 0; i < w * h; i++, o += 4) {
    const c = px[i];
    rgba[o] = (c >> 16) & 255;
    rgba[o + 1] = (c >> 8) & 255;
    rgba[o + 2] = c & 255;
    rgba[o + 3] = 255;
  }
  const tilt = pageTilt(rgba, w, h);
  if (!tilt) return [px, 0];
  const r = rotate(rgba, w, h, -tilt);
  const out = new Int32Array(w * h);
  for (let i = 0, o = 0; i < w * h; i++, o += 4) out[i] = (255 << 24) | (r[o] << 16) | (r[o + 1] << 8) | r[o + 2];
  return [out, tilt * 180 / Math.PI];
}

/** Ảnh đưa cho bộ nhận dạng: trang cạnh dài dưới 1600 được phóng lên (tối đa 3 lần, tới 2400) như app/js/wordexport.js. */
function forOcr(px, w, h) {
  const l = Math.max(w, h);
  if (l >= 1600) return { file: toPpm(px, w, h), kx: 1, ky: 1 };
  const b = upscale(px, w, h, Math.min(3, 2400 / l));
  return { file: toPpm(b.px, b.w, b.h), kx: w / b.w, ky: h / b.h };
}

/** Cạnh dài tối đa của ảnh phân tích (MAX_LONG của app/js/wordexport.js). */
const MAX_LONG = 2400;

const dataDir = path.join(here, '..', '..', 'node_modules', '@tesseract.js-data', 'vie', '4.0.0_best_int');
const t0 = Date.now();
const worker = await createWorker('vie', 1, { langPath: dataDir, cacheMethod: 'none', gzip: true });
// chế độ tách trang của từng lượt như ứng dụng (app/js/ocr.js); biến môi trường OCR_PSM / OCR_PSM2 để thử chế độ khác
const PSM1 = process.env.OCR_PSM || PSM.AUTO;
const PSM2 = process.env.OCR_PSM2 || (PSM.SPARSE_TEXT + '+' + PSM.SINGLE_BLOCK);
let psmNow = null;
async function setPsm(v) {
  if (psmNow === v) return;
  await worker.setParameters({ tessedit_pageseg_mode: v });
  psmNow = v;
}
await setPsm(PSM1);
const tInit = Date.now() - t0;

let spell = 0;
if (vispell !== 'none') spell = core.spellLoad(new Int8Array(fs.readFileSync(vispell)));

async function ocr(image, kx = 1, ky = 1, psm = PSM1) {
  await setPsm(psm);
  const { data } = await worker.recognize(image, {}, { blocks: true });
  return wordsFromTesseract(data, kx, ky, image);
}

const names = fs.readdirSync(inDir).filter((f) => f.endsWith('.ppm') && (!filt || f.includes(filt))).map((f) => f.slice(0, -4)).sort();
let tOcr = 0, tCore = 0, nWords = 0, nReread = 0, nPages = 0;
for (const name of names) {
  const img = readPpm(path.join(inDir, name + '.ppm'));
  let t1 = Date.now();
  const [upright, tilt] = deskewed(img.px, img.w, img.h);
  img.px = upright;
  const in1 = forOcr(img.px, img.w, img.h);
  const long = Math.max(img.w, img.h);
  if (long > MAX_LONG) {
    // trang lớn: nhận dạng trên ảnh đầy đủ, dàn trang trên ảnh phân tích cạnh dài 2400 (app/js/wordexport.js)
    const bw = Math.round(img.w * MAX_LONG / long), bh = Math.round(img.h * MAX_LONG / long);
    img.px = downscale(img.px, img.w, img.h, bw, bh);
    in1.kx = bw / img.w;
    in1.ky = bh / img.h;
    img.w = bw;
    img.h = bh;
    if (process.env.REREAD_DUMP) fs.writeFileSync(path.join(outDir, name + '.ppm'), toPpm(img.px, bw, bh));
  }
  const ws = await ocr(in1.file, in1.kx, in1.ky);
  tOcr += Date.now() - t1;
  fs.writeFileSync(path.join(outDir, name + '.words.tsv'), wordsToTsv(ws));
  t1 = Date.now();
  core.wordBegin();
  let info = core.wordAnalyze(img.px, img.w, img.h, ws.texts.join('\n'), new Float32Array(ws.boxes), new Int32Array(ws.lines), new Float32Array(ws.confs), 0);
  tCore += Date.now() - t1;
  let again = 0;
  if (info[2] > 0) {
    const rr = core.wordReread();
    if (rr) {
      t1 = Date.now();
      const in2 = forOcr(rr, img.w, img.h);
      if (process.env.REREAD_DUMP) fs.writeFileSync(path.join(outDir, name + '.reread.ppm'), in2.file);
      let ws2 = null;
      for (const m of String(PSM2).split('+')) {
        const part = await ocr(in2.file, in2.kx, in2.ky, m);
        ws2 = ws2 ? mergeWords(ws2, part) : part;
      }
      tOcr += Date.now() - t1;
      fs.writeFileSync(path.join(outDir, name + '.words2.tsv'), wordsToTsv(ws2));
      again = ws2.texts.length;
      if (again > 0) {
        t1 = Date.now();
        const i2 = core.wordAnalyzeAgain(ws2.texts.join('\n'), new Float32Array(ws2.boxes), new Int32Array(ws2.lines), new Float32Array(ws2.confs));
        tCore += Date.now() - t1;
        if (i2) info = i2;
      }
    }
  }
  if (info[0] === 0) {
    core.wordDrop();
    core.wordPicturePage(img.w, img.h, 0, new Int8Array(JPEG_1X1));
  } else {
    for (let i = 0; i < info[3]; i++) core.wordSetPic(i, new Int8Array(JPEG_1X1));
    core.wordKeep();
  }
  const docx = core.wordEnd(name, '2026-01-01T00:00:00Z');
  fs.writeFileSync(path.join(outDir, name + '.docx'), Buffer.from(docx.buffer, docx.byteOffset, docx.length));
  nWords += ws.texts.length;
  nReread += again;
  nPages++;
  console.log(name + ' ' + img.w + 'x' + img.h + ': ' + ws.texts.length + ' từ (+' + again + ' nhận dạng lại) -> ' + info[0] + ' dòng, ' + info[1] + ' bảng, ' + info[3] + ' hình'
    + (tilt ? ', đã nắn nghiêng ' + tilt.toFixed(1) + ' độ' : ''));
}
await worker.terminate();
console.log('Tesseract.js (vie): ' + nPages + ' trang, ' + nWords + ' từ (+' + nReread + '), khởi động ' + tInit + ' ms, nhận dạng ' + Math.round(tOcr / Math.max(1, nPages)) + ' ms/trang, dàn trang '
  + Math.round(tCore / Math.max(1, nPages)) + ' ms/trang, sửa chính tả ' + (spell > 0 ? 'bật (' + spell + ' âm tiết)' : 'tắt'));
