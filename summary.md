# Bản web trên GitHub Pages

- Địa chỉ: https://lupin2498.github.io/quet-tl/
- Bản dựng `f34546a3a9` từ commit `20db5f33c0b8233d7d952bbdc6d55fc94dea6fd6`, sha256 của bộ cài `237f6f73c63e38e51aa5c361cc47dd6ba397d626d6b8c1184819aedcbf405d4f`

Trang: https://lupin2498.github.io/quet-tl/ — bản dựng f34546a3a9

**52/52 file trên trang trùng từng byte với bản dựng** (chờ 17 giây).

Kiểu nội dung: .css text/css; charset=utf-8; .png image/png; .js application/javascript; charset=utf-8; .svg image/svg+xml; .html text/html; charset=utf-8; .txt text/plain; charset=utf-8; .webmanifest application/manifest+json; charset=utf-8; .gz application/gzip; .wasm application/wasm. Đệm: max-age=600.

## Kết quả kiểm thử bản web (PWA)

Trình duyệt: chromium 153.0.8010.12 — bản 1.7 (f34546a3a9) — CHỈ các bước khớp `^Mở ứng dụng|^Mất mạng ở đúng|^Nhập ảnh doc_1|^Lưu PDF|^Chuyển sang Word \(2 trang`

**6/6 bước đạt**

| Bước | Kết quả | Giây |
|---|---|---|
| Mở ứng dụng (trang chủ, manifest, biểu tượng, chính sách nội dung) | ✅ | 1.3 |
| Mất mạng ở đúng địa chỉ đang thử (cả khi đặt ở thư mục con, sau CDN): mở lại, quét, xuất PDF | ✅ | 4.4 |
| Nhập ảnh doc_1_wood.jpg (tự tìm mép so với toạ độ thật, nắn phẳng) | ✅ | 1.7 |
| Lưu PDF + Lưu ảnh vào máy (kiểm file, khổ giấy, chạm đúp không lưu hai lần) | ✅ | 12.0 |
| Chuyển sang Word (2 trang có bảng: nhận dạng chữ trên máy, bảng Word, nút Huỷ) | ✅ | 17.4 |
| Không gửi gì ra ngoài (mọi yêu cầu chỉ tới máy chủ của ứng dụng) | ✅ | 0.0 |

Ghi chú:
- Tìm mép doc_1_wood.jpg: lệch lớn nhất 0.06% đường chéo
- PDF 2 trang 233544 byte; ảnh 804x1137, 711x1006
- Word (2 trang, chromium): 138 dòng chữ, 2 bảng (lớn nhất 13 x 5), 4 hình, khớp 12/12 cụm từ mẫu (bỏ dấu), 38/40 lần đúng cả dấu; 273 từ + 177 từ nhận dạng lại, 9.8 s

## Kết quả kiểm thử bản web (PWA)

Trình duyệt: firefox 155.0 — bản 1.7 (f34546a3a9) — CHỈ các bước khớp `^Mở ứng dụng|^Mất mạng ở đúng|^Nhập ảnh doc_1|^Lưu PDF|^Chuyển sang Word \(2 trang`

**6/6 bước đạt**

| Bước | Kết quả | Giây |
|---|---|---|
| Mở ứng dụng (trang chủ, manifest, biểu tượng, chính sách nội dung) | ✅ | 2.1 |
| Mất mạng ở đúng địa chỉ đang thử (cả khi đặt ở thư mục con, sau CDN): mở lại, quét, xuất PDF | ✅ | 4.3 |
| Nhập ảnh doc_1_wood.jpg (tự tìm mép so với toạ độ thật, nắn phẳng) | ✅ | 2.0 |
| Lưu PDF + Lưu ảnh vào máy (kiểm file, khổ giấy, chạm đúp không lưu hai lần) | ✅ | 12.5 |
| Chuyển sang Word (2 trang có bảng: nhận dạng chữ trên máy, bảng Word, nút Huỷ) | ✅ | 17.4 |
| Không gửi gì ra ngoài (mọi yêu cầu chỉ tới máy chủ của ứng dụng) | ✅ | 0.0 |

Ghi chú:
- Tìm mép doc_1_wood.jpg: lệch lớn nhất 0.06% đường chéo
- PDF 2 trang 276904 byte; ảnh 804x1137, 711x1006
- Word (2 trang, firefox): 146 dòng chữ, 2 bảng (lớn nhất 13 x 5), 3 hình, khớp 12/12 cụm từ mẫu (bỏ dấu), 34/40 lần đúng cả dấu; 268 từ + 169 từ nhận dạng lại, 9.3 s

## Kết quả kiểm thử bản web (PWA)

Trình duyệt: webkit 26.6 — bản 1.7 (f34546a3a9) — CHỈ các bước khớp `^Mở ứng dụng|^Mất mạng ở đúng|^Nhập ảnh doc_1|^Lưu PDF|^Chuyển sang Word \(2 trang`

**5/5 bước đạt**

| Bước | Kết quả | Giây |
|---|---|---|
| Mở ứng dụng (trang chủ, manifest, biểu tượng, chính sách nội dung) | ✅ | 5.3 |
| Mất mạng ở đúng địa chỉ đang thử (cả khi đặt ở thư mục con, sau CDN): mở lại, quét, xuất PDF | ➖ chỉ chạy trên chromium, firefox |  |
| Nhập ảnh doc_1_wood.jpg (tự tìm mép so với toạ độ thật, nắn phẳng) | ✅ | 4.0 |
| Lưu PDF + Lưu ảnh vào máy (kiểm file, khổ giấy, chạm đúp không lưu hai lần) | ✅ | 13.4 |
| Chuyển sang Word (2 trang có bảng: nhận dạng chữ trên máy, bảng Word, nút Huỷ) | ✅ | 17.8 |
| Không gửi gì ra ngoài (mọi yêu cầu chỉ tới máy chủ của ứng dụng) | ✅ | 0.0 |

Ghi chú:
- Tìm mép doc_1_wood.jpg: lệch lớn nhất 0.06% đường chéo
- PDF 2 trang 233607 byte; ảnh 804x1137, 711x1006
- Word (2 trang, webkit): 140 dòng chữ, 2 bảng (lớn nhất 13 x 5), 3 hình, khớp 12/12 cụm từ mẫu (bỏ dấu), 36/40 lần đúng cả dấu; 258 từ + 165 từ nhận dạng lại, 9.5 s
- Trình duyệt đổi tên 8 file tải về (dấu cách thành "_"); bộ kiểm thử so theo tên ứng dụng yêu cầu
