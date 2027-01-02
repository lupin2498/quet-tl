# Kết quả kiểm thử bản web (PWA)

Trình duyệt: firefox 155.0 — bản 1.7.1 (9762001220)

**71/71 bước đạt**

| Bước | Kết quả | Giây |
|---|---|---|
| Mở ứng dụng (trang chủ, manifest, biểu tượng, chính sách nội dung) | ✅ | 1.7 |
| Lưu sẵn để dùng ngoại tuyến (service worker) + mở lại khi máy chủ tắt hẳn | ✅ | 10.9 |
| Mất mạng ở đúng địa chỉ đang thử (cả khi đặt ở thư mục con, sau CDN): mở lại, quét, xuất PDF | ✅ | 3.0 |
| Nhập ảnh doc_1_wood.jpg (tự tìm mép so với toạ độ thật, nắn phẳng) | ✅ | 2.0 |
| Nhập ảnh doc_4_beige.jpg (tự tìm mép so với toạ độ thật, nắn phẳng) | ✅ | 1.9 |
| Nhập ảnh doc_5_blue.jpg (tự tìm mép so với toạ độ thật, nắn phẳng) | ✅ | 3.2 |
| Chỉnh vùng cắt bằng tay (kéo góc / cạnh, kính lúp, tắt bật "Tự động cắt") | ✅ | 4.0 |
| Bỏ ảnh ở màn hình cắt / bỏ tài liệu mới ở màn hình chỉnh sửa | ✅ | 3.7 |
| Công cụ chỉnh sửa (lọc, kết hợp bộ lọc, xoay, so sánh, cắt lại) | ✅ | 8.5 |
| Lưu tài liệu (✓) + nút Quay lại của trình duyệt qua từng màn hình | ✅ | 14.3 |
| Lưu PDF + Lưu ảnh vào máy (kiểm file, khổ giấy, chạm đúp không lưu hai lần) | ✅ | 12.7 |
| Chia sẻ PDF / JPG / Word (bảng chia sẻ, bị từ chối, không hỗ trợ; iPhone lưu qua bảng chia sẻ) | ✅ | 25.5 |
| Chuyển sang Word (2 trang có bảng: nhận dạng chữ trên máy, bảng Word, nút Huỷ) | ✅ | 17.1 |
| Chuyển sang Word hoá đơn kẻ đỏ có chữ viết tay (bảng đúng lưới, không ảnh thay cho bảng) | ✅ | 7.1 |
| Chuyển sang Word trang lớn (ảnh 3000 x 4000: nhận dạng trên ảnh trang đầy đủ, bảng 25 x 5) | ✅ | 13.1 |
| Chuyển sang Word trang chụp lệch 11 độ (trang được nắn thẳng trước khi nhận dạng: có chữ, có bảng) | ✅ | 14.7 |
| Chuyển sang Word khi máy không chạy được bộ nhận dạng chữ (trang vào Word dạng ảnh, có báo) | ✅ | 3.2 |
| Lời nhắc ngón tay → Gỡ bỏ (Thần kỳ); Khử nhiễu, Không bóng, Ko viết tay; ✕ trả lại bộ lọc cũ | ✅ | 6.6 |
| Bộ lọc Làm phẳng (nắn thẳng bảng, xoá nếp gấp, giữ nội dung) + kết hợp bộ lọc + xoá / đánh dấu trên trang đã nắn | ✅ | 16.7 |
| Xóa thông minh (Bút, Hình chữ nhật, Thần kỳ, Xóa văn bản, Viết tay; hoàn tác / làm lại / so sánh; ✕ không đổi gì) | ✅ | 18.3 |
| Đánh dấu (Brush, Khảm, Thêm văn bản, hình mờ, Ký tên + kéo / co giãn / xoá mục; hoàn tác; cắt lại + xoay sau khi đánh dấu) | ✅ | 13.8 |
| Tiêu đề trang (dòng chữ lề trên + số trang, tự đánh lại khi xoá trang) + Cắt dán (ghép trang lên tờ A4) | ✅ | 6.8 |
| Thêm trang (một ảnh qua màn hình cắt, nhiều ảnh vào thẳng), chuyển trang, bộ lọc cho mọi trang, xoá trang | ✅ | 17.2 |
| Đổi tên, danh sách, tìm kiếm không dấu, tên dài / ký tự lạ, xoá tài liệu | ✅ | 15.0 |
| Quét (máy ảnh hệ thống), Hàng loạt (chụp tiếp nhiều trang), nhập nhiều ảnh một lúc | ✅ | 10.2 |
| Chạm đúp không mở trùng màn hình / hộp thoại, không xuất hai lần | ✅ | 20.6 |
| Tệp hỏng / không phải ảnh (báo rõ, không tạo tài liệu rỗng, không treo) | ✅ | 33.8 |
| Định dạng ảnh (PNG, WebP, BMP, GIF), hướng EXIF, nền trong suốt, JPEG xám / CMYK | ✅ | 27.0 |
| Ảnh lớn 12 MP và 24 MP (thu ảnh gốc về cỡ tối đa, ảnh kết quả không quá 3508, xuất được) | ✅ | 20.2 |
| Khôi phục tài liệu đang quét dở khi tải lại trang (ở màn hình cắt, ở trình chỉnh sửa) | ✅ | 11.7 |
| Cập nhật phiên bản ("Có bản cập nhật" → Tải lại; chưa bấm thì vẫn bản cũ; dữ liệu giữ nguyên; chỉ tải file đã đổi) | ✅ | 14.3 |
| Cập nhật từ bản đang đặt trên mạng lên bản này (tài liệu có xoá, đánh dấu, tiêu đề giữ nguyên; sửa tiếp, xuất, mở khi mất mạng) | ✅ | 11.7 |
| Cập nhật khi máy chủ còn phát file bản cũ (CDN chưa đổi hết): không bao giờ trộn hai bản, tự cập nhật được sau đó | ✅ | 4.5 |
| Nhận ảnh do ứng dụng khác chia sẻ tới (share target) + "Mở bằng" trên máy tính | ✅ | 12.6 |
| Giới thiệu & giấy phép, cài ứng dụng lên máy, giữ dữ liệu lâu dài; dùng bằng bàn phím (Tab / Enter / Esc) | ✅ | 8.8 |
| Trình duyệt hết chỗ lưu (hạn mức nhỏ): báo rõ, không mất tài liệu cũ, xoá bớt thì dùng tiếp được | ✅ | 0.0 |
| Kéo thả và dán ảnh vào trang chủ (máy tính) | ✅ | 6.9 |
| Hai thẻ cùng lúc: thẻ mở sau chờ; "Dùng ở đây" thì thẻ kia nhường; đóng thẻ đang chạy thì thẻ chờ tự chạy | ✅ | 4.1 |
| Xoay ngang / dọc và các cỡ màn hình (320 px, ngang, máy tính bảng, máy tính): bố cục không vỡ, thao tác vẫn đúng chỗ | ✅ | 33.0 |
| Phóng to trang (lăn chuột, chạm đúp, chụm / dang hai ngón tới 6 lần; giữ mức phóng khi đổi bộ lọc; vẽ đúng chỗ khi đang phóng) | ✅ | 8.5 |
| Nhấc tay ở chỗ khác điểm di chuyển cuối (bút xoá, khung chữ nhật, nét đánh dấu, kéo mục, chữ ký, góc cắt): không mất đoạn cuối | ✅ | 5.8 |
| Ngón thứ hai chạm giữa lúc kéo mục: mục trở về chỗ cũ, không thừa bước hoàn tác; khung ký không lẫn hai ngón, không bỏ điểm gộp | ✅ | 5.8 |
| Đóng ứng dụng giữa lúc nhập / thay / xoá trang: ảnh đã nhập không mất, file thừa được dọn | ✅ | 5.1 |
| Trình duyệt đóng kết nối kho dữ liệu giữa chừng: ứng dụng tự mở lại và dùng tiếp được | ✅ | 4.0 |
| Một tài liệu hỏng trong kho không làm mất cả danh sách | ✅ | 2.3 |
| Ảnh kết quả / ảnh nắn phẳng hỏng trong kho: dựng lại từ ảnh gốc, không để trang trắng, không xuất file hỏng | ✅ | 7.8 |
| Cắt dán: mỗi lúc chỉ giữ một ảnh trang trong bộ nhớ, lỗi / đóng giữa chừng không để lại tài liệu dở | ✅ | 8.8 |
| Ảnh có hướng chụp EXIF 2-8, kể cả các hướng lật gương: vào ứng dụng đúng chiều | ✅ | 1.9 |
| Thả file ra ngoài trang chủ không làm trình duyệt mở file thay ứng dụng; ảnh tới giữa lượt nhập khác thì báo | ✅ | 4.3 |
| Cắt lại không lưu được (hết chỗ): nét xoá không bị dời hai lần, bấm Hủy vẫn giữ vùng cắt cũ | ✅ | 4.5 |
| Lõi xử lý ảnh chết giữa lúc Xóa thông minh: các nét đã xoá còn nguyên, xoá tiếp / hoàn tác / so sánh được | ✅ | 4.4 |
| Ký tên khi máy nằm ngang rồi xoay lại dọc (và ngược lại): chữ ký còn đủ, không bị cắt | ✅ | 4.6 |
| Khung ký tên trên máy chậm: bấm Lưu hai lần chỉ thêm một chữ ký; không xoá được chữ ký mẫu thì báo | ✅ | 8.8 |
| Tài liệu 150 trang: mở, cuộn, sửa trang cuối, lưu PDF đủ trang, xoá sạch file | ✅ | 8.8 |
| Tải lại / đóng băng trang giữa lúc chuyển Word: tài liệu còn nguyên, không kẹt hộp thoại, làm lại được | ✅ | 4.2 |
| Mở đóng lặp lại các màn hình: không giữ dần ảnh, địa chỉ ảnh, worker | ✅ | 36.3 |
| Chuyển sang thẻ khác giữa lúc nhập nhiều ảnh: việc nhập vẫn chạy tới hết | ✅ | 4.2 |
| Phóng trang bằng hai ngón rồi chạm thêm ngón thứ ba, nhấc một ngón: mức phóng không nhảy | ✅ | 2.1 |
| Tên file tải về: tiêu đề rất dài, có biểu tượng cảm xúc, toàn ký tự cấm | ✅ | 0.5 |
| Lõi xuất file chết giữa lúc chuyển Word nhiều trang: không lưu file thiếu trang mà báo đã xong | ✅ | 26.3 |
| Bộ nhận dạng chữ chết giữa lúc chuyển Word: không chờ mãi, trang sau vẫn có chữ | ✅ | 6.6 |
| Bộ nhận dạng chữ báo lỗi ở một trang: không làm trang sau mất chữ | ✅ | 6.6 |
| Xóa thông minh đóng lại khi ảnh còn đang nạp, mở ngay trên trang khác: không lẫn ảnh của trang trước | ✅ | 5.6 |
| Ảnh rất dài, rất rộng, 16 bit, 48 triệu điểm, HEIC: nhập và dựng được hoặc báo rõ, không treo | ✅ | 10.8 |
| Kho từ chối ghi khi đổi tên / xoá tài liệu: báo rõ, tên cũ còn nguyên, sửa tiếp vẫn lưu được | ✅ | 9.6 |
| Kho từ chối ghi khi đặt tiêu đề trang / chụp lại / xoá trang: báo rõ, trang cũ còn nguyên, làm lại vẫn lưu được | ✅ | 11.6 |
| Cú chạm thứ hai của lần chạm đúp quanh hộp thoại: không rơi xuống trang bên dưới, không bấm vào hộp thoại vừa hiện dù máy bận | ✅ | 11.3 |
| Xóa thông minh, Đánh dấu: chưa sửa gì thì ✕ / Quay lại ra ngay; đã sửa thì hỏi trước, "Ở lại" giữ nguyên, "Bỏ thay đổi" không đổi trang | ✅ | 12.5 |
| Trợ năng: mọi nút có tên để đọc, chữ đủ tương phản ở các màn hình và hộp thoại | ✅ | 7.8 |
| Bấm ngẫu nhiên khắp ứng dụng (hạt giống cố định): không lỗi, không kẹt hộp thoại, không mất / thừa file | ✅ | 32.5 |
| Không gửi gì ra ngoài (mọi yêu cầu chỉ tới máy chủ của ứng dụng) | ✅ | 0.0 |

