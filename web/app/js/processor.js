// Xử lý ảnh nền: tìm vùng trang, nắn phẳng, lọc, dựng ảnh kết quả — port của Processor.java.
// Chỉnh sửa trang KHÔNG phá huỷ: ảnh kết quả được dựng lại theo thứ tự nắn phẳng -> dò ngón tay -> xoá -> lọc -> đánh dấu
// -> xoay -> tiêu đề. Tên ảnh kết quả = băm của mọi tham số nên kết quả cũ được dùng lại.
import { previewCore, CoreWorker, Cancelled, Filter } from './core.js';
import * as Store from './store.js';
import * as Edits from './edits.js';
import { MarkRender, drawHeader } from './markrender.js';
import {
  MAX_SRC, MAX_OUT, DETECT_DIM, PREVIEW_MAX, decode, closeImage, drawScaled, pixels, fromPixels, toJpeg, rotate, release, ctx2d, shrink,
} from './imaging.js';

/** Worker dựng ảnh kết quả (một việc một lúc; huỷ việc đang chạy khi tham số của chính trang đó đổi). */
const renderCore = new CoreWorker('ket-qua');

const THUMB_MAX = 420;

// ---------------------------------------------------------------- băm như Java (tên file ổn định theo tham số)

function strHash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return h;
}

function hex(i) {
  return (i >>> 0).toString(16);
}

function quadHash(q) {
  if (!q) return 0;
  let h = 1;
  for (let i = 0; i < 8; i++) h = (Math.imul(h, 31) + Math.floor(Math.fround(Math.fround(q[i]) * 4) + 0.5)) | 0;
  return h;
}

export function warpName(p) {
  const h = (Math.imul(p.src == null ? 0 : strHash(p.src), 31) + quadHash(p.quad)) | 0;
  return 'w_' + p.id + '_' + hex(h) + '.jpg';
}

export function outName(p) {
  let h = strHash(warpName(p));
  h = (Math.imul(h, 31) + p.filter) | 0;
  h = (Math.imul(h, 31) + p.rot) | 0;
  // chỉ trộn khi có chỉnh sửa
  if (p.erase != null) h = (Math.imul(h, 31) + strHash(p.erase)) | 0;
  if (p.marks != null) h = (Math.imul(h, 31) + Math.imul(7, strHash(p.marks))) | 0;
  if (p.hdr != null) h = (Math.imul(h, 31) + Math.imul(13, strHash(p.hdr))) | 0;
  return 'o_' + p.id + '_' + hex(h) + '.jpg';
}

/** Ảnh kết quả của trang có đúng với tham số hiện tại không. */
export function isCurrent(p) {
  return p.out != null && p.out === outName(p);
}

// ---------------------------------------------------------------- tìm mép trang

/**
 * Tìm 4 góc trang giấy trên canvas ảnh gốc (kích thước fullW x fullH); toạ độ trả về theo ảnh gốc.
 * {quad, found}. Không tìm được: cả ảnh.
 */
export async function detect(canvas, fullW, fullH) {
  let quad = null;
  let small = null;
  try {
    small = shrink(canvas, DETECT_DIM, true);
    const px = pixels(small);
    const q = await previewCore.call('detect', px, [px.buf]);
    if (q) {
      const kx = fullW / px.w, ky = fullH / px.h;
      quad = q.map((v, i) => {
        const s = v * (i % 2 === 0 ? kx : ky);
        return Math.fround(Math.max(0, Math.min(i % 2 === 0 ? fullW : fullH, s)));
      });
    }
  } catch (e) {
    quad = null;
  } finally {
    if (small && small !== canvas) release(small);
  }
  return { quad: quad || [0, 0, fullW, 0, fullW, fullH, 0, fullH], found: !!quad };
}

// ---------------------------------------------------------------- dựng ảnh kết quả

class Stale extends Error {}

function check(job) {
  if (job && job.stale) throw new Stale();
}

async function loadCanvas(blob, maxLong, readback) {
  const img = await decode(blob);
  try {
    return drawScaled(img, maxLong, readback);
  } finally {
    closeImage(img);
  }
}

