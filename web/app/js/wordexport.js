// Chuyển tài liệu sang Word (.docx) giữ nguyên bố cục — tương ứng WordExport.java. Từng trang: ảnh kết quả cạnh dài tối
// đa 2400 (ảnh phân tích) -> nhận dạng chữ trên máy (ocr.js) -> lõi DocLayout dàn trang (chữ, bảng Word thật, con dấu /
// chữ ký dạng hình; chữ được sửa chính tả bằng VietSpell) -> còn cụm mực chữ chưa đọc thì nhận dạng lại trên ảnh chỉ còn
// các cụm đó và phân tích lại -> DocxWriter ghi file. Trang không đọc được chữ (hoặc máy không chạy được bộ nhận dạng) vào
// Word dưới dạng ảnh. Riêng bản web: trang nghiêng từ 3 độ được quay thẳng lại trước khi nhận dạng (deskew.js) — Tesseract
// không đọc được trang nghiêng từ ~8 độ.
import * as Ocr from './ocr.js';
import {
  exportCore, Cancelled, runWithProgress, sizeMode, share, save, checkReady, pageBlobs,
} from './exporter.js';
import {
  decode, closeImage, sizeOf, fitSize, makeCanvas, ctx2d, release, toJpeg, fromPixels,
} from './imaging.js';
import { fileName, toast } from './ui.js';
import { pageTilt, rotate } from './deskew.js';

export const MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
/** Cạnh dài của ảnh phân tích (dàn trang). */
const MAX_LONG = 2400;
/** Trang nhỏ hơn mức này được phóng lên (tối đa 3 lần, tới MAX_LONG) riêng cho bước nhận dạng. */
const OCR_MIN_LONG = 1600;
/** Trang lớn hơn ảnh phân tích: nhận dạng trên ảnh trang đầy đủ (tới mức này), khung các từ quy về ảnh phân tích. */
const OCR_FULL_LONG = 3600;
const JPEG_QUALITY = 0.9;

/** Lỗi do người dùng bấm Huỷ (lõi dàn trang bị dừng / bộ nhận dạng bị đóng giữa chừng): không phải lỗi của trang. */
function halted(e) {
  return e instanceof Cancelled || e instanceof Ocr.Closed || e instanceof PagesLost;
}

/** Các trang đã dàn nằm trong bộ nhớ của worker xuất file: worker gặp lỗi và được dựng lại giữa chừng là mất hết các trang
 * trước đó. Không được ghi tiếp một file thiếu trang rồi báo "Đã lưu". */
class PagesLost extends Error {
  constructor() {
    super('lõi xử lý ảnh bị dừng giữa chừng — hãy thử lại');
  }
}

/** Dữ liệu sửa chính tả đã nạp vào worker nào (worker bị dựng lại khi huỷ thì phải nạp lại). */
let spellWorker = null;
let spellData = null;

async function loadSpeller() {
  await exportCore.start();
  if (spellWorker === exportCore.worker) return;
  try {
    if (!spellData) {
      const resp = await fetch(new URL('../vispell.txt', import.meta.url));
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      spellData = await resp.arrayBuffer();
    }
    const copy = spellData.slice(0);
    const w = exportCore.worker;
    await exportCore.call('spellLoad', { data: copy }, [copy]);
    spellWorker = w;
  } catch (e) {
    if (halted(e)) throw e;
    // bản dựng không kèm dữ liệu / đọc lỗi: chữ vào Word đúng như bộ nhận dạng trả về
    console.warn('không nạp được dữ liệu sửa chính tả', e);
  }
}

/** Vẽ ảnh trang lên canvas w x h (nền trắng) và trả về điểm ảnh RGBA; tilt khác 0: trang được quay thẳng lại góc đó. */
function raster(img, w, h, tilt = 0) {
  const c = makeCanvas(w, h);
  try {
    const ctx = ctx2d(c, true);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    const buf = ctx.getImageData(0, 0, w, h).data.buffer;
    return tilt ? rotate(buf, w, h, -tilt).buffer : buf;
  } finally {
    release(c);
  }
}

/** Ảnh RGBA -> JPEG (ArrayBuffer). */
async function jpegOf(buf, w, h) {
  const c = fromPixels(buf, w, h);
  try {
    return await (await toJpeg(c, JPEG_QUALITY)).arrayBuffer();
  } finally {
    release(c);
  }
}

/**
 * Nhận dạng chữ của trang: trang lớn hơn hẳn ảnh phân tích thì nhận dạng trên ảnh trang đầy đủ; trang nhỏ được phóng lên
 * trước. Khung các từ luôn theo điểm ảnh của ảnh phân tích (w x h). px: điểm ảnh của ảnh phân tích (không bị chuyển đi);
 * tilt: góc đã quay ảnh phân tích cho thẳng (ảnh trang đầy đủ được quay cùng góc).
 */