Ghi chú:
- Lưu sẵn ngoại tuyến: 50 file, 5.77 MB (lõi nhận dạng chữ có SIMD)
- Tìm mép doc_1_wood.jpg: lệch lớn nhất 0.06% đường chéo
- Tìm mép doc_4_beige.jpg: lệch lớn nhất 0.05% đường chéo
- Tìm mép doc_5_blue.jpg: lệch lớn nhất 0.06% đường chéo
- PDF 2 trang 276904 byte; ảnh 804x1137, 711x1006
- Word (2 trang, firefox): 143 dòng chữ, 2 bảng (lớn nhất 13 x 5), 3 hình, khớp 12/12 cụm từ mẫu (bỏ dấu), 34/40 lần đúng cả dấu; 269 từ + 164 từ nhận dạng lại, 9.3 s
- Word hoá đơn (firefox): bảng 12 x 6, 2 hình, chữ viết tay trong ô 13/14 (heo, cai, phan, chao, 25.000, 50.000, 10.000, 20.000, 40.000, 80.000, 30.000, 60.000, 210.000); 49 từ + 54 từ nhận dạng lại
- Word trang lớn (2480 x 3508, firefox): bảng 25 x 5; từ có dấu đúng trong file Word 204/217; 8.8 s
- Word trang lệch 11 độ (firefox): 156 từ + 5 từ nhận dạng lại, 72 dòng chữ, bảng lớn nhất 13 x 5, khớp 12/12 cụm từ mẫu
- Làm phẳng (firefox): hàng kẻ thẳng 0 -> 27, nếp gấp trên giấy trắng 0.0188 -> 0.0000, con dấu đỏ 0.168 -> 0.166, chữ ký xanh 0.0595 -> 0.0513, chữ trong bảng 0.0820 -> 0.0466
- Nhập 6 ảnh (firefox): 2.5 s; lệch mép lớn nhất 0.06% đường chéo
- Nhập truncated.jpg (firefox): nhận, ảnh kết quả 1196 x 1040
- Nhập tiny.png (firefox): nhận, ảnh kết quả 16 x 23
- Lệch mép theo định dạng (firefox): exif6.jpg 0.06%, exif3.jpg 0.06%, exif8.jpg 0.06%, page.png 0.05%, page.webp 0.05%, page.bmp 0.05%, page.gif 0.05%, gray.jpg 0.06%, cmyk.jpg 0.06%
- Ảnh lớn (firefox): 12 MP nhập + xử lý 2.4 s, ảnh kết quả 2010 x 2843; 24 MP 2.4 s, ảnh gốc 2731 x 4096, ảnh kết quả 1829 x 3021
- Cập nhật từ bản đang đặt trên mạng f34546a3a9: tài liệu giữ nguyên
- Hết chỗ lưu: chỉ thử trên Chromium (cần lệnh đặt hạn mức lưu trữ của trình duyệt).
- Dán ảnh: trình duyệt firefox không cho tạo sự kiện dán có dữ liệu — không thử
- Chụm / dang hai ngón: chỉ thử trên Chromium (cần giả lập cảm ứng nhiều ngón)
- đã tạo 56 ảnh / địa chỉ ảnh
- thẻ ẩn: nhập 4 ảnh trong 1.8 s, giữ lại 5 khung hình
- thông báo: Lỗi lưu file Word: lõi xử lý ảnh bị dừng giữa chừng — hãy thử lại
- thông báo: Đã lưu file Word — 1 trang không nhận dạng được chữ, giữ dạng ảnh
- thông báo: Đã lưu file Word — 1 trang không nhận dạng được chữ, giữ dạng ảnh
- lệch ngoài khung 0.00
- ảnh dài 600 x 12000: 1136 ms, kết quả 176x3508, độ sáng 169-255
- ảnh rộng 12000 x 600: 1045 ms, kết quả 3508x176, độ sáng 128-255
- xám 16 bit: 1328 ms, kết quả 1200x1600, độ sáng 159-255
- màu 16 bit: 1393 ms, kết quả 1200x1600, độ sáng 159-255
- 48 triệu điểm: 1847 ms, kết quả 1706x768, độ sáng 15-255
- HEIC: 1 ảnh không đọc được

