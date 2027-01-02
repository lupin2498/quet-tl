# Kết quả kiểm thử bản web (PWA)

Trình duyệt: webkit 26.6 — bản 1.7.1 (9762001220)

**70/70 bước đạt**

| Bước | Kết quả | Giây |
|---|---|---|
| Mở ứng dụng (trang chủ, manifest, biểu tượng, chính sách nội dung) | ✅ | 1.4 |
| Lưu sẵn để dùng ngoại tuyến (service worker) + mở lại khi máy chủ tắt hẳn | ✅ | 11.1 |
| Mất mạng ở đúng địa chỉ đang thử (cả khi đặt ở thư mục con, sau CDN): mở lại, quét, xuất PDF | ➖ chỉ chạy trên chromium, firefox |  |
| Nhập ảnh doc_1_wood.jpg (tự tìm mép so với toạ độ thật, nắn phẳng) | ✅ | 2.1 |
| Nhập ảnh doc_4_beige.jpg (tự tìm mép so với toạ độ thật, nắn phẳng) | ✅ | 2.0 |
| Nhập ảnh doc_5_blue.jpg (tự tìm mép so với toạ độ thật, nắn phẳng) | ✅ | 2.0 |
| Chỉnh vùng cắt bằng tay (kéo góc / cạnh, kính lúp, tắt bật "Tự động cắt") | ✅ | 3.6 |
| Bỏ ảnh ở màn hình cắt / bỏ tài liệu mới ở màn hình chỉnh sửa | ✅ | 3.6 |
| Công cụ chỉnh sửa (lọc, kết hợp bộ lọc, xoay, so sánh, cắt lại) | ✅ | 8.2 |
| Lưu tài liệu (✓) + nút Quay lại của trình duyệt qua từng màn hình | ✅ | 24.8 |
| Lưu PDF + Lưu ảnh vào máy (kiểm file, khổ giấy, chạm đúp không lưu hai lần) | ✅ | 12.5 |
| Chia sẻ PDF / JPG / Word (bảng chia sẻ, bị từ chối, không hỗ trợ; iPhone lưu qua bảng chia sẻ) | ✅ | 24.4 |
| Chuyển sang Word (2 trang có bảng: nhận dạng chữ trên máy, bảng Word, nút Huỷ) | ✅ | 15.2 |
| Chuyển sang Word hoá đơn kẻ đỏ có chữ viết tay (bảng đúng lưới, không ảnh thay cho bảng) | ✅ | 6.9 |
| Chuyển sang Word trang lớn (ảnh 3000 x 4000: nhận dạng trên ảnh trang đầy đủ, bảng 25 x 5) | ✅ | 12.6 |
| Chuyển sang Word trang chụp lệch 11 độ (trang được nắn thẳng trước khi nhận dạng: có chữ, có bảng) | ✅ | 12.8 |
| Chuyển sang Word khi máy không chạy được bộ nhận dạng chữ (trang vào Word dạng ảnh, có báo) | ✅ | 3.1 |
| Lời nhắc ngón tay → Gỡ bỏ (Thần kỳ); Khử nhiễu, Không bóng, Ko viết tay; ✕ trả lại bộ lọc cũ | ✅ | 6.4 |
| Bộ lọc Làm phẳng (nắn thẳng bảng, xoá nếp gấp, giữ nội dung) + kết hợp bộ lọc + xoá / đánh dấu trên trang đã nắn | ✅ | 12.0 |
| Xóa thông minh (Bút, Hình chữ nhật, Thần kỳ, Xóa văn bản, Viết tay; hoàn tác / làm lại / so sánh; ✕ không đổi gì) | ✅ | 13.0 |
| Đánh dấu (Brush, Khảm, Thêm văn bản, hình mờ, Ký tên + kéo / co giãn / xoá mục; hoàn tác; cắt lại + xoay sau khi đánh dấu) | ✅ | 14.5 |
| Tiêu đề trang (dòng chữ lề trên + số trang, tự đánh lại khi xoá trang) + Cắt dán (ghép trang lên tờ A4) | ✅ | 8.0 |
| Thêm trang (một ảnh qua màn hình cắt, nhiều ảnh vào thẳng), chuyển trang, bộ lọc cho mọi trang, xoá trang | ✅ | 16.6 |
| Đổi tên, danh sách, tìm kiếm không dấu, tên dài / ký tự lạ, xoá tài liệu | ✅ | 14.7 |
| Quét (máy ảnh hệ thống), Hàng loạt (chụp tiếp nhiều trang), nhập nhiều ảnh một lúc | ✅ | 10.2 |
| Chạm đúp không mở trùng màn hình / hộp thoại, không xuất hai lần | ✅ | 20.2 |
| Tệp hỏng / không phải ảnh (báo rõ, không tạo tài liệu rỗng, không treo) | ✅ | 33.2 |
| Định dạng ảnh (PNG, WebP, BMP, GIF), hướng EXIF, nền trong suốt, JPEG xám / CMYK | ✅ | 27.2 |
| Ảnh lớn 12 MP và 24 MP (thu ảnh gốc về cỡ tối đa, ảnh kết quả không quá 3508, xuất được) | ✅ | 20.3 |
| Khôi phục tài liệu đang quét dở khi tải lại trang (ở màn hình cắt, ở trình chỉnh sửa) | ✅ | 10.9 |
| Cập nhật phiên bản ("Có bản cập nhật" → Tải lại; chưa bấm thì vẫn bản cũ; dữ liệu giữ nguyên; chỉ tải file đã đổi) | ✅ | 12.8 |
| Cập nhật từ bản đang đặt trên mạng lên bản này (tài liệu có xoá, đánh dấu, tiêu đề giữ nguyên; sửa tiếp, xuất, mở khi mất mạng) | ✅ | 10.3 |
| Cập nhật khi máy chủ còn phát file bản cũ (CDN chưa đổi hết): không bao giờ trộn hai bản, tự cập nhật được sau đó | ✅ | 1.4 |
| Nhận ảnh do ứng dụng khác chia sẻ tới (share target) + "Mở bằng" trên máy tính | ✅ | 12.0 |
| Giới thiệu & giấy phép, cài ứng dụng lên máy, giữ dữ liệu lâu dài; dùng bằng bàn phím (Tab / Enter / Esc) | ✅ | 8.7 |
| Trình duyệt hết chỗ lưu (hạn mức nhỏ): báo rõ, không mất tài liệu cũ, xoá bớt thì dùng tiếp được | ✅ | 0.0 |
| Kéo thả và dán ảnh vào trang chủ (máy tính) | ✅ | 9.1 |
| Hai thẻ cùng lúc: thẻ mở sau chờ; "Dùng ở đây" thì thẻ kia nhường; đóng thẻ đang chạy thì thẻ chờ tự chạy | ✅ | 4.0 |
| Xoay ngang / dọc và các cỡ màn hình (320 px, ngang, máy tính bảng, máy tính): bố cục không vỡ, thao tác vẫn đúng chỗ | ✅ | 31.9 |
| Phóng to trang (lăn chuột, chạm đúp, chụm / dang hai ngón tới 6 lần; giữ mức phóng khi đổi bộ lọc; vẽ đúng chỗ khi đang phóng) | ✅ | 8.0 |
| Nhấc tay ở chỗ khác điểm di chuyển cuối (bút xoá, khung chữ nhật, nét đánh dấu, kéo mục, chữ ký, góc cắt): không mất đoạn cuối | ✅ | 5.8 |
| Ngón thứ hai chạm giữa lúc kéo mục: mục trở về chỗ cũ, không thừa bước hoàn tác; khung ký không lẫn hai ngón, không bỏ điểm gộp | ✅ | 6.0 |
| Đóng ứng dụng giữa lúc nhập / thay / xoá trang: ảnh đã nhập không mất, file thừa được dọn | ✅ | 4.6 |
| Trình duyệt đóng kết nối kho dữ liệu giữa chừng: ứng dụng tự mở lại và dùng tiếp được | ✅ | 3.9 |
| Một tài liệu hỏng trong kho không làm mất cả danh sách | ✅ | 2.3 |
| Ảnh kết quả / ảnh nắn phẳng hỏng trong kho: dựng lại từ ảnh gốc, không để trang trắng, không xuất file hỏng | ✅ | 7.9 |
| Cắt dán: mỗi lúc chỉ giữ một ảnh trang trong bộ nhớ, lỗi / đóng giữa chừng không để lại tài liệu dở | ✅ | 10.5 |
| Ảnh có hướng chụp EXIF 2-8, kể cả các hướng lật gương: vào ứng dụng đúng chiều | ✅ | 2.3 |
| Thả file ra ngoài trang chủ không làm trình duyệt mở file thay ứng dụng; ảnh tới giữa lượt nhập khác thì báo | ✅ | 4.4 |
| Cắt lại không lưu được (hết chỗ): nét xoá không bị dời hai lần, bấm Hủy vẫn giữ vùng cắt cũ | ✅ | 4.3 |
| Lõi xử lý ảnh chết giữa lúc Xóa thông minh: các nét đã xoá còn nguyên, xoá tiếp / hoàn tác / so sánh được | ✅ | 4.5 |
| Ký tên khi máy nằm ngang rồi xoay lại dọc (và ngược lại): chữ ký còn đủ, không bị cắt | ✅ | 4.9 |
| Khung ký tên trên máy chậm: bấm Lưu hai lần chỉ thêm một chữ ký; không xoá được chữ ký mẫu thì báo | ✅ | 8.8 |
| Tài liệu 150 trang: mở, cuộn, sửa trang cuối, lưu PDF đủ trang, xoá sạch file | ✅ | 6.7 |
| Tải lại / đóng băng trang giữa lúc chuyển Word: tài liệu còn nguyên, không kẹt hộp thoại, làm lại được | ✅ | 4.2 |
| Mở đóng lặp lại các màn hình: không giữ dần ảnh, địa chỉ ảnh, worker | ✅ | 37.0 |
| Chuyển sang thẻ khác giữa lúc nhập nhiều ảnh: việc nhập vẫn chạy tới hết | ✅ | 3.8 |
| Phóng trang bằng hai ngón rồi chạm thêm ngón thứ ba, nhấc một ngón: mức phóng không nhảy | ✅ | 2.1 |
| Tên file tải về: tiêu đề rất dài, có biểu tượng cảm xúc, toàn ký tự cấm | ✅ | 0.4 |
| Lõi xuất file chết giữa lúc chuyển Word nhiều trang: không lưu file thiếu trang mà báo đã xong | ✅ | 22.2 |
| Bộ nhận dạng chữ chết giữa lúc chuyển Word: không chờ mãi, trang sau vẫn có chữ | ✅ | 6.5 |
| Bộ nhận dạng chữ báo lỗi ở một trang: không làm trang sau mất chữ | ✅ | 6.5 |
| Xóa thông minh đóng lại khi ảnh còn đang nạp, mở ngay trên trang khác: không lẫn ảnh của trang trước | ✅ | 5.6 |
| Ảnh rất dài, rất rộng, 16 bit, 48 triệu điểm, HEIC: nhập và dựng được hoặc báo rõ, không treo | ✅ | 11.9 |
| Kho từ chối ghi khi đổi tên / xoá tài liệu: báo rõ, tên cũ còn nguyên, sửa tiếp vẫn lưu được | ✅ | 9.2 |
| Kho từ chối ghi khi đặt tiêu đề trang / chụp lại / xoá trang: báo rõ, trang cũ còn nguyên, làm lại vẫn lưu được | ✅ | 11.6 |
| Cú chạm thứ hai của lần chạm đúp quanh hộp thoại: không rơi xuống trang bên dưới, không bấm vào hộp thoại vừa hiện dù máy bận | ✅ | 10.4 |
| Xóa thông minh, Đánh dấu: chưa sửa gì thì ✕ / Quay lại ra ngay; đã sửa thì hỏi trước, "Ở lại" giữ nguyên, "Bỏ thay đổi" không đổi trang | ✅ | 12.1 |
| Trợ năng: mọi nút có tên để đọc, chữ đủ tương phản ở các màn hình và hộp thoại | ✅ | 8.0 |
| Bấm ngẫu nhiên khắp ứng dụng (hạt giống cố định): không lỗi, không kẹt hộp thoại, không mất / thừa file | ✅ | 29.6 |
| Không gửi gì ra ngoài (mọi yêu cầu chỉ tới máy chủ của ứng dụng) | ✅ | 0.0 |