async function makeWarp(doc, p, job) {
  const src = await Store.getFile(doc, p.src);
  if (!src) throw new Error('Không đọc được ảnh gốc');
  const sc = await loadCanvas(src, MAX_SRC, true);
  check(job);
  let px;
  try {
    px = pixels(sc);
  } finally {
    release(sc);
  }
  const sw = px.w, sh = px.h;
  const fw = p.srcW > 0 ? p.srcW : sw, fh = p.srcH > 0 ? p.srcH : sh;
  const kx = sw / fw, ky = sh / fh;
  const quad = p.quad ? p.quad.map((v, i) => v * (i % 2 === 0 ? kx : ky)) : null;
  const r = await renderCore.call('warp', { buf: px.buf, sw, sh, quad, focal: p.focal > 0 ? p.focal * kx : -1, maxOut: MAX_OUT }, [px.buf]);
  return fromPixels(r.buf, r.w, r.h);
}

async function saveOut(doc, name, canvas) {
  const blob = await toJpeg(canvas, 0.9);
  await Store.putFile(doc, name, blob);
  // ảnh nhỏ cho danh sách tài liệu / dải trang
  const small = shrink(canvas, THUMB_MAX, false);
  try {
    await Store.putFile(doc, Store.thumbName(name), await toJpeg(small, 0.8));
  } finally {
    if (small !== canvas) release(small);
  }
}

/**
 * Tạo ảnh kết quả cho trang. Thao tác trên bản sao của trang (snap); tên file suy ra từ tham số nên dùng lại được kết
 * quả cũ. job.stale = true thì dừng sớm (ném Stale).
 */
export async function render(doc, snap, job) {
  const wn = warpName(snap), on = outName(snap);
  if (await Store.hasFile(doc, on)) {
    if (!(await Store.hasFile(doc, Store.thumbName(on)))) {
      const c = await loadCanvas(await Store.getFile(doc, on), THUMB_MAX, false);
      try {
        await Store.putFile(doc, Store.thumbName(on), await toJpeg(c, 0.8));
      } finally {
        release(c);
      }
    }
    snap.warp = wn;
    snap.out = on;
    return;
  }
  // Nhanh: đã có ảnh kết quả cùng bộ lọc nhưng khác góc xoay -> chỉ cần xoay (xoá, lọc và đánh dấu đều làm trên ảnh chưa
  // xoay nên hai kết quả chỉ khác nhau phép xoay; tiêu đề trang in sau khi xoay nên không dùng được cách này)
  const wantRot = snap.rot;
  for (let r = 0; r < 360 && snap.hdr == null; r += 90) {
    if (r === wantRot) continue;
    snap.rot = r;
    const altName = outName(snap);
    snap.rot = wantRot;
    const alt = await Store.getFile(doc, altName);
    if (!alt) continue;
    let b = null, rb = null;
    try {
      b = await loadCanvas(alt, MAX_SRC, false);
      rb = rotate(b, wantRot - r);
      await saveOut(doc, on, rb);
    } catch (e) {
      continue;
    } finally {
      if (rb && rb !== b) release(rb);
      release(b);
    }
    snap.warp = wn;
    snap.out = on;
    return;
  }
  check(job);
  let warped = null;
  const wb = await Store.getFile(doc, wn);
  if (wb) {
    try {
      warped = await loadCanvas(wb, MAX_SRC, true);
    } catch (e) {
      warped = null;
    }
  }
  if (!warped) {
    warped = await makeWarp(doc, snap, job);
    await Store.putFile(doc, wn, await toJpeg(warped, 0.92));
  }
  let fin = null;
  const mr = new MarkRender(doc);
  try {
    check(job);
    const erase = Edits.eraseFromJson(snap.erase);
    const marks = Edits.marksFromJson(snap.marks);
    const needFinger = wn !== snap.fingerKey;
    if (snap.filter !== Filter.ORIGINAL || erase.length || needFinger) {
      const w = warped.width, h = warped.height;
      const px = pixels(warped);
      // dò ngón tay một lần cho mỗi ảnh nắn phẳng; bộ lọc đầy đủ (geometric = true): "Làm phẳng" nắn thẳng dòng chữ SAU
      // nét xoá (toạ độ trước khi lọc), TRƯỚC đánh dấu (toạ độ trên ảnh đã nắn thẳng)
      const r = await renderCore.call('process', { buf: px.buf, w, h, erase, filter: snap.filter, geometric: true, finger: needFinger }, [px.buf]);
      check(job);
      if (needFinger) {
        snap.finger = r.finger || 2;
        snap.fingerKey = wn;
      }
      if (snap.filter !== Filter.ORIGINAL || erase.length) {
        ctx2d(warped).putImageData(new ImageData(new Uint8ClampedArray(r.buf), w, h), 0, 0);
      }
    }
    if (marks.length) {
      await mr.prepare(marks);
      mr.draw(ctx2d(warped), warped.width, warped.height, marks, warped);
    }
    fin = rotate(warped, snap.rot);
    if (snap.hdr != null) drawHeader(ctx2d(fin), fin.width, fin.height, snap.hdr);
    check(job);
    await saveOut(doc, on, fin);
  } finally {
    mr.release();
    if (fin && fin !== warped) release(fin);
    release(warped);
  }
  snap.warp = wn;
  snap.out = on;
}

