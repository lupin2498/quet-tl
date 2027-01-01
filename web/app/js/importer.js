// Đưa ảnh của người dùng vào tài liệu: chuẩn hoá ảnh gốc, tìm mép trang, thêm trang.
import * as Store from './store.js';
import * as Processor from './processor.js';
import { normalizeSource, release } from './imaging.js';
import { progress, toast, msg, nextFrame } from './ui.js';

/**
 * Thêm các ảnh vào tài liệu (mỗi ảnh một trang, vùng trang do máy tự tìm). Hiện hộp thoại chờ.
 * Trả về {pages: [trang đã thêm], found: [máy có nhận ra mép giấy không], failed: số ảnh không đọc được}.
 */
export async function addImages(doc, files, at) {
  const out = { pages: [], found: [], failed: 0, error: null };
  if (!files.length) return out;
  const wait = progress(files.length > 1 ? 'Đang nhập ảnh… (1/' + files.length + ')' : 'Đang xử lý ảnh…');
  try {
    for (let i = 0; i < files.length; i++) {
      if (files.length > 1) wait.set('Đang nhập ảnh… (' + (i + 1) + '/' + files.length + ')');
      await nextFrame();
      let src = null;
      try {
        src = await normalizeSource(files[i]);
      } catch (e) {
        out.failed++;
        continue;
      }
      try {
        const d = await Processor.detect(src.canvas, src.w, src.h);
        const pos = Number.isInteger(at) ? at + out.pages.length : undefined;
        const p = await Store.addPage(doc, src.blob, [src.w, src.h], d.quad, true, -1, pos);
        out.pages.push(p);
        out.found.push(d.found);
        // lưu sau TỪNG ảnh: ứng dụng bị đóng / trình duyệt thu hồi trang giữa lượt nhập nhiều ảnh thì ảnh đã xong vẫn còn
        await Store.save(doc);
      } catch (e) {
        // hết dung lượng lưu trữ: dừng, giữ các trang đã thêm
        out.error = e;
        break;
      } finally {
        release(src.canvas);
      }
    }
  } finally {
    wait.close();
  }
  if (out.error) toast('Lỗi lưu ảnh: ' + msg(out.error));
  else if (out.failed) toast(out.failed + ' ảnh không đọc được');
  return out;
}

/** Thay ảnh gốc của trang bằng ảnh mới (chụp lại). Trả về {ok, found}. */
export async function replaceImage(doc, page, file) {
  const wait = progress('Đang xử lý ảnh…');
  let src = null;
  try {
    await nextFrame();
    try {
      src = await normalizeSource(file);
    } catch (e) {
      toast('Không đọc được ảnh');
      return { ok: false, found: false };
    }
    const d = await Processor.detect(src.canvas, src.w, src.h);
    await Store.replaceSource(doc, page, src.blob, [src.w, src.h], d.quad, true, -1);
    await Store.save(doc);
    return { ok: true, found: d.found };
  } catch (e) {
    toast('Lỗi lưu ảnh: ' + msg(e));
    return { ok: false, found: false };
  } finally {
    if (src) release(src.canvas);
    wait.close();
  }
}
