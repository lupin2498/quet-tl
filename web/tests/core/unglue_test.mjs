// Kiểm phần tách các từ bị bộ nhận dạng đọc dính ("Sốlượng", "Bàn7") — app/js/unglue.js + ocrwords.js — không cần Tesseract:
//  1. quy tắc hình dạng âm tiết nhận hầu hết âm tiết của từ điển (vispell.txt), không nhận chữ viết tắt;
//  2. từ vẽ bằng các nét mực với khe cho trước: có khe thật ở ranh giới hai từ thì tách đúng chỗ, khung hai từ nằm hai bên
//     khe; không có khe, khe chỗ khác, mã hiệu / số / từ viết liền thật thì giữ nguyên.
// Có thêm hai thư mục thì kiểm kết quả nhận dạng THẬT của ocr_pages.mjs: không còn từ nào của đáp án dính vào nhau, không từ
// nào bị tách đôi.
//
//   node web/tests/core/unglue_test.mjs <vispell.txt> [<thư-mục-trang (.gt.json)> <thư-mục-ra của ocr_pages.mjs (.words.tsv)>]
import fs from 'node:fs';
import path from 'node:path';
import { isSyllable } from '../../app/js/unglue.js';
import { cleanWord, wordsFromTesseract } from '../../app/js/ocrwords.js';

const [, , spellFile, pagesDir, ocrDir] = process.argv;
let bad = 0, checks = 0;
function check(ok, what) {
  checks++;
  if (!ok) {
    bad++;
    console.log('FAIL ' + what);
  }
}

// ------------------------------------------------------------------ 1. hình dạng âm tiết
const syls = [];
let inS = false;
for (const l of fs.readFileSync(spellFile, 'utf8').split('\n')) {
  if (/^[A-Z] \d+$/.test(l)) inS = l[0] === 'S';
  else if (inS && l && l[0] !== '#') syls.push(l.split(' ')[0]);
}
const missed = syls.filter((s) => !isSyllable(s));
check(syls.length > 5000 && missed.length <= 30, 'quy tắc âm tiết bỏ sót ' + missed.length + ' / ' + syls.length + ' âm tiết của từ điển: ' + missed.slice(0, 40).join(' '));
for (const s of ['tb', 'qđ', 'kg', 'vnđ', 'nlàm', 'htiền', 'tsắt', 'ghai', 'ngiá', 'các̣', 'hoc', 'sap', 'thấú', 'lượngh', '4', '']) check(!isSyllable(s), 'nhận nhầm là âm tiết: "' + s + '"');
for (const s of ['gì', 'giếng', 'giữa', 'quốc', 'quýt', 'quỳnh', 'nghiêng', 'khuya', 'khuỷu', 'ngoằn', 'ý', 'ở', 'SỐ', 'Đức', 'thuở', 'boong']) check(isSyllable(s), 'không nhận âm tiết "' + s + '"');