// ---------------------------------------------------------------- hàng đợi (tuần tự)

const queue = [];
let running = null;
/** Lỗi xử lý gần nhất của từng trang (khoá "<tài liệu>/<trang>") — không lưu, mở lại thì thử lại. */
const errors = new Map();

function jobKey(doc, p) {
  return doc.id + '/' + p.id;
}

export function lastError(doc, p) {
  return errors.get(jobKey(doc, p)) || null;
}

/** Trang đang chờ / đang được xử lý. */
export function isPending(doc, p) {
  const k = jobKey(doc, p);
  return (running && running.key === k) || queue.some((j) => j.key === k);
}

export function busy(doc) {
  return (running && running.doc === doc) || queue.some((j) => j.doc === doc);
}

/** Ảnh đã dựng lại vì file hỏng: mỗi ảnh một lần, để lỗi không nằm ở file thì không lặp mãi. */
const remade = new Set();
const reloaded = new Set();
const REREAD_MS = 400;

/**
 * Ảnh kết quả của trang không giải mã được dù đúng tham số (ghi dở, kho hỏng): bỏ file, dựng lại từ ảnh gốc.
 * Trả về true khi bên gọi nên nạp lại ảnh: đã bỏ file hỏng và đang dựng lại, hoặc file vẫn tốt (lỗi chỉ là nhất thời) —
 * mỗi ảnh một lần cho mỗi trường hợp; false khi đã thử rồi mà vẫn hỏng.
 */
export async function remake(doc, p, first) {
  const name = p.out;
  if (!name) return false;
  const k = jobKey(doc, p) + '/' + name;
  if (remade.has(k)) return false;
  if (!(await spoilt(doc, name))) {
    // file vẫn tốt, chỉ lần nạp vừa rồi hỏng: cho màn hình nạp lại một lần
    if (reloaded.has(k) || p.out !== name) return false;
    reloaded.add(k);
    return true;
  }
  if (remade.has(k) || p.out !== name) return false;
  remade.add(k);
  await Store.deleteFiles(doc, [name, Store.thumbName(name)]);
  if (p.out === name) p.out = null;
  ensure(doc, p, first);
  return true;
}

/**
 * File ảnh mất hẳn, hoặc đọc HAI lần cách nhau một nhịp đều không ra ảnh. Một lần hỏng chưa nói lên điều gì: trang đang
 * tải lại thì trình duyệt huỷ mọi lần đọc ảnh đang dở, trông y như file hỏng (WebKit) — tới nhịp sau trang ấy không còn
 * nữa, file lành không bị xoá oan; thiếu bộ nhớ trong chốc lát cũng vậy.
 */
async function spoilt(doc, name) {
  for (let again = false; ; again = true) {
    const b = await Store.getFile(doc, name);
    if (!b) return true;
    if (await readable(b)) return false;
    if (again) return true;
    await new Promise((r) => setTimeout(r, REREAD_MS));
  }
}

async function readable(blob) {
  try {
    release(await loadCanvas(blob, 64, false));
    return true;
  } catch (e) {
    return false;
  }
}

