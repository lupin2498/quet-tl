// Dựng các file PNG của biểu tượng ứng dụng từ web/app/icons/icon.svg + icon-maskable.svg (sinh bằng gen_icons.py).
//   node web/tools/gen_icon_png.mjs
// Cần Playwright + Chromium (có sẵn trong môi trường phát triển / CI). Kết quả được commit vào repo.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'app', 'icons');
const jobs = [
  ['icon.svg', 192, 'icon-192.png', null],
  ['icon.svg', 512, 'icon-512.png', null],
  ['icon-maskable.svg', 192, 'icon-maskable-192.png', null],
  ['icon-maskable.svg', 512, 'icon-maskable-512.png', null],
  // iOS không bo góc trong suốt: biểu tượng màn hình chính phải phủ kín ô vuông
  ['icon-maskable.svg', 180, 'apple-touch-icon.png', null],
  ['icon.svg', 32, 'favicon-32.png', null],
];
const browser = await chromium.launch();
for (const [svg, size, out] of jobs) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  const data = fs.readFileSync(path.join(dir, svg), 'utf8');
  await page.setContent('<html><body style="margin:0;background:transparent">' + data.replace('<svg ', '<svg width="' + size + '" height="' + size + '" ') + '</body></html>');
  await page.screenshot({ path: path.join(dir, out), omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  await page.close();
  console.log(out, fs.statSync(path.join(dir, out)).size, 'byte');
}
await browser.close();
