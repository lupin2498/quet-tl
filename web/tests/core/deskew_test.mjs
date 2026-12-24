// Kiểm bộ đo góc nghiêng của bản web (app/js/deskew.js) trên các trang có sẵn (.ppm, vd. tests/tools/make_word_pages.py):
//
//   node web/tests/core/deskew_test.mjs <thư-mục-trang (.ppm)>
//
// 1. Mỗi trang được quay các góc đã biết rồi đo lại: sai không quá 0,3 độ; góc từ 3,5 độ trở lên phải được nắn
//    (pageTilt khác 0), góc tới 2,5 độ phải để nguyên — trang thẳng không được bị quay.
// 2. Quay đi rồi nắn lại: trang trở về gần như cũ (kiểm hàm quay và chiều của góc).
// 3. Ảnh không phải trang chữ (trắng, nhiễu, đốm màu, nét gạch chéo 45 độ, nét vẽ lung tung): không được nắn.
// Thoát mã 1 khi có ca lệch.
import fs from 'node:fs';
import path from 'node:path';
import { measureSkew, pageTilt, rotate } from '../../app/js/deskew.js';

const dir = process.argv[2];
if (!dir) {
  console.error('cách dùng: node deskew_test.mjs <thư-mục-trang>');
  process.exit(2);
}
const DEG = Math.PI / 180;
const ANGLES = [-17, -12, -7, -3.5, -2.5, 0, 2.5, 3.5, 7, 12, 17];
const TOL = 0.3;

function readPpm(file) {
  const buf = fs.readFileSync(file);
  let pos = 0;
  const tok = () => {
    while (buf[pos] === 0x23 || buf[pos] <= 32) {
      if (buf[pos] === 0x23) while (buf[pos] !== 10) pos++;
      pos++;
    }
    let s = '';
    while (buf[pos] > 32) s += String.fromCharCode(buf[pos++]);
    return s;
  };
  if (tok() !== 'P6') throw new Error('không phải P6: ' + file);
  const w = +tok(), h = +tok();
  tok();
  pos++;
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0, p = pos, o = 0; i < w * h; i++, p += 3, o += 4) {
    px[o] = buf[p];
    px[o + 1] = buf[p + 1];
    px[o + 2] = buf[p + 2];
    px[o + 3] = 255;
  }
  return { px, w, h };
}

let bad = 0, checks = 0;
const fail = (msg) => {
  bad++;
  console.log('LỆCH  ' + msg);
};

// ------------------------------------------------------------ 1 + 2: trang chữ
const names = fs.readdirSync(dir).filter((f) => f.endsWith('.ppm')).sort();
if (!names.length) {
  console.error('không có trang .ppm nào trong ' + dir);
  process.exit(2);
}
let worst = 0, worstBack = 0, minSpread = 1e9, ms = 0, runs = 0;
for (const name of names) {
  const img = readPpm(path.join(dir, name));
  const base = measureSkew(img.px, img.w, img.h).angle / DEG;
  if (Math.abs(base) > 1) {
    fail(name + ': trang gốc đo ra ' + base.toFixed(2) + ' độ (các trang thử lệch không quá 0,5 độ)');
    continue;
  }
  for (const a of ANGLES) {
    const px = a ? rotate(img.px, img.w, img.h, a * DEG) : img.px;
    const t0 = performance.now();
    const m = measureSkew(px, img.w, img.h);
    ms += performance.now() - t0;
    runs++;
    const got = m.angle / DEG, want = base + a;
    const tilt = pageTilt(px, img.w, img.h) / DEG;
    checks += 2;
    worst = Math.max(worst, Math.abs(got - want));
    minSpread = Math.min(minSpread, m.spread);
    if (Math.abs(got - want) > TOL) fail(name + ' quay ' + a + ' độ: đo ra ' + got.toFixed(2) + ' (cần ' + want.toFixed(2) + ' ± ' + TOL + ')');
    if (Math.abs(want) >= 3.4 && tilt === 0) {
      fail(name + ' quay ' + a + ' độ: không được nắn (đỉnh ' + m.peak.toFixed(1) + ', nhọn ' + m.sharp.toFixed(1) + ', số mép ' + m.spread.toFixed(1) + ')');
    } else if (Math.abs(want) <= 2.6 && tilt !== 0) {
      fail(name + ' quay ' + a + ' độ: bị nắn ' + tilt.toFixed(2) + ' độ dù gần thẳng');
    }
  }
  // quay 9 độ rồi quay ngược lại đúng phần đã quay (góc đo được trừ góc sẵn có của trang): phần giữa trang phải trở về như cũ
  const turned = rotate(img.px, img.w, img.h, 9 * DEG);
  const t9 = pageTilt(turned, img.w, img.h);
  const back = rotate(turned, img.w, img.h, -(t9 - base * DEG));
  let diff = 0, n = 0;
  const x0 = Math.round(img.w * 0.3), x1 = Math.round(img.w * 0.7), y0 = Math.round(img.h * 0.3), y1 = Math.round(img.h * 0.7);
  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      diff += Math.abs(back[(y * img.w + x) * 4 + 1] - img.px[(y * img.w + x) * 4 + 1]);
      n++;
    }
  }
  checks++;
  // nội suy hai lần làm nhoè nét chữ: lệch trung bình vài mức xám; quay sai chiều thì lệch vài chục
  worstBack = Math.max(worstBack, diff / n);
  if (diff / n > 12) fail(name + ': quay 9 độ rồi nắn lại, phần giữa trang lệch trung bình ' + (diff / n).toFixed(1) + ' mức xám');
}