/** Yêu cầu dựng ảnh kết quả cho trang nếu chưa đúng với tham số hiện tại. first: đưa lên đầu hàng đợi. */
export function ensure(doc, p, first) {
  if (doc.deleted || !p || doc.pages.indexOf(p) < 0) return;
  Store.syncHeader(doc);
  const k = jobKey(doc, p);
  if (isCurrent(p)) {
    errors.delete(k);
    return;
  }
  errors.delete(k);
  if (running && running.key === k) {
    // đang dựng theo tham số cũ: bỏ dở, dựng lại
    if (running.want != null && running.want !== outName(p)) {
      running.stale = true;
      running.again = true;
      renderCore.cancelAll();
    }
    return;
  }
  const i = queue.findIndex((j) => j.key === k);
  if (i >= 0) {
    if (first && i > 0) queue.unshift(queue.splice(i, 1)[0]);
  } else {
    const job = { key: k, doc, pid: p.id, stale: false, again: false, want: null };
    doc.jobs++;
    if (first) queue.unshift(job);
    else queue.push(job);
  }
  pump();
}

export function ensureAll(doc, firstIndex) {
  const order = doc.pages.slice();
  if (Number.isInteger(firstIndex) && firstIndex > 0 && firstIndex < order.length) order.unshift(order.splice(firstIndex, 1)[0]);
  for (const p of order) ensure(doc, p, false);
}

async function pump() {
  if (running) return;
  const job = queue.shift();
  if (!job) return;
  running = job;
  const doc = job.doc;
  let p = doc.page(job.pid);
  try {
    if (!p || doc.deleted) return;
    Store.syncHeader(doc);
    if (isCurrent(p) && (await Store.hasFile(doc, p.out))) return;
    const snap = Store.copyPage(p);
    job.want = outName(snap);
    await render(doc, snap, job);
    p = doc.page(job.pid);
    if (!p || doc.deleted) return;
    Store.syncHeader(doc);
    if (outName(p) !== snap.out) {
      // tham số đổi trong lúc dựng: giữ kết quả dò ngón tay, dựng lại
      if (snap.fingerKey && snap.fingerKey !== p.fingerKey && snap.fingerKey === warpName(p)) {
        p.finger = snap.finger;
        p.fingerKey = snap.fingerKey;
        p.fingerOff = false;
      }
      job.again = true;
      return;
    }
    Store.takeResult(p, snap);
    errors.delete(job.key);
    await Store.save(doc);
    doc.emit({ type: 'page', page: p });
  } catch (e) {
    if (e instanceof Stale || e instanceof Cancelled) {
      job.again = true;
    } else if (doc.deleted || !doc.page(job.pid)) {
      // trang / tài liệu bị xoá giữa lúc đang dựng (ảnh gốc không còn): không phải lỗi, không có gì để báo
    } else {
      // hết chỗ lưu là tình trạng của máy (đã báo cho người dùng), không phải lỗi chương trình
      if (Store.isQuota(e)) console.warn('Lỗi xử lý trang', e);
      else console.error('Lỗi xử lý trang', e);
      errors.set(job.key, e);
      if (p && !doc.deleted) doc.emit({ type: 'page', page: p, error: e });
    }
  } finally {
    running = null;
    doc.jobs--;
    if (job.again && !doc.deleted) {
      const again = doc.page(job.pid);
      if (again && !isCurrent(again)) {
        doc.jobs++;
        queue.unshift({ key: job.key, doc, pid: job.pid, stale: false, again: false, want: null });
      }
    }
    if (!busy(doc)) {
      if (!doc.deleted) {
        Store.gc(doc).catch(() => {});
        doc.emit({ type: 'idle' });
      }
      // không còn màn hình nào dùng tài liệu: nhả đối tượng dùng chung
      Store.release(doc);
    }
    pump();
  }
}

/** Chờ mọi trang của tài liệu được xử lý xong. Trả về danh sách trang lỗi. */
export function whenIdle(doc) {
  return new Promise((resolve) => {
    ensureAll(doc);
    const done = () => resolve(doc.pages.filter((p) => !isCurrent(p)));
    if (!busy(doc)) {
      done();
      return;
    }
    const off = doc.listen((ev) => {
      if (ev.type === 'idle' || ev.type === 'deleted') {
        if (ev.type === 'idle' && busy(doc)) return;
        off();
        done();
      }
    });
  });
}

// ---------------------------------------------------------------- ảnh xem trước

/**
 * Ảnh nắn phẳng nhanh (chưa lọc, chưa xoay) cạnh dài ~maxDim cho xem trước / ảnh mẫu bộ lọc: dùng ảnh nắn phẳng đã có
 * của đúng vùng cắt hiện tại, không thì nắn ảnh gốc đã thu nhỏ. Canvas hoặc null.
 */
