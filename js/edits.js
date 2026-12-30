// Các chỉnh sửa trên trang — port của Edits.java (bản Android). Lưu dạng JSON chuẩn tắc (chỉ số nguyên + chuỗi, khoá theo
// thứ tự cố định) để cùng một nội dung luôn cho cùng một chuỗi: chuỗi này tham gia vào tên ảnh kết quả.
//
// - Xoá thông minh (op = {k: kiểu Retouch 0..4, w: bề rộng nét / bề ngang ảnh, p: [x0, y0, ...]}): toạ độ theo ảnh đã nắn
//   phẳng TRƯỚC khi lọc, áp trước bộ lọc.
// - Đánh dấu (mark): chữ ký, văn bản, nét vẽ, khảm, hình mờ — vẽ SAU khi lọc, trước khi xoay.
// Toạ độ chuẩn hoá theo ảnh đã nắn phẳng (chưa xoay), nhân 100000 khi lưu; độ dài tính theo bề ngang ảnh.
import { Geom } from './core.js';

export const SCALE = 100000;

export const Mark = { BRUSH: 0, MOSAIC: 1, TEXT: 2, SIGN: 3, WM: 4 };
export const Kind = { PEN: 0, RECT: 1, MAGIC: 2, TEXT: 3, HAND: 4 };

/** Màu ARGB dạng số nguyên có dấu 32 bit (như int của Java, để chuỗi JSON trùng dạng với bản Android). */
export function colorInt(argb) {
  return argb | 0;
}

export function cssColor(c) {
  const a = ((c >>> 24) & 255) / 255;
  return 'rgba(' + ((c >> 16) & 255) + ',' + ((c >> 8) & 255) + ',' + (c & 255) + ',' + (Math.round(a * 1000) / 1000) + ')';
}

const DEFAULT_COLOR = colorInt(0xFF1A1A1A);

function q(v) {
  if (!Number.isFinite(v)) return 0;
  // giới hạn để điểm nằm xa ngoài trang (sau khi cắt lại) không làm tràn số
  if (v > 20) v = 20;
  if (v < -20) v = -20;
  // Math.round của Java: làm tròn nửa về phía dương vô cùng, trên số float
  return Math.floor(Math.fround(Math.fround(v) * SCALE) + 0.5);
}

function ptsOut(p) {
  const a = [];
  if (p) for (const v of p) a.push(q(v));
  return a;
}

function int(v, def) {
  return Number.isFinite(v) ? Math.trunc(v) : def;
}

function ptsIn(a) {
  if (!Array.isArray(a)) return [];
  return a.map((v) => Math.fround(int(v, 0) / SCALE));
}

