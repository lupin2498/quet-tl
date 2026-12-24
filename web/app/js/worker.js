// Web Worker chạy lõi thuật toán (core.js: mã Java của bản Android biên dịch bằng TeaVM). Mỗi worker là một bản riêng của
// lõi; giao diện có ba worker: "xem trước" (việc ngắn, cần phản hồi nhanh), "kết quả" (ảnh trang đầy đủ), "xuất file"
// (PDF, Word).
//
// Giao thức: postMessage({id, op, args}) -> postMessage({id, ok, result | error}). Vùng nhớ điểm ảnh (ArrayBuffer) được
// CHUYỂN (transfer) qua lại, không sao chép. Điểm ảnh ở dạng RGBA theo byte của canvas; lõi dùng ARGB nên mỗi phép đổi
// chỗ đỏ / xanh trước và sau khi xử lý (core.swapRB).
import * as core from '../core.js';

const API = 1;

function argb(buf) {
  const px = new Int32Array(buf);
  core.swapRB(px);
  return px;
}

/** Trả mảng điểm ảnh ARGB của lõi về dạng RGBA của canvas (tại chỗ) và lấy vùng nhớ để chuyển đi. */
function rgba(px) {
  core.swapRB(px);
  return px.buffer;
}

/** Các từ của bộ nhận dạng chữ ({texts, boxes, lines, confs} — xem ocrwords.js) -> tham số của lõi. */
function words(ws) {
  const texts = Array.isArray(ws.texts) ? ws.texts.join('\n') : String(ws.texts || '');
  return [texts, new Float32Array(ws.boxes), new Int32Array(ws.lines), new Float32Array(ws.confs)];
}

/** Phiên Xóa thông minh đang mở: ảnh xem trước gốc (ARGB), ảnh đã xoá, bộ lọc của trang. */
let session = null;

/** Ảnh hiển thị của phiên: bản sao ảnh đã xoá qua bộ lọc của trang, KHÔNG nắn (nét vẽ phải trùng ảnh trước khi lọc). */
function eraseShown() {
  const px = session.erased.slice();
  if (session.filter) core.enhance(px, session.w, session.h, session.filter, false);
  return rgba(px);
}

function eraseRebuild(erase) {
  const { base, w, h } = session;
  const px = base.slice();
  if (erase && erase.length) {
    core.opsClear();
    for (const op of erase) core.opsAdd(op.k, op.w, new Float32Array(op.p));
    core.applyErase(px, w, h);
  }
  session.erased = px;
  const ob = eraseShown();
  return { result: { buf: ob }, transfer: [ob] };
}