// ------------------------------------------------------------------ 2. từ vẽ bằng các nét mực
const ROW = 40, CH = 30, CW = 12, LETTER = 2;
/** Vẽ các mảnh cách nhau gap điểm ảnh (chữ trong một mảnh cách nhau letter) -> {word, img}. lean: độ nghiêng của chữ. */
function draw(pieces, { gap = 12, letter = LETTER, lean = 0, underline = false, jitter = 0 } = {}) {
  const syms = [];
  let x = 20;
  const ink = [];
  pieces.forEach((p, k) => {
    if (k) x += gap - letter;
    Array.from(p.normalize('NFC')).forEach((ch, i) => {
      const w = /[.,:;'-]/.test(ch) ? 5 : /[ilt1]/.test(ch) ? 7 : CW;
      ink.push([x, w]);
      const j = jitter * ((i % 2) * 2 - 1);
      syms.push({ text: ch, bbox: { x0: x + j, y0: 10, x1: x + w + lean * CH + j, y1: 10 + CH } });
      x += w + letter;
    });
  });
  const W = Math.ceil(x + 30 + lean * CH), H = ROW + 20;
  const head = Buffer.from('P6\n' + W + ' ' + H + '\n255\n', 'latin1');
  const px = Buffer.alloc(W * H * 3, 250);
  const dot = (cx, cy) => px.fill(20, (cy * W + cx) * 3, (cy * W + cx) * 3 + 3);
  // chữ cái: hai nét đứng nối bằng một nét ngang ở giữa; dấu câu và chữ hẹp: một nét đứng
  for (const [a, w] of ink) {
    for (let y = 0; y < CH; y++) for (let i = 0; i < w; i++) if (w < CW || i < 3 || i >= w - 3 || Math.abs(y - CH / 2) < 2) dot(Math.round(a + i + lean * (CH - 1 - y)), 10 + y);
  }
  if (underline) for (let i = 15; i < W - 15; i++) dot(i, 10 + CH - 1);
  const text = pieces.join('').normalize('NFC');
  const bbox = { x0: syms[0].bbox.x0, y0: 10, x1: syms[syms.length - 1].bbox.x1, y1: 10 + CH };
  return { word: { text, bbox, confidence: 90, symbols: syms }, image: Buffer.concat([head, px]) };
}
function read(pieces, opt) {
  const { word, image } = draw(pieces, opt);
  const data = { blocks: [{ paragraphs: [{ lines: [{ words: [word], bbox: word.bbox, rowAttributes: { rowHeight: ROW } }] }] }] };
  return { word, ws: wordsFromTesseract(data, 1, 1, opt && opt.noImage ? null : image) };
}
const split = [['Số', 'lượng'], ['Tủ', 'hồ', 'sơ'], ['Chờ', 'sửa', 'chữa'], ['Giá', 'trị'], ['Tên', 'hàng'], ['Bàn', '7'], ['4', 'ngăn'], ['Lô', '15,'], ['VT,', 'HC.'],
  ['4,', 'ấp', '3'], ['-', 'Lưu:'], ['SỐ', 'LƯỢNG'], ['Mã', 'hiệu'], ['khu', 'B'], ['số', '02/KK'], ['Ở', 'đây'], ['Số:', '12']];
for (const p of split) {
  for (const opt of [{}, { jitter: 3 }, { lean: 0.25 }, { underline: true }]) {
    const { word, ws } = read(p, opt);
    check(ws.texts.join(' ') === p.join(' ').normalize('NFC'), 'phải tách "' + p.join('|') + '" ' + JSON.stringify(opt) + ' -> "' + ws.texts.join(' ') + '"');
    let prev = -1;
    for (let i = 0; i < ws.texts.length; i++) {
      const [x0, y0, x1, y1] = ws.boxes.slice(4 * i, 4 * i + 4);
      check(x0 > prev && x1 > x0 && y1 > y0 && x0 >= word.bbox.x0 - 0.01 && x1 <= word.bbox.x1 + 0.01, 'khung của "' + ws.texts[i] + '" trong "' + p.join('|') + '" sai: ' + [x0, y0, x1, y1]);
      prev = x1;
    }
  }
  check(read(p, { noImage: true }).ws.texts.length === 1, 'không có ảnh thì không được tách "' + p.join('') + '"');
  // cùng chữ đó nhưng viết liền (không khe) hoặc in thưa đều: không đủ bằng chứng
  check(read(p, { gap: LETTER }).ws.texts.length === 1, 'viết liền mà bị tách: "' + p.join('') + '"');
  check(read(p, { letter: 11 }).ws.texts.length === 1, 'in thưa đều mà bị tách: "' + p.join('') + '"');
}
for (const p of [['bêtông'], ['vắcxin'], ['xíchlô'], ['nghiêng'], ['TB', '-104'], ['A', '4'], ['QĐ', '12'], ['0123', '456'], ['1.250', '.000'], ['500', 'đ'], ['12', ':30'], ['1,', '5'],
  ['Mac', 'book'], ['th', 'ường'], ['ngh', 'iêng'], ['T', 'rang'], ['kg', '/m2'], ['I', 'rừ']]) {
  const ws = read(p).ws;
  check(ws.texts.length === 1, 'phải giữ nguyên "' + p.join('|') + '" -> "' + ws.texts.join(' ') + '"');
}
// dữ liệu hỏng: không ném lỗi, không mất chữ
for (const w of [{ text: 'Sốlượng', bbox: { x0: 0, y0: 0, x1: 90, y1: 30 } }, { text: 'Bàn7', bbox: { x0: 5, y0: 5, x1: 5, y1: 5 }, symbols: [] },
  { text: 'Bàn7', bbox: { x0: -50, y0: -50, x1: 9000, y1: 9000 }, symbols: Array.from('Bàn7').map((c) => ({ text: c, bbox: { x0: 1e9, y0: -5, x1: -1e9, y1: 3 } })) }]) {
  const img = { data: new Uint8Array(3 * 100 * 40).fill(255), off: 0, w: 100, h: 40 };
  check(cleanWord(w, 30, img).map((c) => c.text).join('') === w.text, 'mất chữ ở từ có khung hỏng: ' + w.text);
}

// ------------------------------------------------------------------ 3. kết quả nhận dạng thật
if (pagesDir && ocrDir) {
  const FILL = /^[._…]{2,}$/;
  let words = 0;
  const glued = [], broken = [];
  for (const f of fs.readdirSync(pagesDir).filter((x) => x.endsWith('.gt.json')).sort()) {
    const name = f.slice(0, -8);
    const tsv = path.join(ocrDir, name + '.words.tsv');
    if (!fs.existsSync(tsv)) continue;
    const want = new Set(), joined = new Set(), halves = new Map();
    for (const l of JSON.parse(fs.readFileSync(path.join(pagesDir, f), 'utf8')).lines) {
      if (l.leader) continue;
      const a = l.text.normalize('NFC').split(/\s+/).filter(Boolean);
      a.forEach((w) => want.add(w));
      for (let k = 2; k <= 4; k++) for (let i = 0; i + k <= a.length; i++) joined.add(a.slice(i, i + k).join(''));
    }
    for (const w of want) {
      for (let i = 1; i < w.length; i++) {
        // "20....", "....../ĐK-HTX": số / chữ và dòng chấm để điền đọc thành hai từ là đúng
        if (!FILL.test(w.slice(0, i)) && !FILL.test(w.slice(i))) halves.set(w.slice(0, i) + ' ' + w.slice(i), w);
      }
    }
    const rows = fs.readFileSync(tsv, 'utf8').split('\n').filter(Boolean).map((r) => r.split('\t'));
    words += rows.length;
    rows.forEach((r, i) => {
      const t = r[5];
      // "0123456" của số điện thoại "0123 456": chữ số dính nhau thì chính tả không cho biết gì
      if (!want.has(t) && joined.has(t) && !/^\d+$/.test(t)) glued.push(name + ': ' + t);
      const nx = rows[i + 1];
      if (nx && nx[4] === r[4] && halves.has(t + ' ' + nx[5]) && !want.has(t) && !want.has(nx[5])) broken.push(name + ': ' + t + '|' + nx[5]);
    });
  }
  check(words > 1000, 'không có kết quả nhận dạng để kiểm (' + words + ' từ)');
  check(glued.length === 0, 'còn ' + glued.length + ' từ dính nhau: ' + glued.slice(0, 20).join(', '));
  check(broken.length === 0, broken.length + ' từ bị tách đôi: ' + broken.slice(0, 20).join(', '));
  console.log('nhận dạng thật: ' + words + ' từ, dính nhau ' + glued.length + ', bị tách đôi ' + broken.length);
}
console.log('KẾT QUẢ KIỂM TRA TÁCH TỪ DÍNH: ' + checks + ' kiểm tra, ' + bad + ' lỗi');
process.exit(bad ? 1 : 0);