async function recognizePage(eng, img, px, w, h, tilt) {
  const [fw, fh] = sizeOf(img);
  const l = Math.max(w, h), fl = Math.max(fw, fh);
  if (fl >= l + (l >> 3)) {
    try {
      const [bw, bh] = fitSize(fw, fh, OCR_FULL_LONG);
      if (Math.max(bw, bh) >= l + (l >> 3)) return await eng.recognize(raster(img, bw, bh, tilt), bw, bh, w / bw, h / bh);
    } catch (e) {
      if (halted(e)) throw e;
      // thiếu bộ nhớ với ảnh đầy đủ: dùng ảnh phân tích
      console.warn('nhận dạng trên ảnh trang đầy đủ lỗi, dùng ảnh ' + w + 'x' + h, e);
    }
  }
  return recognizePixels(eng, px, w, h);
}

/**
 * Nhận dạng ảnh RGBA w x h; ảnh độ phân giải thấp được phóng lên trước, khung các từ quy về ảnh đưa vào. sparse: ảnh
 * của lượt nhận dạng lại (chỉ còn các cụm chữ rời).
 */
async function recognizePixels(eng, px, w, h, sparse = false) {
  const l = Math.max(w, h);
  if (l >= OCR_MIN_LONG) return eng.recognize(px, w, h, 1, 1, sparse);
  const k = Math.min(3, MAX_LONG / l);
  const bw = Math.max(1, Math.round(w * k)), bh = Math.max(1, Math.round(h * k));
  if (bw === w && bh === h) return eng.recognize(px, w, h, 1, 1, sparse);
  let big = null;
  const src = fromPixels(px, w, h);
  try {
    big = raster(src, bw, bh);
  } catch (e) {
    big = null;
  } finally {
    release(src);
  }
  if (!big) return eng.recognize(px, w, h, 1, 1, sparse);
  return eng.recognize(big, bw, bh, w / bw, h / bh, sparse);
}

/**
 * Một trang: nhận dạng chữ -> dàn trang; lỗi ở bước nào thì trang đó vào Word dưới dạng ảnh. Trang được thêm vào tài liệu
 * Word đang ghi trong worker (wordKeep / wordPicturePage).
 */
async function convertPage(blob, mode, eng, st, index, check) {
  const img = await decode(blob);
  try {
    const [fw, fh] = sizeOf(img);
    const [w, h] = fitSize(fw, fh, MAX_LONG);
    // ảnh trang như đã lưu: trang không thành chữ vào Word bằng ảnh này
    const flat = raster(img, w, h);
    // ảnh phân tích: trang nghiêng nhiều được quay thẳng lại trước khi nhận dạng và dàn trang
    let px = flat, tilt = 0;
    let words = null;
    if (eng && w >= 32 && h >= 32) {
      try {
        tilt = pageTilt(flat, w, h);
        if (tilt) px = rotate(flat, w, h, -tilt).buffer;
      } catch (e) {
        // thiếu bộ nhớ: nhận dạng trên ảnh chưa quay
        console.warn('trang ' + (index + 1) + ': không nắn nghiêng được', e);
        tilt = 0;
        px = flat;
      }
      try {
        words = await recognizePage(eng, img, px, w, h, tilt);
      } catch (e) {
        if (halted(e)) throw e;
        console.warn('trang ' + (index + 1) + ': nhận dạng chữ lỗi', e);
      }
    }
    check();
    let kept = false;
    if (words && words.texts.length) {
      let open = false;
      try {
        const copy = px.slice(0);
        let info = await exportCore.call('wordAnalyze', { buf: copy, w, h, words, sizeMode: mode }, [copy]);
        open = true;
        check();
        // lượt 2: nhận dạng lại phần mực chữ chưa đọc được (chữ viết tay trong ô bảng...) trên ảnh chỉ còn phần mực đó,
        // đường kẻ đã xoá; các từ đọc được điền vào đúng ô / dòng khi phân tích lại
        if (info.reread > 0) {
          let words2 = null;
          try {
            const rr = await exportCore.call('wordReread', { w, h });
            if (rr) words2 = await recognizePixels(eng, rr.buf, w, h, true);
          } catch (e) {
            if (halted(e)) throw e;
            // bộ nhận dạng lỗi ở lượt 2: giữ kết quả lượt đầu
            console.warn('trang ' + (index + 1) + ': nhận dạng lại lỗi', e);
          }
          check();
          if (words2 && words2.texts.length) {
            const again = await exportCore.call('wordAnalyzeAgain', { words: words2 });
            if (again) {
              info = again;
              st.reread += words2.texts.length;
            }
          }
        }
        for (let i = 0; i < info.pics; i++) {
          const pic = await exportCore.call('wordPic', { i });
          const data = await jpegOf(pic.buf, pic.w, pic.h);
          await exportCore.call('wordSetPic', { i, data }, [data]);
        }
        check();
        if (info.lines > 0) {
          await exportCore.call('wordKeep');
          open = false;
          kept = true;
          st.textPages++;
          st.tables += info.tables;
          st.pictures += info.pics;
          if (tilt) st.deskewed++;
        }
      } catch (e) {
        if (halted(e)) throw e;
        // thiếu bộ nhớ / dữ liệu bất thường: trang này vào Word dưới dạng ảnh
        console.warn('trang ' + (index + 1) + ': dàn trang lỗi', e);
      } finally {
        if (open && !kept) {
          try {
            await exportCore.call('wordDrop');
          } catch (e) {
            if (halted(e)) throw e;
          }
        }
      }
    }
    if (!kept) {
      const jpeg = await jpegOf(flat, w, h);
      await exportCore.call('wordPicturePage', { w, h, sizeMode: mode, jpeg }, [jpeg]);
    }
    st.pages++;
    if (words) st.words += words.texts.length;
  } finally {
    closeImage(img);
  }
}