const ops = {
  ping() {
    return { result: { api: core.api(), want: API } };
  },

  /** Tìm 4 góc trang: {buf, w, h} -> Float32Array(8) theo điểm ảnh của ảnh đưa vào, hoặc null. */
  detect({ buf, w, h }) {
    const q = core.detect(argb(buf), w, h);
    return { result: q ? Array.from(q) : null };
  },

  /** Nắn phẳng vùng tứ giác: {buf, sw, sh, quad, focal, maxOut} -> {buf, w, h}. quad = null: cả ảnh. */
  warp({ buf, sw, sh, quad, focal, maxOut }) {
    const src = argb(buf);
    let q = quad ? new Float32Array(quad) : null;
    if (!q || !core.isConvex(q)) q = new Float32Array([0, 0, sw, 0, sw, sh, 0, sh]);
    const os = core.outputSize(q, sw, sh, focal > 0 ? focal : -1, true, maxOut);
    const out = core.warp(src, sw, sh, q, os[0], os[1]);
    const w = os[0], h = os[1];
    const ob = rgba(out);
    return { result: { buf: ob, w, h }, transfer: [ob] };
  },

  /**
   * Chuỗi xử lý điểm ảnh của một trang đã nắn phẳng (như Processor.render của bản Android): dò ngón tay (tuỳ chọn) ->
   * xoá thông minh -> bộ lọc. {buf, w, h, erase: [{k, w, p}], filter, geometric, finger} -> {buf, finger: 0|1|2}.
   */
  process({ buf, w, h, erase, filter, geometric, finger }) {
    const px = argb(buf);
    let fg = 0;
    if (finger) {
      try {
        fg = core.hasFinger(px, w, h) ? 1 : 2;
      } catch (e) {
        fg = 2;
      }
    }
    if (erase && erase.length) {
      core.opsClear();
      for (const op of erase) core.opsAdd(op.k, op.w, new Float32Array(op.p));
      core.applyErase(px, w, h);
    }
    if (filter) core.enhance(px, w, h, filter, geometric !== false);
    const ob = rgba(px);
    return { result: { buf: ob, finger: fg }, transfer: [ob] };
  },

  // ---------------------------------------------------------------- phiên Xóa thông minh (giữ ảnh trong worker)

  /** Bắt đầu phiên: {buf (RGBA), w, h, filter, erase: [...]} -> {buf} ảnh xem trước (đã xoá + lọc, không nắn). */
  eraseBegin({ buf, w, h, filter, erase }) {
    const base = argb(buf);
    session = { base, erased: base.slice(), w, h, filter };
    return eraseRebuild(erase);
  },

  /** Áp thêm một thao tác: {op: {k, w, p}} -> {changed, buf?}. */
  eraseAdd({ op }) {
    if (!session) throw new Error('chưa mở trang để xoá');
    const { erased, w, h } = session;
    const changed = core.eraseOne(erased, w, h, op.k, op.w, new Float32Array(op.p));
    if (!changed) return { result: { changed: false } };
    const ob = eraseShown();
    return { result: { changed: true, buf: ob }, transfer: [ob] };
  },

  /** Dựng lại từ đầu theo danh sách thao tác (sau hoàn tác / làm lại): {erase: [...]} -> {buf}. */
  eraseRebuild({ erase }) {
    if (!session) throw new Error('chưa mở trang để xoá');
    return eraseRebuild(erase);
  },

  /** Trang chưa xoá gì, qua bộ lọc của trang (để so sánh): -> {buf}. */
  eraseOriginal() {
    if (!session) throw new Error('chưa mở trang để xoá');
    const px = session.base.slice();
    if (session.filter) core.enhance(px, session.w, session.h, session.filter, false);
    const ob = rgba(px);
    return { result: { buf: ob }, transfer: [ob] };
  },

  eraseEnd() {
    session = null;
    return { result: true };
  },

  /** Ghi PDF từ các ảnh JPEG: {jpegs: [ArrayBuffer], sizeMode, title} -> ArrayBuffer. */
  pdf({ jpegs, sizeMode, title }) {
    core.pdfBegin();
    for (const j of jpegs) core.pdfAdd(new Int8Array(j));
    const out = core.pdfEnd(sizeMode, title);
    return { result: out.buffer, transfer: [out.buffer] };
  },

  // ---------------------------------------------------------------- chuyển sang Word

  /** Nạp dữ liệu sửa chính tả; trả về số âm tiết (0: không dùng được). */
  spellLoad({ data }) {
    return { result: core.spellLoad(new Int8Array(data)) };
  },

  wordBegin() {
    core.wordBegin();
    return { result: true };
  },

  /** {buf (RGBA), w, h, words, sizeMode} -> {lines, tables, reread, pics}. Ảnh được giữ trong worker tới wordKeep / wordDrop. */
  wordAnalyze({ buf, w, h, words: ws, sizeMode }) {
    const i = core.wordAnalyze(argb(buf), w, h, ...words(ws), sizeMode);
    return { result: { lines: i[0], tables: i[1], reread: i[2], pics: i[3] } };
  },

  /** Ảnh để nhận dạng lại: {buf (RGBA), w, h} hoặc null. */
  wordReread({ w, h }) {
    const img = core.wordReread();
    if (!img) return { result: null };
    const ob = rgba(img);
    return { result: { buf: ob, w, h }, transfer: [ob] };
  },

  wordAnalyzeAgain({ words: ws }) {
    const i = core.wordAnalyzeAgain(...words(ws));
    return { result: i ? { lines: i[0], tables: i[1], reread: i[2], pics: i[3] } : null };
  },

  /** Hình thứ i của trang đang phân tích: {buf (RGBA), w, h}. */
  wordPic({ i }) {
    const sz = core.wordPicSize(i);
    const w = sz[0], h = sz[1];
    const ob = rgba(core.wordPic(i));
    return { result: { buf: ob, w, h }, transfer: [ob] };
  },

  wordSetPic({ i, data }) {
    core.wordSetPic(i, new Int8Array(data));
    return { result: true };
  },

  wordKeep() {
    core.wordKeep();
    return { result: true };
  },

  wordDrop() {
    core.wordDrop();
    return { result: true };
  },

  wordPicturePage({ w, h, sizeMode, jpeg }) {
    core.wordPicturePage(w, h, sizeMode, new Int8Array(jpeg));
    return { result: true };
  },

  /** Ghi file .docx: {title, isoTime} -> ArrayBuffer. */
  wordEnd({ title, isoTime }) {
    const out = core.wordEnd(title, isoTime);
    return { result: out.buffer, transfer: [out.buffer] };
  },
};

function message(e) {
  if (e == null) return 'không rõ nguyên nhân';
  // tràn bộ nhớ: trình duyệt báo RangeError khi không cấp được mảng lớn
  if (e instanceof RangeError || /out of memory|allocation failed|invalid array length/i.test(String(e && e.message))) return 'thiếu bộ nhớ';
  return String((e && e.message) || e);
}

self.onmessage = (ev) => {
  const { id, op, args } = ev.data;
  try {
    const fn = ops[op];
    if (!fn) throw new Error('phép không rõ: ' + op);
    const r = fn(args || {});
    self.postMessage({ id, ok: true, result: r.result }, r.transfer || []);
  } catch (e) {
    self.postMessage({ id, ok: false, error: message(e) });
  }
};

self.postMessage({ ready: true, api: core.api() });
