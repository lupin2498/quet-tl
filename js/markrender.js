// Vẽ lớp "Đánh dấu" (chữ ký, văn bản, nét vẽ, khảm, hình mờ) và tiêu đề trang lên canvas — port của MarkRender.java.
// Dùng chung cho ảnh kết quả (độ phân giải đầy đủ) và màn hình chỉnh sửa (ảnh xem trước), nên mọi kích thước đều tính
// theo bề ngang ảnh W.
import { Mark, cssColor } from './edits.js';
import * as Store from './store.js';
import { decode, makeCanvas, ctx2d, release, closeImage } from './imaging.js';

const FONT = 'Roboto, "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';

function setFont(ctx, px) {
  ctx.font = px + 'px ' + FONT;
}

/** Số đo phông {ascent, descent} (dương) ở cỡ chữ đang đặt; trình duyệt cũ không có thì dùng số đo của Roboto. */
function fontMetrics(ctx, px) {
  const m = ctx.measureText('Hg');
  if (Number.isFinite(m.fontBoundingBoxAscent) && Number.isFinite(m.fontBoundingBoxDescent) && m.fontBoundingBoxAscent > 0) {
    return { ascent: m.fontBoundingBoxAscent, descent: m.fontBoundingBoxDescent };
  }
  return { ascent: px * 0.927734, descent: px * 0.244141 };
}

export function lines(s) {
  return s == null ? [''] : String(s).split('\n');
}

export class MarkRender {
  /** doc: tài liệu chứa file chữ ký. */
  constructor(doc) {
    this.doc = doc;
    this.signs = new Map();
    this.mosaicSrc = null;
    this.mosaic = null;
    this.measure = ctx2d(makeCanvas(4, 4));
  }

  release() {
    for (const img of this.signs.values()) closeImage(img);
    this.signs.clear();
    this.dropMosaic();
  }

  dropMosaic() {
    if (this.mosaic) release(this.mosaic);
    this.mosaic = null;
    this.mosaicSrc = null;
  }

  /** Nạp trước ảnh các chữ ký có trong danh sách đánh dấu (vẽ là đồng bộ). */
  async prepare(marks) {
    for (const m of marks || []) {
      if (m && m.type === Mark.SIGN) await this.loadSign(m.file);
    }
  }

  async loadSign(file) {
    if (!file || this.signs.has(file)) return this.signs.get(file) || null;
    let img = null;
    try {
      // tên file chỉ gồm ký tự an toàn (do ứng dụng đặt); vẫn chặn đường dẫn lạ
      if (file.indexOf('/') < 0 && file.indexOf('..') < 0 && this.doc) {
        const blob = await Store.getFile(this.doc, file);
        if (blob) img = await decode(blob);
      }
    } catch (e) {
      img = null;
    }
    this.signs.set(file, img);
    return img;
  }

  sign(file) {
    return this.signs.get(file) || null;
  }

  /** Vẽ toàn bộ đánh dấu lên ctx có hệ toạ độ ảnh W x H. base: canvas ảnh nền (đã lọc) để làm khảm. */
  draw(ctx, W, H, marks, base) {
    if (!marks) return;
    // khảm lấy màu từ ảnh nền lúc CHƯA vẽ đánh dấu nào (ctx có thể đang vẽ thẳng lên chính ảnh nền), để ảnh kết quả
    // giống hệt màn hình chỉnh sửa
    if (base && marks.some((m) => m && m.type === Mark.MOSAIC)) this.prepareMosaic(base, W, H);
    for (const m of marks) this.drawOne(ctx, W, H, m, base);
  }

  drawOne(ctx, W, H, m, base) {
    if (!m) return;
    switch (m.type) {
      case Mark.BRUSH:
        ctx.save();
        ctx.strokeStyle = cssColor(m.color);
        ctx.lineWidth = Math.max(1, m.width * W);
        this.stroke(ctx, W, H, m.pts);
        ctx.restore();
        break;
      case Mark.MOSAIC:
        if (!base) break;
        this.prepareMosaic(base, W, H);
        if (!this.mosaic) break;
        ctx.save();
        ctx.strokeStyle = ctx.createPattern(this.mosaic, 'no-repeat');
        ctx.lineWidth = Math.max(2, m.width * W);
        this.stroke(ctx, W, H, m.pts);
        ctx.restore();
        break;
      case Mark.TEXT:
        this.drawText(ctx, W, H, m);
        break;
      case Mark.SIGN:
        this.drawSign(ctx, W, H, m);
        break;
      case Mark.WM:
        this.drawWatermark(ctx, W, H, m);
        break;
      default:
        break;
    }
  }

  stroke(ctx, W, H, pts) {
    if (!pts || pts.length < 2) return;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    const x0 = pts[0] * W, y0 = pts[1] * H;
    ctx.moveTo(x0, y0);
    if (pts.length < 4) ctx.lineTo(x0 + 0.01, y0 + 0.01);
    else for (let i = 2; i + 1 < pts.length; i += 2) ctx.lineTo(pts[i] * W, pts[i + 1] * H);
    ctx.stroke();
  }

