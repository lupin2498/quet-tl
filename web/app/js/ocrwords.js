// Quy đổi kết quả của bộ nhận dạng chữ (Tesseract.js) về dạng "từ" của lõi dàn trang (DocLayout.Word): chữ đã chuẩn
// hoá NFC, khung theo điểm ảnh của ảnh phân tích, số dòng, độ tin cậy 0..1. Không dùng DOM — chạy được cả trong Node
// (web/tests/core/ocr_pages.mjs đo chất lượng trên các trang có đáp án).
//
// Lõi được viết cho ML Kit / Vision; Tesseract có vài thói quen riêng phải dọn ở lớp nối này:
//  - đường kẻ dọc của bảng đọc thành "|" dính vào đầu / cuối từ ("|Máy") hoặc đứng riêng -> bỏ ký tự vạch, thu khung về
//    phần chữ còn lại (theo khung từng ký tự); nếu để nguyên, chữ trong ô lệch về phía đường kẻ và từ sai chính tả;
//  - dòng chấm của biểu mẫu dính liền vào chữ đứng trước / sau ("kê:.........") -> tách thành từ riêng để lõi nhận ra
//    dòng chấm (DocLayout.findLeaders);
//  - hai ba từ đứng sát nhau — hay gặp nhất trong ô bảng — dính thành một ("Sốlượng", "Tủhồsơ", "Bàn7", "VT,HC.") -> tách
//    lại ở khe trắng THẬT trên ảnh, chỉ tại chỗ mà chính tả cho biết là hai từ (unglue.js);
//  - độ tin cậy theo thang 0..100.
import { glueCuts, pnmView } from './unglue.js';

/** Ký tự mà Tesseract hay đọc ra từ một đường kẻ dọc. */
const BARS = new Set(['|', '¦', '│', '┃', '║', '‖', '︱']);
const DOTS = new Set(['.', '…', '·', '‥', '․']);
/** Từ 4 dấu chấm liền nhau trở lên là dòng chấm. */
const LEADER_MIN = 4;

function isBar(ch) {
  return BARS.has(ch);
}

function isDot(ch) {
  return DOTS.has(ch);
}

function unionBox(syms, a, b) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = a; i < b; i++) {
    const bb = syms[i].bbox;
    if (!bb) continue;
    if (bb.x0 < x0) x0 = bb.x0;
    if (bb.y0 < y0) y0 = bb.y0;
    if (bb.x1 > x1) x1 = bb.x1;
    if (bb.y1 > y1) y1 = bb.y1;
  }
  return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
}

/** Nhóm ký tự liền nhau của một từ -> một từ, hoặc nhiều từ nếu bị đọc dính (khung cắt ở hai mép khe trắng). */
function unglued(syms, rowH, img) {
  const out = [];
  let from = 0, left = -Infinity;
  for (const c of glueCuts(syms, rowH, img).concat({ at: syms.length, a: Infinity, b: Infinity })) {
    const bb = unionBox(syms, from, c.at);
    const x0 = bb && Math.max(bb.x0, left), x1 = bb && Math.min(bb.x1, c.a);
    if (!bb || x1 <= x0) return []; // khung ký tự không dùng được: giữ nguyên từ
    out.push({ text: syms.slice(from, c.at).map((s) => s.text).join(''), bbox: { x0, y0: bb.y0, x1, y1: bb.y1 } });
    from = c.at;
    left = c.b;
  }
  return out;
}

/**
 * Tách một từ của Tesseract thành các từ sạch: [{text, bbox}]. Dùng khung từng ký tự khi có (symbols); không có thì chia
 * khung của từ theo số ký tự. rowH (chiều cao dòng) + img (ảnh đã nhận dạng, xem pnmView): để tách các từ bị đọc dính.
 */
export function cleanWord(w, rowH = 0, img = null) {
  const raw = (w.text || '').normalize('NFC');
  if (!raw.trim()) return [];
  let syms = null;
  if (Array.isArray(w.symbols) && w.symbols.length) {
    // mỗi "symbol" là một chữ (có thể gồm vài điểm mã); chỉ dùng khi ghép lại đúng bằng chữ của từ
    const joined = w.symbols.map((s) => (s.text || '').normalize('NFC')).join('');
    if (joined === raw.replace(/\s+/g, '')) syms = w.symbols.map((s) => ({ text: (s.text || '').normalize('NFC'), bbox: s.bbox }));
  }
  const real = !!syms;
  if (!syms) {
    // chia đều khung của từ cho từng ký tự
    const chars = Array.from(raw.replace(/\s+/g, ''));
    const bb = w.bbox;
    const n = chars.length;
    syms = chars.map((ch, i) => ({ text: ch, bbox: { x0: bb.x0 + ((bb.x1 - bb.x0) * i) / n, y0: bb.y0, x1: bb.x0 + ((bb.x1 - bb.x0) * (i + 1)) / n, y1: bb.y1 } }));
  }
  // bỏ ký tự vạch ở hai đầu
  let a = 0, b = syms.length;
  while (a < b && isBar(syms[a].text)) a++;
  while (b > a && isBar(syms[b - 1].text)) b--;
  if (a >= b) return [];
  // tách các dãy chấm dài dính với chữ
  const parts = [];
  let i = a;
  while (i < b) {
    const dot = isDot(syms[i].text);
    let j = i;
    while (j < b && isDot(syms[j].text) === dot) j++;
    parts.push({ dot, a: i, b: j });
    i = j;
  }
  // dãy chấm ngắn (dấu chấm câu, số thập phân, "v.v.") thuộc về chữ bên cạnh
  const groups = [];
  for (const p of parts) {
    const dotCount = p.dot ? syms.slice(p.a, p.b).reduce((s, x) => s + (x.text === '…' ? 3 : Array.from(x.text).length), 0) : 0;
    const leader = p.dot && dotCount >= LEADER_MIN;
    const last = groups[groups.length - 1];
    if (last && !leader && !last.leader) last.b = p.b;
    else groups.push({ leader, a: p.a, b: p.b });
  }
  const out = [];
  for (const g of groups) {
    const part = syms.slice(g.a, g.b);
    const text = part.map((s) => s.text).join('');
    const bbox = unionBox(syms, g.a, g.b) || w.bbox;
    if (!text || !bbox) continue;
    const words = img && real && !g.leader ? unglued(part, rowH, img) : [];
    if (words.length > 1) out.push(...words);
    else out.push({ text, bbox });
  }
  return out;
}

