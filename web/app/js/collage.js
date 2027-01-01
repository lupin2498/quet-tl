// "Cắt dán": ghép nhiều trang lên một tờ A4 (2, 4, 6 hoặc 8 trang mỗi tờ) và lưu thành tài liệu mới — port của
// Collage.java. Mỗi tờ ghép là một trang bình thường (ảnh gốc = ảnh ghép, không cắt, không lọc).
// Bố cục 2 trang: trang dọc nằm cạnh nhau trên tờ A4 ngang, trang ngang xếp chồng trên tờ A4 dọc.
import { menu, toast } from './ui.js';
import { Filter } from './core.js';
import * as Store from './store.js';
import * as Exporter from './exporter.js';
import { decode, sizeOf, closeImage, makeCanvas, ctx2d, toJpeg, release } from './imaging.js';

export const LAYOUT_NAMES = ['2 trang mỗi tờ', '4 trang mỗi tờ', '6 trang mỗi tờ (thẻ, giấy tờ nhỏ)', '8 trang mỗi tờ (thẻ, giấy tờ nhỏ)'];
const LAYOUTS = [[1, 2], [2, 2], [2, 3], [2, 4]];
/** A4 ở 300 dpi. */
const SHEET_W = 2480, SHEET_H = 3508;
const MAX_TITLE = 120;

export function perSheet(layout) {
  return LAYOUTS[layout][0] * LAYOUTS[layout][1];
}

/** Tờ A4 xoay ngang? Chỉ với bố cục 2 trang khi phần lớn trang là trang dọc. */
export function landscapeSheet(layout, portraitPages, totalPages) {
  return layout === 0 && portraitPages * 2 >= totalPages;
}

/** Vị trí ô thứ k trên tờ W x H chia cols x rows: [trái, trên, phải, dưới]. */
export function cell(cols, rows, k, W, H) {
  const margin = Math.min(W, H) * 0.04, gap = Math.min(W, H) * 0.025;
  const cw = (W - 2 * margin - (cols - 1) * gap) / cols, ch = (H - 2 * margin - (rows - 1) * gap) / rows;
  const c = k % cols, r = Math.floor(k / cols);
  const l = margin + c * (cw + gap), t = margin + r * (ch + gap);
  return [l, t, l + cw, t + ch];
}

/** Ghép các ảnh trang (Blob JPEG kết quả) thành tài liệu mới đã lưu (chưa có ảnh kết quả; màn hình tài liệu tự xử lý). */
export async function make(blobs, title, layout) {
  if (!blobs || !blobs.length) throw new Error('Tài liệu chưa có trang nào');
  const per = perSheet(layout);
  let d = null;
  let sheet = null;
  try {
    let portrait = 0;
    // Mỗi trang giải mã chiếm tới ~35 MB: chỉ giữ MỘT ảnh một lúc (giữ cả tài liệu vài chục trang thì
    // Safari trên iPhone tải lại trang giữa chừng). Lượt này chỉ lấy cỡ để chọn tờ dọc / ngang.
    for (const b of blobs) {
      const img = await decode(b);
      const [w, h] = sizeOf(img);
      closeImage(img);
      if (h >= w) portrait++;
    }
    const landscape = landscapeSheet(layout, portrait, blobs.length);
    const cols = landscape ? 2 : LAYOUTS[layout][0], rows = landscape ? 1 : LAYOUTS[layout][1];
    const SW = landscape ? SHEET_H : SHEET_W, SH = landscape ? SHEET_W : SHEET_H;
    d = await Store.create(true);
    sheet = makeCanvas(SW, SH);
    const ctx = ctx2d(sheet);
    const sheets = Math.ceil(blobs.length / per);
    for (let s = 0; s < sheets; s++) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, SW, SH);
      for (let k = 0; k < per; k++) {
        const idx = s * per + k;
        if (idx >= blobs.length) break;
        const r = cell(cols, rows, k, SW, SH);
        const cw = r[2] - r[0], ch = r[3] - r[1];
        const img = await decode(blobs[idx]);
        try {
          const [bw, bh] = sizeOf(img);
          const k2 = Math.min(cw / bw, ch / bh);
          const w = bw * k2, hh = bh * k2;
          ctx.drawImage(img, r[0] + (cw - w) / 2, r[1] + (ch - hh) / 2, w, hh);
        } finally {
          closeImage(img);
        }
      }
      const blob = await toJpeg(sheet, 0.92);
      const p = await Store.addPage(d, blob, [SW, SH], [0, 0, SW, 0, SW, SH, 0, SH], false, -1);
      p.filter = Filter.ORIGINAL;
    }
    d.title = title;
    d.draft = false;
    d.modified = Date.now();
    await Store.save(d);
    return d;
  } catch (e) {
    if (d) await Store.deleteDoc(d).catch(() => {});
    throw e;
  } finally {
    release(sheet);
  }
}

/** Hỏi bố cục rồi ghép các trang của tài liệu thành tài liệu mới; opts.onCreated(tài liệu mới). */
export async function collageMenu(doc, opts = {}) {
  if (!Exporter.checkReady(doc)) return;
  const which = await menu('Cắt dán: ghép ' + doc.pages.length + ' trang lên tờ A4', LAYOUT_NAMES);
  if (which < 0) return;
  let base = doc.title || '';
  const max = MAX_TITLE - 7;
  if (base.length > max) {
    let cut = max;
    const c = base.charCodeAt(cut - 1);
    if (c >= 0xd800 && c <= 0xdbff) cut--;
    base = base.substring(0, cut);
  }
  const title = base + ' - ghép';
  const made = await Exporter.runWithProgress('Đang ghép trang…', async () => make(await Exporter.pageBlobs(doc), title, which), { errorPrefix: 'Không ghép được' });
  if (!made) return;
  toast('Đã tạo tài liệu ghép');
  if (opts.onCreated) opts.onCreated(made);
}