Ghi chú:
- Lưu sẵn ngoại tuyến: 50 file, 5.77 MB (lõi nhận dạng chữ có SIMD)
- Tìm mép doc_1_wood.jpg: lệch lớn nhất 0.06% đường chéo
- Tìm mép doc_4_beige.jpg: lệch lớn nhất 0.06% đường chéo
- Tìm mép doc_5_blue.jpg: lệch lớn nhất 0.06% đường chéo
- PDF 2 trang 233607 byte; ảnh 804x1137, 711x1006
- Word (2 trang, webkit): 139 dòng chữ, 2 bảng (lớn nhất 13 x 5), 3 hình, khớp 12/12 cụm từ mẫu (bỏ dấu), 36/40 lần đúng cả dấu; 258 từ + 162 từ nhận dạng lại, 7.5 s
- Word hoá đơn (webkit): bảng 12 x 6, 1 hình, chữ viết tay trong ô 14/14 (heo, cai, tho, phan, chao, 25.000, 50.000, 10.000, 20.000, 40.000, 80.000, 30.000, 60.000, 210.000); 52 từ + 56 từ nhận dạng lại
- Word trang lớn (2480 x 3508, webkit): bảng 25 x 5; từ có dấu đúng trong file Word 203/217; 7.6 s
- Word trang lệch 11 độ (webkit): 156 từ + 5 từ nhận dạng lại, 72 dòng chữ, bảng lớn nhất 13 x 5, khớp 12/12 cụm từ mẫu
- Làm phẳng (webkit): hàng kẻ thẳng 0 -> 27, nếp gấp trên giấy trắng 0.0190 -> 0.0000, con dấu đỏ 0.165 -> 0.147, chữ ký xanh 0.0591 -> 0.0326, chữ trong bảng 0.0821 -> 0.0462
- Nhập 6 ảnh (webkit): 2.5 s; lệch mép lớn nhất 0.06% đường chéo
- Nhập truncated.jpg (webkit): nhận, ảnh kết quả 1196 x 1040
- Nhập tiny.png (webkit): nhận, ảnh kết quả 16 x 23
- Lệch mép theo định dạng (webkit): exif6.jpg 0.06%, exif3.jpg 0.06%, exif8.jpg 0.06%, page.png 0.06%, page.webp 0.06%, page.bmp 0.06%, page.gif 0.06%, gray.jpg 0.06%, cmyk.jpg 0.06%
- Ảnh lớn (webkit): 12 MP nhập + xử lý 3.4 s, ảnh kết quả 2010 x 2843; 24 MP 3.5 s, ảnh gốc 2731 x 4096, ảnh kết quả 1829 x 3021
- Cập nhật từ bản đang đặt trên mạng f34546a3a9: tài liệu giữ nguyên
- Hết chỗ lưu: chỉ thử trên Chromium (cần lệnh đặt hạn mức lưu trữ của trình duyệt).
- Chụm / dang hai ngón: chỉ thử trên Chromium (cần giả lập cảm ứng nhiều ngón)
- đã tạo 56 ảnh / địa chỉ ảnh
- thẻ ẩn: nhập 4 ảnh trong 2.0 s, giữ lại 5 khung hình
- thông báo: Lỗi lưu file Word: lõi xử lý ảnh bị dừng giữa chừng — hãy thử lại
- thông báo: Đã lưu file Word — 1 trang không nhận dạng được chữ, giữ dạng ảnh
- thông báo: Đã lưu file Word — 1 trang không nhận dạng được chữ, giữ dạng ảnh
- lệch ngoài khung 0.00
- ảnh dài 600 x 12000: 1114 ms, kết quả 176x3508, độ sáng 169-255
- ảnh rộng 12000 x 600: 1124 ms, kết quả 3508x176, độ sáng 128-255
- xám 16 bit: 1497 ms, kết quả 1200x1600, độ sáng 159-255
- màu 16 bit: 1381 ms, kết quả 1200x1600, độ sáng 159-255
- 48 triệu điểm: 3099 ms, kết quả 1415x1000, độ sáng 72-255
- HEIC: 1 ảnh không đọc được
- Trình duyệt đổi tên 34 file tải về (dấu cách thành "_"); bộ kiểm thử so theo tên ứng dụng yêu cầu