/**
 * Kết quả recognize(..., {blocks: true}) của Tesseract.js -> các từ cho lõi.
 * kx, ky: hệ số quy khung từ ảnh đưa cho bộ nhận dạng về ảnh phân tích. image: chính ảnh đó (file PNM trong bộ nhớ, như
 * ocr.js: ppm()) để tách các từ bị đọc dính; không có thì bỏ qua bước này.
 * Trả về {texts: [..], boxes: [x0, y0, x1, y1, ...], lines: [..], confs: [..]}.
 */
export function wordsFromTesseract(data, kx = 1, ky = 1, image = null) {
  const texts = [], boxes = [], lines = [], confs = [];
  const img = pnmView(image);
  let line = 0;
  for (const blk of (data && data.blocks) || []) {
    for (const par of blk.paragraphs || []) {
      for (const ln of par.lines || []) {
        line++;
        const rowH = (ln.rowAttributes && ln.rowAttributes.rowHeight) || (ln.bbox ? ln.bbox.y1 - ln.bbox.y0 : 0);
        for (const w of ln.words || []) {
          const conf = Math.max(0, Math.min(1, (Number(w.confidence) || 0) / 100));
          for (const c of cleanWord(w, rowH, img)) {
            // lõi tách các từ bằng ký tự xuống dòng: chữ không được chứa "\n" / tab
            const t = c.text.replace(/[\n\r\t]+/g, ' ').trim();
            if (!t) continue;
            texts.push(t);
            boxes.push(c.bbox.x0 * kx, c.bbox.y0 * ky, c.bbox.x1 * kx, c.bbox.y1 * ky);
            lines.push(line);
            confs.push(conf);
          }
        }
      }
    }
  }
  return { texts, boxes, lines, confs };
}

/**
 * Gộp hai lượt đọc cùng một ảnh: giữ mọi từ của a, thêm các từ của b không đè lên từ nào của a (phần chung quá 20% diện
 * tích của khung nhỏ hơn thì coi là cùng một chỗ). Số dòng của b được dời để không trùng số dòng của a.
 */
export function mergeWords(a, b) {
  const out = { texts: a.texts.slice(), boxes: a.boxes.slice(), lines: a.lines.slice(), confs: a.confs.slice() };
  let base = 0;
  for (const v of a.lines) base = Math.max(base, v);
  const n = a.texts.length;
  for (let i = 0; i < b.texts.length; i++) {
    const x0 = b.boxes[4 * i], y0 = b.boxes[4 * i + 1], x1 = b.boxes[4 * i + 2], y1 = b.boxes[4 * i + 3];
    const area = (x1 - x0) * (y1 - y0);
    let hit = false;
    for (let j = 0; j < n && !hit; j++) {
      const ix = Math.min(x1, a.boxes[4 * j + 2]) - Math.max(x0, a.boxes[4 * j]);
      const iy = Math.min(y1, a.boxes[4 * j + 3]) - Math.max(y0, a.boxes[4 * j + 1]);
      if (ix <= 0 || iy <= 0) continue;
      const other = (a.boxes[4 * j + 2] - a.boxes[4 * j]) * (a.boxes[4 * j + 3] - a.boxes[4 * j + 1]);
      if (ix * iy > 0.2 * Math.min(area, other)) hit = true;
    }
    if (hit) continue;
    out.texts.push(b.texts[i]);
    out.boxes.push(x0, y0, x1, y1);
    out.lines.push(base + b.lines[i]);
    out.confs.push(b.confs[i]);
  }
  return out;
}

/** Ghi các từ theo định dạng <tên>.words.tsv của công cụ kiểm thử (x0 y0 x1 y1 dòng chữ độ-tin-cậy). */
export function wordsToTsv(ws) {
  const rows = [];
  for (let i = 0; i < ws.texts.length; i++) {
    rows.push([Math.round(ws.boxes[4 * i]), Math.round(ws.boxes[4 * i + 1]), Math.round(ws.boxes[4 * i + 2]), Math.round(ws.boxes[4 * i + 3]), ws.lines[i], ws.texts[i],
      ws.confs[i].toFixed(3)].join('\t'));
  }
  return rows.join('\n') + (rows.length ? '\n' : '');
}
