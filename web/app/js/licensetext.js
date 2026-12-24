// Chuẩn bị file giấy phép (licenses.txt) để hiển thị trong màn hình "Giấy phép". Không dùng DOM: chạy được trong Node
// (web/tests/core/licensetext_test.mjs).

/**
 * Tách file giấy phép thành các mục {title, text} để hiển thị. Tiêu đề mục nằm giữa hai dòng 100 dấu "=" (web/tools/
 * build_dist.py); phần đầu file không có tiêu đề. Trong từng mục, các dòng bị ngắt cứng của một đoạn văn (file gốc ngắt ở
 * 75-100 ký tự — trên điện thoại thành dòng dài xen dòng cụt) được nối lại để chữ tự xuống dòng theo bề rộng màn hình;
 * không bỏ chữ nào. Dòng kẻ dài ("=====", "-----") rút còn 24 ký tự, lề sâu rút còn 6 khoảng trắng.
 */
export function licenseSections(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const bar = /^={100}$/;
  const sections = [];
  let cur = { title: '', body: [] };
  for (let i = 0; i < lines.length; i++) {
    if (bar.test(lines[i]) && i + 2 < lines.length && bar.test(lines[i + 2]) && lines[i + 1].trim()) {
      sections.push(cur);
      cur = { title: lines[i + 1].trim(), body: [] };
      i += 2;
      continue;
    }
    cur.body.push(lines[i]);
  }
  sections.push(cur);
  return sections.filter((s) => s.title || s.body.some((x) => x.trim())).map((s) => ({ title: s.title, text: reflow(s.body) }));
}

function reflow(lines) {
  const lens = lines.filter((x) => x.trim()).map((x) => x.length).sort((a, b) => a - b);
  // bề rộng ngắt dòng của mục: gần dòng dài nhất (bỏ vài dòng dài bất thường như đường dẫn)
  const width = lens.length ? Math.min(100, lens[Math.floor((lens.length - 1) * 0.9)]) : 0;
  const indent = (s) => s.length - s.trimStart().length;
  const rule = /^\s*([=\-*_~#])\1{24,}\s*$/;
  // dòng mở đầu một ý mới (không nối vào dòng trước): mục liệt kê, dòng bản quyền, nhãn viết hoa ("LICENSE:"), dòng kẻ
  const starts = /^\s*(?:[-*•+]\s|\(?[0-9A-Za-z]{1,3}[.)]\s|Copyright\s+(?:\(c\)|©|[0-9]{4})|\(c\)\s|©|[=\-*_~#]{3,}|[A-ZÀ-Ỹ][A-ZÀ-Ỹ /]{3,}:)/;
  const out = [];
  let joinable = false;
  for (const raw of lines) {
    if (rule.test(raw)) {
      out.push(raw.trim().slice(0, 24));
      joinable = false;
      continue;
    }
    if (!raw.trim()) {
      // nhiều dòng trống liền nhau gộp còn một
      if (out.length && out[out.length - 1] !== '') out.push('');
      joinable = false;
      continue;
    }
    if (joinable && !starts.test(raw) && indent(raw) >= joinable.indent) {
      out[out.length - 1] += ' ' + raw.trim();
    } else {
      // lề sâu (tiêu đề căn giữa của file gốc) rút còn 6 khoảng trắng: màn hình hẹp không đủ chỗ cho lề 30 ký tự
      out.push(' '.repeat(Math.min(indent(raw), 6)) + raw.trim());
    }
    // dòng này dài tới gần bề rộng ngắt dòng: dòng sau (cùng lề hoặc lề treo) là phần tiếp của đoạn
    joinable = width >= 40 && raw.length >= width * 0.72 ? { indent: indent(raw) } : false;
  }
  while (out.length && out[0] === '') out.shift();
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.join('\n');
}