export async function quickWarp(doc, p, maxDim, readback) {
  const wb = await Store.getFile(doc, warpName(p));
  if (wb) {
    try {
      return await loadCanvas(wb, maxDim, readback);
    } catch (e) { /* nắn lại từ ảnh gốc */ }
  }
  const src = await Store.getFile(doc, p.src);
  if (!src) return null;
  const sc = await loadCanvas(src, Math.max(DETECT_DIM, Math.round(maxDim * 1.4)), true);
  let px;
  try {
    px = pixels(sc);
  } finally {
    release(sc);
  }
  const fw = p.srcW > 0 ? p.srcW : px.w, fh = p.srcH > 0 ? p.srcH : px.h;
  const kx = px.w / fw, ky = px.h / fh;
  const quad = p.quad ? p.quad.map((v, i) => v * (i % 2 === 0 ? kx : ky)) : null;
  const r = await previewCore.call('warp', { buf: px.buf, sw: px.w, sh: px.h, quad, focal: p.focal > 0 ? p.focal * kx : -1, maxOut: maxDim }, [px.buf]);
  return fromPixels(r.buf, r.w, r.h);
}

/** Ảnh đã nắn phẳng (chưa lọc, chưa xoay) của trang, cạnh dài không quá maxDim: canvas hoặc null. */
export async function loadWarp(doc, p, maxDim, readback) {
  if (!p || !p.warp) return null;
  const name = p.warp;
  for (let again = false; ; again = true) {
    const b = await Store.getFile(doc, name);
    if (b) {
      try {
        return await loadCanvas(b, maxDim, readback);
      } catch (e) {
        // hỏng: nắn lại bên dưới
      }
    }
    if (again || name !== warpName(p)) return null;
    // ảnh nắn phẳng mất / hỏng trong kho: nắn lại từ ảnh gốc
    try {
      const c = await makeWarp(doc, p, null);
      try {
        await Store.putFile(doc, name, await toJpeg(c, 0.92));
      } finally {
        release(c);
      }
    } catch (e) {
      return null;
    }
  }
}

/**
 * Áp chuỗi xử lý điểm ảnh (xoá thông minh + bộ lọc) lên bản sao của ảnh xem trước; trả về canvas mới.
 * geometric = false: bộ lọc dời điểm ảnh ("Làm phẳng") chỉ làm sạch, không nắn — cho xem trước của Xóa thông minh.
 */
export async function process(canvas, erase, filter, geometric, worker) {
  const px = pixels(canvas);
  const w = px.w, h = px.h;
  if (filter === Filter.ORIGINAL && !(erase && erase.length)) return fromPixels(px.buf, w, h);
  const r = await (worker || previewCore).call('process', { buf: px.buf, w, h, erase: erase || [], filter, geometric: geometric !== false, finger: false }, [px.buf]);
  return fromPixels(r.buf, w, h);
}

/**
 * Nền cho màn hình Đánh dấu: ảnh nắn phẳng qua xoá thông minh + bộ lọc đầy đủ (đánh dấu vẽ SAU bộ lọc, như render), cạnh
 * dài ~PREVIEW_MAX. Bộ lọc dời điểm ảnh ("Làm phẳng"): trường nắn phụ thuộc độ phân giải nên lọc trên ảnh nắn phẳng ĐẦY
 * ĐỦ — giống hệt ảnh kết quả — rồi mới thu nhỏ, để nét đánh dấu đặt trên ảnh xem trước nằm đúng chỗ trên ảnh kết quả.
 * Thiếu bộ nhớ thì lọc trên ảnh xem trước.
 */
export async function markupBase(doc, p) {
  const erase = Edits.eraseFromJson(p.erase);
  if (Filter.movesPixels(p.filter)) {
    let full = null, done = null;
    try {
      full = await loadWarp(doc, p, MAX_OUT, true);
      if (full) {
        done = await process(full, erase, p.filter, true);
        const small = shrink(done, PREVIEW_MAX, false);
        if (small !== done) release(done);
        return small;
      }
    } catch (e) {
      if (e instanceof Cancelled) throw e;
      // thử lại ở kích thước xem trước
    } finally {
      release(full);
    }
  }
  const warp = await loadWarp(doc, p, PREVIEW_MAX, true);
  if (!warp) return null;
  try {
    return await process(warp, erase, p.filter, true);
  } finally {
    release(warp);
  }
}
