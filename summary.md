# Bản web (PWA) — bản dựng + kiểm thử lõi

Commit `533798e05d52e080e453a060be161eb168762d3e`, lượt chạy 17: **success**. Kiểm thử giao diện: các nhánh `ci/pwa-chromium`, `ci/pwa-firefox`, `ci/pwa-webkit`.

## Bản dựng

```
dist: /home/runner/work/quet-tl/quet-tl/web/dist — 53 file, 8.59 MB (lưu sẵn trên máy có SIMD: 5.77 MB), phiên bản 1.7.1, bản dựng 9762001220
zip:  /home/runner/work/quet-tl/quet-tl/web/build/QuetTaiLieu-1.7.1-pwa.zip — 4.00 MB, sha256 871f84c7aa4c8d01672e48f9debef7e052705dd79c1d70471ef33e5116dd0b51
file bộ cài QuetTaiLieu-1.7.1-pwa.zip: 53 file của bản dựng + hướng dẫn + giấy phép, 4.00 MB
ESLint 10.1.0: không lỗi
```

## Kiểm thử lõi (web/tests/coretests.sh)

```
[img-jvm] rc=0 (87s) :: JVM (ảnh): 181 ảnh, 3 PDF từ 2 ảnh JPEG, 86986 ms
[img-js] rc=0 (162s) :: JS (ảnh): 181 ảnh, 161993 ms
[img-cmp] rc=0 (8s) :: 2752 phép so đạt, 0 lệch
[word-jvm] rc=0 (34s) :: Java (Word): 60 trang x 3 khổ giấy, phân tích 30550 ms, cắt hình 473 ms, document.xml 356 ms
[word-js] rc=0 (62s) :: JS (Word): 60 trang x 3 khổ giấy, 62500 ms
[word-cmp] rc=0 (1s) :: 694 phép so đạt, 0 lệch
[word-spell] rc=0 (0s) :: KẾT QUẢ KIỂM TRA SỬA CHÍNH TẢ: ĐẠT
[deskew] rc=0 (39s) :: Đo góc nghiêng: 35 trang x 11 góc + 6 ảnh không phải trang chữ, 811 phép kiểm, sai số lớn nhất 0.10 độ, số mép dòng nhỏ nhất 12, quay đi quay lại lệch nhiều nhất 4.2 mức xám, 17 ms / lần đo — ĐẠT
[unglue] rc=0 (0s) :: KẾT QUẢ KIỂM TRA TÁCH TỪ DÍNH: 321 kiểm tra, 0 lỗi
[licenses] rc=0 (0s) :: 16 mục, 11041 từ, 15 phép kiểm, 0 sai — ĐẠT
[ocr] rc=0 (79s) :: Tesseract.js (vie): 35 trang, 7106 từ (+225), khởi động 171 ms, nhận dạng 1587 ms/trang, dàn trang 632 ms/trang, sửa chính tả bật (7096 âm tiết)
[ocr-text] rc=0 :: 35 trang đều ra chữ
[ocr-zip] rc=0 (0s) :: KẾT QUẢ KIỂM TRA DOCX: 35 file (295 mục, 280 mục nén, 218655 byte), 0 file lỗi
[ocr-glue] rc=0 (0s) :: KẾT QUẢ KIỂM TRA TÁCH TỪ DÍNH: 324 kiểm tra, 0 lỗi
[ocr-quality] (chỉ ghi lại) :: KẾT QUẢ KIỂM TRA WORD: 302 kiểm tra, 56 lỗi
TỔNG: fail=0
```
