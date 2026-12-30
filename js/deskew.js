// Nắn nghiêng trang trước khi nhận dạng chữ (chỉ bản web). Tesseract đọc tốt trang nghiêng tới ~6 độ; từ ~8 độ nó không
// còn tìm ra dòng chữ nào (đo trên trang có bảng: 6 độ còn đủ 159 từ, 8 độ còn 5, 10 độ là 0) và cả trang vào Word dưới
// dạng ảnh. Trang nghiêng như vậy có thật: ảnh chụp lệch mà bước tìm mép không ra, hoặc vùng cắt đặt sai. Lõi dàn trang
// (DocLayout) tự khử nghiêng tới 8 độ nhưng cần các từ đã đọc được — nên trang nghiêng nhiều được quay thẳng lại TRƯỚC khi
// nhận dạng, và ảnh đã quay là ảnh phân tích của trang đó.
//
// Chỉ dùng mảng số (không DOM / canvas): chạy được cả trong Node (web/tests/core/ocr_pages.mjs, deskew_test.mjs).

/** Cạnh dài của ảnh thu nhỏ dùng để đo góc. */
const LONG = 800;
/** Dò trong khoảng ±RANGE độ; trang nghiêng hơn thế để nguyên. */
const RANGE = 20;
const COARSE = 0.5;
const FINE = 0.1;
/** Số điểm mực tối đa đem dò (nhiều hơn thì lấy cách quãng). */
const MAX_POINTS = 60000;
/** Ít điểm mực hơn mức này (trang gần như trắng): không đo. */
const MIN_POINTS = 400;
/** Đỉnh của hàm điểm phải cao hơn trung vị từng này lần mới tin (trang chữ: 20-400 lần; ảnh chụp, nhiễu: dưới 2). */
const MIN_PEAK = 4;
/** ... và phải là đỉnh NHỌN: cách nó SIDE độ về cả hai phía, điểm phải thấp hơn từng này lần (hoa văn chéo, nét gạch
 * song song 45 độ cho điểm tăng dần về một phía chứ không có đỉnh). */
const MIN_SHARP = 1.8;
const SIDE = 2;
/** ... và do NHIỀU dòng góp lại: số mép dòng "hiệu dụng" (tổng bình phương ^ 2 / tổng mũ bốn) từ mức này. Một nét thẳng
 * dài đứng riêng (nét vẽ, mép một vật trong ảnh) cho đỉnh rất nhọn nhưng chỉ có 2-4 mép; trang chữ có hàng chục. */
const MIN_SPREAD = 8;
/** Nghiêng dưới mức này (radian, 3 độ) thì bộ nhận dạng và lõi dàn trang tự lo được: không quay. */
export const MIN_TILT = 3 * Math.PI / 180;

/** Ảnh RGBA -> ảnh xám thu nhỏ f lần (trung bình khối). */
function shrink(src, w, h, f) {
  const gw = Math.max(1, Math.floor(w / f)), gh = Math.max(1, Math.floor(h / f));
  const g = new Uint8Array(gw * gh);
  // khối lớn thì lấy cách điểm: đủ cho việc đo góc
  const st = f >= 4 ? 2 : 1;
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      let sum = 0, n = 0;
      for (let yy = 0; yy < f; yy += st) {
        let p = ((y * f + yy) * w + x * f) * 4;
        for (let xx = 0; xx < f; xx += st, p += 4 * st) {
          sum += src[p] * 77 + src[p + 1] * 150 + src[p + 2] * 29;
          n++;
        }
      }
      g[y * gw + x] = (sum / n) >> 8;
    }
  }
  return { g, gw, gh };
}