## Nút Quay lại thật của trình duyệt — webkit

**10/10 kịch bản đạt** — webkit 26.6, nút Quay lại trên thanh công cụ ở (20, 18)

- ✅ Sửa rồi Quay lại hai lần: về màn hình tài liệu, rồi về trang chủ — không văng khỏi ứng dụng (5.2 giây)
- ✅ Bản quét mới: Quay lại hỏi "Bỏ tài liệu này?", Quay lại lần nữa đóng câu hỏi, bấm "Bỏ" về trang chủ (6.7 giây)
- ✅ Xóa thông minh đã sửa: Quay lại hỏi "Bỏ các thay đổi?", Quay lại lần nữa đóng câu hỏi, bấm "Bỏ thay đổi" về màn hình chỉnh sửa (8.5 giây)
- ✅ Hộp thoại "Thêm trang": Quay lại đóng hộp thoại, Quay lại lần nữa về trang chủ (4.8 giây)
- ✅ Bảng bộ lọc: Quay lại đóng bảng, lần hai về tài liệu, lần ba về trang chủ (6.1 giây)
- ✅ Đang chuyển sang Word: Quay lại = Huỷ, vẫn ở màn hình tài liệu; lần nữa về trang chủ (5.3 giây)
- ✅ Chọn ảnh chậm (bộ chọn ảnh mở hơn 10 giây) rồi làm tiếp tới màn hình tài liệu: Quay lại về trang chủ (15.4 giây)
- ✅ Chọn ảnh chậm rồi bấm Quay lại ngay ở màn hình cắt trang, chưa chạm gì: đóng màn hình cắt, không rời ứng dụng (14.2 giây)
- ✅ WebKit, ứng dụng là trang đầu tiên của thẻ (như mở từ màn hình chính): chọn ảnh chậm, Quay lại ngay ở màn hình cắt trang — đóng màn hình cắt, không rời ứng dụng (14.3 giây)
  - ghi nhận: lịch sử của thẻ: {"have":0,"want":0,"reserved":0,"fwdMax":1,"userNav":true,"pushAllowed":false,"freshOnly":true,"rootFirst":true}
- ✅ WebKit, ứng dụng là trang đầu tiên của thẻ: chọn ảnh chậm rồi làm tiếp tới màn hình tài liệu, Sửa, Quay lại ba lần về trang chủ (18.6 giây)
  - ghi nhận: lịch sử của thẻ: {"have":0,"want":0,"reserved":0,"fwdMax":2,"userNav":true,"pushAllowed":false,"freshOnly":true,"rootFirst":true}