/** Ghi chú kèm thông báo kết quả khi có trang không chuyển được thành chữ. */
export function note(st) {
  if (!st) return '';
  if (!st.engine) return ' — máy này không chạy được bộ nhận dạng chữ nên các trang được đưa vào dưới dạng ảnh';
  if (st.textPages === 0) return ' — không nhận dạng được chữ nên các trang được đưa vào dưới dạng ảnh';
  if (st.textPages < st.pages) return ' — ' + (st.pages - st.textPages) + ' trang không nhận dạng được chữ, giữ dạng ảnh';
  return '';
}

function isoNow() {
  return new Date().toISOString().replace(/\.\d+Z$/, 'Z');
}

/**
 * Chuyển các trang (ảnh JPEG) thành file Word. set(text): cập nhật hộp thoại chờ; signal: {cancelled, onCancel}.
 * Trả về {file, stats}.
 */
export async function build(blobs, title, mode, set, signal) {
  const st = { pages: 0, textPages: 0, words: 0, reread: 0, tables: 0, pictures: 0, deskewed: 0, engine: false, ms: 0 };
  const t0 = performance.now();
  let eng = null;
  let holder = null; // worker đang giữ các trang đã dàn
  const check = () => {
    if (signal && signal.cancelled) throw new Cancelled();
    if (holder && exportCore.worker !== holder) throw new PagesLost();
  };
  // Huỷ: dừng ngay cả bộ nhận dạng lẫn lõi dàn trang (một trang mất vài giây tới vài chục giây), kể cả khi bộ nhận dạng
  // còn đang mở (nạp lõi + mô hình mất vài giây trên máy yếu)
  let stopWait = () => {};
  const stopped = new Promise((resolve, reject) => {
    stopWait = () => reject(new Cancelled());
  });
  stopped.catch(() => {});
  if (signal) {
    signal.onCancel = () => {
      exportCore.cancelAll();
      if (eng) eng.close();
      stopWait();
    };
  }
  const label = (i) => 'Đang chuyển sang Word… (trang ' + (i + 1) + '/' + blobs.length + ')';
  try {
    set('Đang chuyển sang Word…');
    await loadSpeller();
    check();
    const opening = Ocr.create();
    try {
      eng = await Promise.race([opening, stopped]);
      st.engine = true;
    } catch (e) {
      if (halted(e)) {
        // bộ nhận dạng mở xong sau khi đã huỷ: đóng lại ngay
        opening.then((x) => x.close(), () => {});
        throw e;
      }
      console.warn('không mở được bộ nhận dạng chữ', e);
      eng = null;
    }
    check();
    await exportCore.call('wordBegin');
    holder = exportCore.worker;
    for (let i = 0; i < blobs.length; i++) {
      check();
      set(label(i));
      await convertPage(blobs[i], mode, eng, st, i, check);
    }
    check();
    set('Đang ghi file Word…');
    const out = await exportCore.call('wordEnd', { title, isoTime: isoNow() });
    check();
    st.ms = Math.round(performance.now() - t0);
    return { file: new File([out], fileName(title, 'docx'), { type: MIME }), stats: st };
  } finally {
    if (signal) signal.onCancel = null;
    if (eng) eng.close();
  }
}

/** Lần chuyển gần nhất (kiểm thử tự động đọc số liệu). */
export let lastStats = null;

/** Chuyển tài liệu sang Word rồi chia sẻ (toShare) hoặc lưu vào máy. */
export async function exportWord(doc, toShare) {
  if (!checkReady(doc)) return;
  const mode = await sizeMode();
  const title = doc.title;
  let sig = null;
  const r = await runWithProgress('Đang chuyển sang Word…', async ({ set, signal }) => {
    sig = signal;
    const blobs = await pageBlobs(doc);
    return build(blobs, title, mode, set, signal);
  }, { cancellable: true, errorPrefix: toShare ? 'Lỗi tạo file Word' : 'Lỗi lưu file Word' });
  if (!r) {
    // bấm Huỷ (kể cả đúng lúc file vừa ghi xong): không mở bảng chia sẻ, không lưu file
    if (sig && sig.cancelled) toast('Đã huỷ chuyển sang Word');
    return;
  }
  lastStats = r.stats;
  window.__qtlWordStats = r.stats;
  if (toShare) {
    const n = note(r.stats);
    if (n) toast('Đã tạo file Word' + n);
    await share([r.file], title, 'docx');
  } else {
    await save([r.file], 'docx', 'Đã lưu file Word' + note(r.stats));
  }
}