/** Các điểm mực: tối hơn hẳn vùng quanh nó (trung bình cửa sổ) — chữ, đường kẻ; nền sẫm đều thì không. */
function inkPoints(g, gw, gh) {
  const W = gw + 1;
  const integ = new Float64Array(W * (gh + 1));
  for (let y = 0; y < gh; y++) {
    let row = 0;
    for (let x = 0; x < gw; x++) {
      row += g[y * gw + x];
      integ[(y + 1) * W + x + 1] = integ[y * W + x + 1] + row;
    }
  }
  const r = Math.max(6, Math.round(Math.max(gw, gh) / 50));
  const xs = [], ys = [];
  for (let y = 0; y < gh; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(gh, y + r + 1);
    for (let x = 0; x < gw; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(gw, x + r + 1);
      const mean = (integ[y1 * W + x1] - integ[y0 * W + x1] - integ[y1 * W + x0] + integ[y0 * W + x0]) / ((y1 - y0) * (x1 - x0));
      if (g[y * gw + x] < mean * 0.86 - 6) {
        xs.push(x);
        ys.push(y);
      }
    }
  }
  return { xs, ys };
}

/**
 * Đo góc nghiêng của nội dung trang (dòng chữ, đường kẻ ngang) bằng hình chiếu: ở đúng góc, số điểm mực theo từng hàng
 * đổi đột ngột nhất giữa dòng chữ và khe giữa hai dòng. Trả về {angle, peak, sharp, spread}: angle tính bằng radian,
 * dương = nội dung quay theo chiều kim đồng hồ (dòng chữ dốc xuống về bên phải); peak = đỉnh so với trung vị, sharp = đỉnh
 * so với hai bên, spread = số mép dòng hiệu dụng (đều 0 nếu không đo được).
 */
export function measureSkew(rgba, w, h) {
  const src = rgba instanceof Uint8Array || rgba instanceof Uint8ClampedArray ? rgba : new Uint8Array(rgba);
  const none = { angle: 0, peak: 0, sharp: 0, spread: 0 };
  if (w < 64 || h < 64) return none;
  const f = Math.max(1, Math.round(Math.max(w, h) / LONG));
  const { g, gw, gh } = shrink(src, w, h, f);
  const pts = inkPoints(g, gw, gh);
  const total = pts.xs.length;
  if (total < MIN_POINTS) return none;
  const step = Math.max(1, Math.ceil(total / MAX_POINTS));
  const n = Math.floor(total / step);
  const xs = new Float32Array(n), ys = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    xs[i] = pts.xs[i * step];
    ys[i] = pts.ys[i * step];
  }
  const bins = new Int32Array(gw + gh + 4);
  // số mép dòng hiệu dụng của lần tính điểm gần nhất
  let spreadOf = 0;
  const score = (deg) => {
    const a = deg * Math.PI / 180;
    const c = Math.cos(a), s = Math.sin(a);
    // điểm trên cùng một dòng nghiêng góc a có chung y*cos - x*sin
    const off = gw * Math.abs(s) + 1.5;
    bins.fill(0);
    for (let i = 0; i < n; i++) bins[(ys[i] * c - xs[i] * s + off) | 0]++;
    let sum = 0, sum4 = 0;
    for (let i = 1; i < bins.length; i++) {
      const d = bins[i] - bins[i - 1];
      sum += d * d;
      sum4 += d * d * d * d;
    }
    spreadOf = sum4 > 0 ? sum * sum / sum4 : 0;
    return sum;
  };
  const coarse = [];
  let best = 0, bestDeg = 0, spread = 0;
  for (let deg = -RANGE; deg <= RANGE + 1e-9; deg += COARSE) {
    const v = score(deg);
    coarse.push(v);
    if (v > best) {
      best = v;
      bestDeg = deg;
      spread = spreadOf;
    }
  }
  // đỉnh nằm sát biên: trang nghiêng quá khoảng dò, góc tìm được không đáng tin
  const at = Math.round((bestDeg + RANGE) / COARSE), side = Math.round(SIDE / COARSE);
  if (at - side < 0 || at + side >= coarse.length) return none;
  const sorted = coarse.slice().sort((a, b) => a - b);
  const median = sorted[sorted.length >> 1];
  const peak = median > 0 ? best / median : 0;
  const around = Math.max(coarse[at - side], coarse[at + side]);
  const sharp = around > 0 ? best / around : 0;
  // dò mịn quanh đỉnh rồi nội suy parabol
  let fineBest = best, fineDeg = bestDeg;
  const fine = new Map([[0, best]]);
  for (let k = -Math.round(COARSE / FINE) + 1; k < Math.round(COARSE / FINE); k++) {
    if (k === 0) continue;
    const v = score(bestDeg + k * FINE);
    fine.set(k, v);
    if (v > fineBest) {
      fineBest = v;
      fineDeg = bestDeg + k * FINE;
    }
  }
  const k0 = Math.round((fineDeg - bestDeg) / FINE);
  const lo = fine.get(k0 - 1), hi = fine.get(k0 + 1);
  if (lo !== undefined && hi !== undefined) {
    const den = lo - 2 * fineBest + hi;
    if (den < 0) fineDeg += FINE * 0.5 * (lo - hi) / den;
  }
  return { angle: fineDeg * Math.PI / 180, peak, sharp, spread };
}