/** Ghi JSON như org.json của Android: khoá theo thứ tự chèn, "/" trong chuỗi thành "\/". */
function stringify(arr) {
  return JSON.stringify(arr).replace(/\//g, '\\/');
}

// ------------------------------------------------------------------ xoá thông minh

/** null nếu danh sách rỗng. */
export function eraseToJson(ops) {
  if (!ops || !ops.length) return null;
  const arr = [];
  for (const op of ops) {
    if (!op) continue;
    arr.push({ k: op.k, w: q(op.w), p: ptsOut(op.p) });
  }
  return arr.length ? stringify(arr) : null;
}

export function eraseFromArray(arr) {
  const out = [];
  if (!Array.isArray(arr)) return out;
  for (const o of arr) {
    if (!o || typeof o !== 'object') continue;
    const k = int(o.k, -1);
    if (k < Kind.PEN || k > Kind.HAND) continue;
    out.push({ k, w: Math.fround(int(o.w, 0) / SCALE), p: ptsIn(o.p) });
  }
  return out;
}

export function eraseFromJson(json) {
  if (!json) return [];
  try {
    return eraseFromArray(JSON.parse(json));
  } catch (e) {
    return [];
  }
}

// ------------------------------------------------------------------ đánh dấu

export function newMark(type) {
  return { type, color: DEFAULT_COLOR, width: 0, pts: null, text: null, file: null, x: 0.5, y: 0.5, size: 0, angle: 0 };
}

export function copyMark(m) {
  return { ...m, pts: m.pts ? m.pts.slice() : null };
}

export function marksToJson(marks) {
  if (!marks || !marks.length) return null;
  const arr = [];
  for (const m of marks) {
    if (!m) continue;
    let o;
    switch (m.type) {
      case Mark.BRUSH:
        o = { t: m.type, c: colorInt(m.color), w: q(m.width), p: ptsOut(m.pts) };
        break;
      case Mark.MOSAIC:
        o = { t: m.type, w: q(m.width), p: ptsOut(m.pts) };
        break;
      case Mark.TEXT:
        o = { t: m.type, s: m.text == null ? '' : m.text, c: colorInt(m.color), x: q(m.x), y: q(m.y), h: q(m.size), a: int(m.angle, 0) };
        break;
      case Mark.SIGN:
        o = { t: m.type, f: m.file == null ? '' : m.file, x: q(m.x), y: q(m.y), h: q(m.size), a: int(m.angle, 0) };
        break;
      case Mark.WM:
        o = { t: m.type, s: m.text == null ? '' : m.text, c: colorInt(m.color), h: q(m.size) };
        break;
      default:
        continue;
    }
    arr.push(o);
  }
  return arr.length ? stringify(arr) : null;
}

export function marksFromArray(arr) {
  const out = [];
  if (!Array.isArray(arr)) return out;
  for (const o of arr) {
    if (!o || typeof o !== 'object') continue;
    const m = newMark(int(o.t, -1));
    if (m.type < Mark.BRUSH || m.type > Mark.WM) continue;
    m.color = colorInt(int(o.c, DEFAULT_COLOR));
    m.width = Math.fround(int(o.w, 0) / SCALE);
    m.pts = 'p' in o ? ptsIn(o.p) : null;
    m.text = 's' in o ? String(o.s == null ? '' : o.s) : null;
    m.file = 'f' in o ? String(o.f == null ? '' : o.f) : null;
    m.x = Math.fround(int(o.x, SCALE / 2) / SCALE);
    m.y = Math.fround(int(o.y, SCALE / 2) / SCALE);
    m.size = Math.fround(int(o.h, 0) / SCALE);
    m.angle = int(o.a, 0);
    out.push(m);
  }
  return out;
}

export function marksFromJson(json) {
  if (!json) return [];
  try {
    return marksFromArray(JSON.parse(json));
  } catch (e) {
    return [];
  }
}

/** Chuẩn hoá dữ liệu đọc từ nơi lưu (để chuỗi trong bộ nhớ luôn ở dạng chuẩn tắc). */
export function canonErase(arr) {
  return eraseToJson(eraseFromArray(arr));
}

export function canonMarks(arr) {
  return marksToJson(marksFromArray(arr));
}

// ------------------------------------------------------------------ cắt lại

/**
 * Sau khi cắt lại trang: dời các chỉnh sửa theo vùng cắt mới để chúng vẫn nằm đúng chỗ trên giấy (với "Làm phẳng", vị trí
 * đánh dấu chỉ gần đúng vì trường nắn thẳng được ước lượng lại trên ảnh cắt mới).
 */
export function remap(page, oldQuad, newQuad) {
  if (!oldQuad || !newQuad || (page.erase == null && page.marks == null)) return;
  let same = true;
  for (let i = 0; i < 8; i++) if (Math.abs(oldQuad[i] - newQuad[i]) > 0.25) same = false;
  if (same) return;
  const k = Geom.remapScale(oldQuad, newQuad);
  if (page.erase != null) {
    const ops = eraseFromJson(page.erase);
    for (const op of ops) {
      op.p = Geom.remap(op.p, oldQuad, newQuad);
      op.w *= k;
    }
    page.erase = eraseToJson(ops);
  }
  if (page.marks != null) {
    const ms = marksFromJson(page.marks);
    for (const m of ms) {
      if (m.pts) m.pts = Geom.remap(m.pts, oldQuad, newQuad);
      const c = Geom.remap([m.x, m.y], oldQuad, newQuad);
      m.x = c[0];
      m.y = c[1];
      m.width *= k;
      if (m.type !== Mark.WM) m.size *= k;
    }
    page.marks = marksToJson(ms);
  }
}

// ------------------------------------------------------------------ tiêu đề trang

/** Tiêu đề trang của tài liệu {text, pageNum}: dòng chữ ở lề trên + số trang ở lề dưới. */
export function headerEmpty(hd) {
  return !hd || ((!hd.text || !hd.text.trim()) && !hd.pageNum);
}

/** Nội dung in trên trang thứ index (từ 0) trong tổng số count trang; null nếu không có gì. */
export function headerResolve(hd, index, count) {
  if (headerEmpty(hd)) return null;
  const t = hd.text == null ? '' : hd.text.trim();
  return t + '\n' + (hd.pageNum ? (index + 1) + '/' + count : '');
}