// ------------------------------------------------------------ 3: ảnh không phải trang chữ
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(w, h, gray) {
  const px = new Uint8ClampedArray(w * h * 4).fill(255);
  if (gray !== 255) for (let i = 0; i < w * h; i++) px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = gray;
  return px;
}

function line(px, w, h, x0, y0, x1, y1, thick) {
  const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0));
  for (let i = 0; i <= n; i++) {
    const x = Math.round(x0 + (x1 - x0) * i / n), y = Math.round(y0 + (y1 - y0) * i / n);
    for (let dy = 0; dy < thick; dy++) {
      for (let dx = 0; dx < thick; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < w && yy < h) px[(yy * w + xx) * 4] = px[(yy * w + xx) * 4 + 1] = px[(yy * w + xx) * 4 + 2] = 0;
      }
    }
  }
}

const W = 1240, H = 1754;
const others = [];
others.push(['trang trắng', canvas(W, H, 255)]);
{
  const r = rng(11), px = canvas(W, H, 255);
  for (let i = 0; i < W * H; i++) px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = Math.floor(r() * 256);
  others.push(['nhiễu', px]);
}
{
  const px = canvas(W, H, 255);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px[(y * W + x) * 4] = px[(y * W + x) * 4 + 1] = px[(y * W + x) * 4 + 2] = Math.floor(255 * y / H);
  others.push(['dải sáng tối', px]);
}
{
  const r = rng(12), px = canvas(W, H, 200);
  for (let k = 0; k < 300; k++) {
    const cx = r() * W, cy = r() * H, rad = 12 + r() * 110, c = Math.floor(r() * 256);
    for (let y = Math.max(0, Math.floor(cy - rad)); y < Math.min(H, cy + rad); y++) {
      for (let x = Math.max(0, Math.floor(cx - rad)); x < Math.min(W, cx + rad); x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 < rad * rad) px[(y * W + x) * 4] = px[(y * W + x) * 4 + 1] = px[(y * W + x) * 4 + 2] = c;
      }
    }
  }
  others.push(['đốm màu (ảnh chụp)', px]);
}
{
  const px = canvas(W, H, 255);
  for (let k = -H; k < W; k += 60) {
    line(px, W, H, k, 0, k + H, H, 2);
    line(px, W, H, k + H, 0, k, H, 2);
  }
  others.push(['nét gạch chéo 45 độ', px]);
}
{
  const r = rng(13), px = canvas(W, H, 255);
  for (let k = 0; k < 60; k++) line(px, W, H, r() * W, r() * H, r() * W, r() * H, 3);
  others.push(['nét vẽ lung tung', px]);
}
for (const [name, px] of others) {
  const tilt = pageTilt(px, W, H) / DEG;
  checks++;
  if (tilt !== 0) {
    const m = measureSkew(px, W, H);
    fail(name + ': bị nắn ' + tilt.toFixed(2) + ' độ (đỉnh ' + m.peak.toFixed(1) + ', nhọn ' + m.sharp.toFixed(1) + ', số mép ' + m.spread.toFixed(1) + ')');
  }
}

console.log('Đo góc nghiêng: ' + names.length + ' trang x ' + ANGLES.length + ' góc + ' + others.length + ' ảnh không phải trang chữ, ' + checks + ' phép kiểm, sai số lớn nhất '
  + worst.toFixed(2) + ' độ, số mép dòng nhỏ nhất ' + minSpread.toFixed(0) + ', quay đi quay lại lệch nhiều nhất ' + worstBack.toFixed(1) + ' mức xám, '
  + (ms / Math.max(1, runs)).toFixed(0) + ' ms / lần đo — ' + (bad ? bad + ' LỆCH' : 'ĐẠT'));
process.exit(bad ? 1 : 0);