/**
 * Góc cần nắn của trang (radian, dương = nội dung quay theo chiều kim đồng hồ); 0 khi trang đủ thẳng, hoặc khi không đo
 * được chắc chắn (trang ít chữ, ảnh chụp, hình vẽ) — khi đó trang để nguyên.
 */
export function pageTilt(rgba, w, h) {
  const m = measureSkew(rgba, w, h);
  if (m.peak < MIN_PEAK || m.sharp < MIN_SHARP || m.spread < MIN_SPREAD || Math.abs(m.angle) < MIN_TILT) return 0;
  return m.angle;
}

/**
 * Quay ảnh RGBA w x h quanh tâm một góc (radian, dương = theo chiều kim đồng hồ), giữ nguyên cỡ ảnh, phần lộ ra tô trắng;
 * nội suy song tuyến tính. Trả về Uint8ClampedArray mới.
 */
export function rotate(rgba, w, h, angle) {
  const src = rgba instanceof Uint8Array || rgba instanceof Uint8ClampedArray ? rgba : new Uint8Array(rgba);
  const out = new Uint8ClampedArray(w * h * 4);
  const c = Math.cos(angle), s = Math.sin(angle);
  const cx = (w - 1) / 2, cy = (h - 1) / 2;
  for (let y = 0; y < h; y++) {
    const dy = y - cy;
    // điểm nguồn của (x, y): quay ngược lại góc đó
    let sx = -cx * c + dy * s + cx;
    let sy = cx * s + dy * c + cy;
    let o = y * w * 4;
    for (let x = 0; x < w; x++, o += 4, sx += c, sy -= s) {
      if (sx < 0 || sy < 0 || sx > w - 1 || sy > h - 1) {
        out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 255;
        continue;
      }
      const x0 = sx | 0, y0 = sy | 0;
      const x1 = x0 + 1 < w ? x0 + 1 : x0, y1 = y0 + 1 < h ? y0 + 1 : y0;
      const tx = sx - x0, ty = sy - y0;
      const a = (y0 * w + x0) * 4, b = (y0 * w + x1) * 4, d = (y1 * w + x0) * 4, e = (y1 * w + x1) * 4;
      const wa = (1 - tx) * (1 - ty), wb = tx * (1 - ty), wd = (1 - tx) * ty, we = tx * ty;
      // Uint8ClampedArray tự làm tròn
      out[o] = src[a] * wa + src[b] * wb + src[d] * wd + src[e] * we;
      out[o + 1] = src[a + 1] * wa + src[b + 1] * wb + src[d + 1] * wd + src[e + 1] * we;
      out[o + 2] = src[a + 2] * wa + src[b + 2] * wb + src[d + 2] * wd + src[e + 2] * we;
      out[o + 3] = 255;
    }
  }
  return out;
}
