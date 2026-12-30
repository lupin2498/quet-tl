#!/usr/bin/env node
// Kiểm bản web ĐANG đặt trên mạng: chờ tới khi địa chỉ đó phát đúng bản dựng, rồi so từng file với bản dựng.
//
//   node web/tests/live.mjs <địa-chỉ> <thư-mục-bản-dựng> [số-phút-chờ]
//
// In kết quả dạng Markdown. Mã thoát: 0 đạt; 1 có file sai / thiếu; 3 hết giờ mà trang chưa phát bản này.
// Phần chạy thử ứng dụng trên trang thật: run.mjs --url <địa-chỉ> --only <biểu-thức>.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const [site, dist, minutes = '12'] = process.argv.slice(2);
if (!site || !dist) {
  console.error('Cách dùng: node web/tests/live.mjs <địa-chỉ> <thư-mục-bản-dựng> [số-phút-chờ]');
  process.exit(2);
}
const base = new URL(site.endsWith('/') ? site : site + '/');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const files = fs.readdirSync(dist, { recursive: true }).map((f) => String(f).split(path.sep).join('/'))
  .filter((f) => fs.statSync(path.join(dist, f)).isFile() && path.basename(f) !== '.nojekyll').sort();

async function get(rel) {
  const r = await fetch(new URL(rel, base), { cache: 'no-store', signal: AbortSignal.timeout(60000) });
  return { status: r.status, type: r.headers.get('content-type') || '', age: r.headers.get('cache-control') || '', data: Buffer.from(await r.arrayBuffer()) };
}

/** Các file mà trang phát khác bản dựng: "đường dẫn: lý do". */
async function compare(types) {
  const bad = [];
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < files.length) {
      const f = files[next++];
      try {
        const r = await get(f);
        types.set(path.extname(f), r.type);
        if (r.status !== 200) bad.push(f + ': HTTP ' + r.status);
        else if (sha(r.data) !== sha(fs.readFileSync(path.join(dist, f)))) bad.push(f + ': nội dung khác bản dựng');
      } catch (e) {
        bad.push(f + ': ' + ((e.cause && e.cause.code) || e.message));
      }
    }
  }));
  return bad.sort();
}

const t0 = Date.now();
const deadline = t0 + Number(minutes) * 60000;
let types;
let bad;
for (;;) {
  types = new Map();
  bad = await compare(types);
  if (!bad.length || Date.now() > deadline) break;
  await sleep(15000);
}
const root = await get('').catch(() => null);
const index = fs.readFileSync(path.join(dist, 'index.html'));
if (!bad.length && !(root && root.status === 200 && sha(root.data) === sha(index))) bad.push('./: địa chỉ gốc không ra index.html');
// kiểu nội dung mà trình duyệt đòi đúng: mô-đun JavaScript, WebAssembly biên dịch theo luồng, manifest
for (const [ext, want] of [['.js', /javascript/], ['.css', /^text\/css/], ['.html', /^text\/html/], ['.webmanifest', /json/], ['.svg', /svg/]]) {
  if (!bad.length && types.has(ext) && !want.test(types.get(ext))) bad.push('kiểu nội dung của ' + ext + ' là "' + types.get(ext) + '"');
}
const build = /BUILD = '([^']*)'/.exec(fs.readFileSync(path.join(dist, 'js/version.js'), 'utf8'))[1];
console.log('Trang: ' + base.href + ' — bản dựng ' + build);
console.log('');
if (!bad.length) {
  console.log('**' + files.length + '/' + files.length + ' file trên trang trùng từng byte với bản dựng** (chờ ' + Math.round((Date.now() - t0) / 1000) + ' giây).');
  console.log('');
  console.log('Kiểu nội dung: ' + [...types].map(([e, v]) => (e || '(không đuôi)') + ' ' + v).join('; ') + '. Đệm: ' + (root.age || 'không khai') + '.');
  process.exit(0);
}
console.log('**' + bad.length + '/' + files.length + ' file chưa đúng** sau ' + minutes + ' phút chờ:');
console.log('');
for (const b of bad.slice(0, 10)) console.log('- ' + b);
process.exit(bad.length === files.length ? 3 : 1);