## Nút Quay lại thật của trình duyệt — firefox

**8/8 kịch bản đạt** — firefox 155.0, nút Quay lại trên thanh công cụ ở (24, 64)

- ✅ Sửa rồi Quay lại hai lần: về màn hình tài liệu, rồi về trang chủ — không văng khỏi ứng dụng (5.0 giây)
- ✅ Bản quét mới: Quay lại hỏi "Bỏ tài liệu này?", Quay lại lần nữa đóng câu hỏi, bấm "Bỏ" về trang chủ (6.4 giây)
- ✅ Xóa thông minh đã sửa: Quay lại hỏi "Bỏ các thay đổi?", Quay lại lần nữa đóng câu hỏi, bấm "Bỏ thay đổi" về màn hình chỉnh sửa (8.4 giây)
- ✅ Hộp thoại "Thêm trang": Quay lại đóng hộp thoại, Quay lại lần nữa về trang chủ (4.8 giây)
- ✅ Bảng bộ lọc: Quay lại đóng bảng, lần hai về tài liệu, lần ba về trang chủ (6.0 giây)
- ✅ Đang chuyển sang Word: Quay lại = Huỷ, vẫn ở màn hình tài liệu; lần nữa về trang chủ (5.2 giây)
- ✅ Chọn ảnh chậm (bộ chọn ảnh mở hơn 10 giây) rồi làm tiếp tới màn hình tài liệu: Quay lại về trang chủ (15.3 giây)
- ✅ Chọn ảnh chậm rồi bấm Quay lại ngay ở màn hình cắt trang, chưa chạm gì: đóng màn hình cắt, không rời ứng dụng (14.2 giây)
