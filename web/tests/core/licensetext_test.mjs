// Kiểm phần chuẩn bị file giấy phép để hiển thị (app/js/licensetext.js) trên chính file giấy phép của bản dựng:
//   node web/tests/core/licensetext_test.mjs <dist/licenses.txt>
// Nối dòng không được làm mất / đổi chữ nào; mỗi tiêu đề mục của file thành một mục; đoạn văn bị ngắt cứng được nối lại,
// còn dòng tiêu đề căn giữa, dòng bản quyền, mục liệt kê thì giữ riêng dòng. Thoát mã 1 nếu sai.
import fs from 'node:fs';
import { licenseSections } from '../../app/js/licensetext.js';

const file = process.argv[2];
if (!file) {
  console.error('Cách dùng: node licensetext_test.mjs <licenses.txt>');
  process.exit(2);
}
const text = fs.readFileSync(file, 'utf8');
const secs = licenseSections(text);
let bad = 0;
let checks = 0;
const check = (ok, msg) => {
  checks++;
  if (!ok) {
    bad++;
    console.log('SAI: ' + msg);
  }
};

// 1. không mất chữ: dãy "từ" (không kể dòng kẻ) của file = dãy từ của các mục (tiêu đề + nội dung)
const isRule = (w) => /^([=\-*_~#])\1{2,}$/.test(w);
const words = (s) => s.split(/\s+/).filter((w) => w && !isRule(w));
const want = words(text);
const got = words(secs.map((s) => s.title + '\n' + s.text).join('\n'));
check(want.length === got.length, 'số từ: file ' + want.length + ', hiển thị ' + got.length);
for (let i = 0; i < Math.min(want.length, got.length); i++) {
  if (want[i] !== got[i]) {
    check(false, 'từ thứ ' + i + ' khác: "' + want.slice(i, i + 5).join(' ') + '" / "' + got.slice(i, i + 5).join(' ') + '"');
    break;
  }
}

// 2. mỗi tiêu đề (giữa hai dòng 100 dấu "=") thành một mục; phần đầu file là mục không tiêu đề
const titles = [...text.matchAll(/^={100}\n(.+)\n={100}$/gm)].map((m) => m[1].trim());
check(titles.length >= 12, 'file chỉ có ' + titles.length + ' mục');
check(secs.length === titles.length + 1 && secs[0].title === '', 'số mục: ' + secs.length + ' (file có ' + titles.length + ' tiêu đề)');
check(JSON.stringify(secs.slice(1).map((s) => s.title)) === JSON.stringify(titles), 'tiêu đề các mục khác file');
check(secs.every((s) => s.text.trim().length > 20), 'có mục rỗng: ' + secs.filter((s) => s.text.trim().length <= 20).map((s) => s.title).join('; '));

// 3. cách nối dòng
const sec = (re) => secs.find((s) => re.test(s.title)) || { text: '' };
const line = (s, part) => s.text.split('\n').find((l) => l.includes(part)) || '';
const apache = sec(/^Apache License 2\.0/);
check(/^\s+Apache License$/m.test(apache.text) && /^\s+Version 2\.0, January 2004$/m.test(apache.text), 'ba dòng tiêu đề căn giữa của giấy phép Apache bị nối');
check(line(apache, '"License" shall mean').includes('Sections 1 through 9 of this document.'), 'đoạn định nghĩa "License" của giấy phép Apache chưa nối thành một dòng');
const lept = sec(/^Leptonica/);
check(/1\. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer\.$/m.test(lept.text), 'điều 1 của giấy phép Leptonica chưa nối thành một dòng');
check(/^2\. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and\/or other materials provided with the distribution\.$/m.test(lept.text), 'điều 2 của giấy phép Leptonica: bị nối vào điều 1 hoặc chưa nối thành một dòng');
const png = sec(/^libpng/);
check(/^\s*\*?\s*Copyright \(c\) 2018-20\d\d Cosmin Truta\.$/m.test(png.text), 'các dòng bản quyền của libpng bị nối với nhau');
const data = sec(/^Dữ liệu sửa chính tả/);
check(line(data, 'GIẤY PHÉP:').includes('https://creativecommons.org/licenses/by-sa/4.0/'), 'ghi chú giấy phép dữ liệu: tên giấy phép và đường dẫn không cùng đoạn');
check(/^LICENSE: this file is licensed under/m.test(data.text), 'ghi chú giấy phép dữ liệu: phần tiếng Anh ("LICENSE:") bị nối vào đoạn tiếng Việt');
check(!secs.some((s) => /([=\-*_~#])\1{30,}/.test(s.text)), 'còn dòng kẻ dài hơn 30 ký tự');
check(!secs.some((s) => /^ {7,}\S/m.test(s.text)), 'còn dòng lề sâu hơn 6 khoảng trắng');
const longest = Math.max(...secs.map((s) => Math.max(...s.text.split('\n').map((l) => l.length))));
check(longest > 200, 'không đoạn nào được nối (dòng dài nhất ' + longest + ' ký tự)');

console.log(secs.length + ' mục, ' + want.length + ' từ, ' + checks + ' phép kiểm, ' + bad + ' sai — ' + (bad ? 'KHÔNG ĐẠT' : 'ĐẠT'));
process.exit(bad ? 1 : 0);