  /** Ảnh khảm: thu nhỏ ảnh nền (lấy trung bình) rồi phóng lại không nội suy -> các ô vuông. */
  prepareMosaic(base, W, H) {
    if (this.mosaicSrc === base && this.mosaic && this.mosaic.width === W && this.mosaic.height === H) return;
    this.dropMosaic();
    this.mosaicSrc = base;
    const cells = 72;
    const blk = Math.max(W, H) / cells;
    const sw = Math.max(1, Math.round(W / blk)), sh = Math.max(1, Math.round(H / blk));
    let small = null;
    try {
      small = makeCanvas(sw, sh);
      ctx2d(small).drawImage(base, 0, 0, sw, sh);
      const big = makeCanvas(W, H);
      const bc = ctx2d(big);
      bc.imageSmoothingEnabled = false;
      bc.drawImage(small, 0, 0, W, H);
      this.mosaic = big;
    } catch (e) {
      this.mosaic = null;
    } finally {
      release(small);
    }
  }

  /** Kích thước khối chữ {rộng, cao} theo điểm ảnh của ảnh. */
  textBlock(m, W) {
    const lh = Math.max(4, m.size * W);
    setFont(this.measure, lh * 0.8);
    let bw = 0;
    const ls = lines(m.text);
    for (const l of ls) bw = Math.max(bw, this.measure.measureText(l).width);
    return [Math.max(bw, lh * 0.5), lh * ls.length];
  }

  drawText(ctx, W, H, m) {
    if (!m.text) return;
    const b = this.textBlock(m, W);
    const lh = Math.max(4, m.size * W);
    const cx = m.x * W, cy = m.y * H;
    ctx.save();
    ctx.fillStyle = cssColor(m.color);
    setFont(ctx, lh * 0.8);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.translate(cx, cy);
    ctx.rotate((m.angle * Math.PI) / 180);
    ctx.translate(-cx, -cy);
    const ls = lines(m.text);
    const top = cy - b[1] / 2, left = cx - b[0] / 2;
    const fm = fontMetrics(ctx, lh * 0.8);
    for (let i = 0; i < ls.length; i++) {
      const base = top + lh * i + (lh - (fm.descent + fm.ascent)) / 2 + fm.ascent;
      ctx.fillText(ls[i], left, base);
    }
    ctx.restore();
  }

  /** Kích thước chữ ký {rộng, cao} theo điểm ảnh của ảnh. */
  signBlock(m, W) {
    const b = this.sign(m.file);
    const w = Math.max(8, m.size * W);
    const bw = b ? (b.naturalWidth || b.width) : 0, bh = b ? (b.naturalHeight || b.height) : 0;
    const ratio = !b || bw <= 0 ? 0.4 : bh / bw;
    return [w, w * ratio];
  }

  drawSign(ctx, W, H, m) {
    const b = this.sign(m.file);
    if (!b) return;
    const s = this.signBlock(m, W);
    const cx = m.x * W, cy = m.y * H;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((m.angle * Math.PI) / 180);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(b, -s[0] / 2, -s[1] / 2, s[0], s[1]);
    ctx.restore();
  }

  drawWatermark(ctx, W, H, m) {
    if (!m.text || !m.text.trim()) return;
    const s = m.text.replace(/\n/g, ' ');
    const lh = Math.max(6, m.size * W);
    ctx.save();
    ctx.fillStyle = cssColor(m.color);
    setFont(ctx, lh);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const tw = Math.max(lh, ctx.measureText(s).width);
    const stepX = tw + lh * 2.2, stepY = lh * 4.4;
    const diag = Math.hypot(W, H);
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.clip();
    ctx.translate(W / 2, H / 2);
    ctx.rotate((-30 * Math.PI) / 180);
    ctx.translate(-W / 2, -H / 2);
    let row = 0;
    for (let y = H / 2 - diag / 2; y < H / 2 + diag / 2 + stepY; y += stepY) {
      const shift = row % 2 === 0 ? 0 : stepX / 2;
      for (let x = W / 2 - diag / 2 - shift; x < W / 2 + diag / 2; x += stepX) ctx.fillText(s, x, y);
      row++;
    }
    ctx.restore();
  }
}

/** Tiêu đề trang: dòng 1 = chữ ở lề trên (giữa), dòng 2 = số trang ở lề dưới (giữa). Vẽ trên ảnh đã xoay. */
export function drawHeader(ctx, W, H, hdr) {
  if (hdr == null) return;
  const nl = hdr.indexOf('\n');
  const title = nl < 0 ? hdr : hdr.substring(0, nl);
  const num = nl < 0 ? '' : hdr.substring(nl + 1);
  ctx.save();
  ctx.fillStyle = '#3c3c3c';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const size = Math.max(8, Math.max(W, H) * 0.0155);
  const margin = Math.max(W, H) * 0.012;
  setFont(ctx, size);
  if (title.length > 0) {
    // chữ dài hơn bề ngang trang: co lại cho vừa
    const tw = ctx.measureText(title).width;
    const max = W * 0.92;
    let px = size;
    if (tw > max) {
      px = Math.max(6, (size * max) / tw);
      setFont(ctx, px);
    }
    ctx.fillText(title, W / 2, margin + fontMetrics(ctx, px).ascent);
    setFont(ctx, size);
  }
  if (num.length > 0) ctx.fillText(num, W / 2, H - margin - fontMetrics(ctx, size).descent);
  ctx.restore();
}
