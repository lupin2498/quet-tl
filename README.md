# Quét Tài Liệu

Ứng dụng quét giấy tờ kiểu CamScanner cho **Android**, **iOS** và **web (PWA)**: tự tìm mép trang, kéo tay cầm chỉnh vùng cắt,
nắn thẳng theo đúng khổ giấy (A4/Letter), làm rõ chữ, xuất PDF/JPG. Từ bản 1.3 có thêm phần làm đẹp trang và chỉnh sửa:
bộ lọc Thần kỳ (gỡ ngón tay giữ giấy, khử bóng), Khử nhiễu, Không bóng, Ko viết tay; Xóa thông minh; Đánh dấu (ký tên,
thêm văn bản, brush, khảm, hình mờ); Tiêu đề trang; Cắt dán nhiều trang lên một tờ A4. Bản 1.4 thêm bộ lọc **Làm phẳng**
cho giấy mấp mô / gấp nếp / nhàu: nắn thẳng lại dòng chữ và đường kẻ bảng bị uốn lượn, chỉ giữ nội dung + bảng biểu, xoá bóng mờ
nếp gấp, vết tay, ngón tay giữ giấy. Bản 1.5 thêm **Chuyển sang Word (.docx)**: nhận dạng chữ ngay trên máy (không cần mạng)
rồi dựng lại trang đúng bố cục — chữ đúng vị trí và cỡ, bảng kẻ thành bảng Word, con dấu / chữ ký giữ dạng hình — và
**phóng to bằng hai ngón** (tới 6 lần, kéo để xem, chạm đúp) trong trình chỉnh sửa, kể cả khi đang chọn bộ lọc. Bản 1.6
nâng cấp Chuyển sang Word: bảng kẻ màu (hoá đơn in đỏ), đường kẻ hơi cong / mép giấy quăn, chữ viết tay đè lên đường kẻ
vẫn thành **bảng Word thật đúng số hàng / cột**; phần chữ (cả chữ viết tay) mà lượt nhận dạng đầu bỏ sót được **nhận dạng
lại** trên ảnh chỉ còn phần mực đó rồi **điền chữ vào đúng ô** — ô bảng không còn chứa ảnh; dòng chấm của biểu mẫu thành
chữ "......"; chỉ logo / con dấu / chữ ký lớn giữ dạng hình. Bản 1.7 sửa **Làm phẳng** cho trang chụp nghiêng / cong có
vùng in mờ (bản trước làm mất dấu thanh, chữ nhạt và biến đường kẻ bảng thành nét đứt — bộ nhận dạng chữ đọc sai dấu theo):
giờ trang được nắn thẳng trước rồi làm rõ theo tông **Thần kỳ** (giữ mọi nét, đường kẻ liền) — kể cả **chữ in mờ đều, chữ
bút chì, gạch chân mảnh của biểu mẫu** mà bản trước xoá mất — và chỉ xoá những gì nhận ra là vết bẩn: vệt nếp gấp, dòng kẻ in
sẵn của giấy vở, bóng đổ, vân tay, đốm chỗ hai vệt nếp gấp cắt nhau trên giấy nhàu (hạn chế: chữ in mờ nằm ngay trên một vệt
nếp gấp mất phần bị vệt đè; nét bút chì chéo dài như gạch bỏ / mũi tên bị coi là vệt nếp gấp); và cho phép **kết hợp nhiều bộ lọc** trên một ảnh (bật "Kết hợp nhiều bộ lọc" trong bảng lọc rồi chạm để thêm / bớt,
vd. Làm phẳng + Thần kỳ, Làm phẳng + Đen trắng — áp theo thứ tự cố định: xoá nét bút / khử nhiễu / nắn phẳng trước, tông
màu sau). Chuyển sang Word ở bản 1.7 bớt sai chính tả: chữ nhận dạng được **sửa chính tả tiếng Việt** trước khi dàn trang
(dấu thanh / dấu mũ đọc sai, đ thành d, I / l lẫn nhau...; tên riêng, địa danh ngoài từ điển như Đắk Lắk, Bắc Kạn, Krông
Pắc và văn bản không dấu được giữ nguyên), và trang chụp độ phân giải cao được nhận dạng trên **ảnh đầy
đủ** thay vì ảnh thu nhỏ (chữ nhỏ đủ lớn cho bộ nhận dạng). Bản 1.7.1 là bản sửa lỗi của đợt kiểm thử toàn diện 01/2027
trên cả ba nền tảng: không mất trang, chữ ký hay nét vẽ khi máy hết chỗ, khi ứng dụng bị đóng hoặc xuống nền giữa chừng;
vùng cắt tự động không còn cắt mất chữ ở trang kín khung; vệt nếp gấp chạy qua chữ được xoá mà chữ còn nguyên; file Word
đúng cỡ chữ, đậm, nghiêng, gạch chân ở từ ngắn, con số và biểu mẫu để điền.

- Android: thư mục [`android/`](android/) — xem [android/README.md](android/README.md).
- iOS: thư mục [`ios/`](ios/) — Swift/UIKit, iOS 15+. Bộ tìm mép `DocDetector.swift` là bản port từ Java
  (dùng chung thuật toán với Android), Vision làm dự phòng; dự án Xcode sinh bằng XcodeGen (`ios/project.yml`).
- Web (PWA): thư mục [`web/`](web/) — bản chạy trên trình duyệt, cài được lên màn hình chính và dùng ngoại tuyến; dùng
  chung lõi thuật toán Java với bản Android (biên dịch sang JavaScript, kết quả trùng từng điểm ảnh), nhận dạng chữ bằng
  Tesseract chạy trên máy. Xem [web/README.md](web/README.md).
- Kiểm thử tự động: [`tests/`](tests/), [`web/tests/`](web/tests/) và GitHub Actions (`.github/workflows/`).

## Dữ liệu bên thứ ba
Bộ sửa chính tả chữ nhận dạng của tính năng Chuyển sang Word dùng file dữ liệu `vispell.txt` (âm tiết tiếng Việt + chi
phí theo tần suất + cặp âm tiết của từ ghép; có trong bộ cài Android, iOS và bản web), sinh bằng
`tests/tools/gen_viet_spell.py`.

**Giấy phép của `vispell.txt`: [Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)](https://creativecommons.org/licenses/by-sa/4.0/)**
— được sao chép, phân phối lại, sửa đổi cho mọi mục đích với điều kiện ghi nguồn như dưới đây, nêu rõ phần đã thay đổi và
phân phối bản đã sửa theo cùng giấy phép; dữ liệu được cung cấp nguyên trạng, không kèm bảo đảm nào. Giấy phép này áp dụng
cho file dữ liệu đó. File là bản **đã biến đổi** của:
- [wordfreq](https://github.com/rspeer/wordfreq) 3.1.1, Copyright 2022 Robyn Speer — danh sách tần suất từ tiếng Việt
  `small_vi` (dữ liệu CC BY-SA 4.0, mã Apache-2.0); theo tài liệu của wordfreq, phần tiếng Việt tổng hợp từ
  [Wikipedia](https://www.wikipedia.org), phụ đề [OPUS OpenSubtitles 2018](http://opus.nlpl.eu/OpenSubtitles.php) (nguồn
  gốc: [OpenSubtitles](http://www.opensubtitles.org/)) và văn bản web OSCAR. Đã thay đổi: chỉ giữ từ là một âm tiết hợp
  chính tả, cộng tần suất các cách viết của cùng một âm tiết, đổi thành chi phí nguyên, lọc âm tiết quá hiếm;
- [underthesea](https://github.com/undertheseanlp/underthesea) 9.5.0 — danh sách từ `Viet74K.txt`
  ([Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0));
- [pyvi](https://github.com/trungtv/pyvi) 0.1.1, Copyright (c) 2016 Viet-Trung Tran — danh sách từ `words.txt` (MIT);
  từ hai danh sách này chỉ lấy âm tiết và cặp âm tiết của từ ghép hai âm tiết;
- hunspell-vi (`vi_VN.dic`, GPL-2) chỉ dùng làm phép lọc (âm tiết chỉ gặp một lần trong hai danh sách từ và không có ở
  wordfreq được giữ khi hunspell-vi cũng có — 244 / 7 096 âm tiết), không chép âm tiết nào từ đó.

Ghi chú nguồn + giấy phép đầy đủ (kèm nguyên văn giấy phép MIT của pyvi) nằm ngay ở đầu file `vispell.txt` nên đi theo
các bộ cài; mỗi bản phát hành kèm thêm file `QuetTaiLieu-<phiên-bản>-GIAY-PHEP.txt` (do `tests/tools/make_release.sh`
xuất từ chính ghi chú đó).

Bản web đóng kèm thêm bộ nhận dạng chữ Tesseract.js (Apache 2.0, cùng các thư viện biên dịch trong nó) và phần thư viện
chạy của TeaVM (Apache 2.0): danh sách + nguyên văn giấy phép ở [`web/licenses/`](web/licenses/), bước dựng ghép cùng ghi
chú của `vispell.txt` thành file giấy phép đi theo bản web (trong ứng dụng: ⋮ → Giới thiệu & giấy phép; trong file bộ
cài: `GIAY-PHEP.txt`).

## Cài đặt
- **Android**: cài file APK (Android 7.0+).
- **iOS**: file IPA chưa ký — cài bằng Sideloadly/AltStore (Apple ID cá nhân), eSign/Scarlet hoặc TrollStore.
- **Web (PWA)**: mở <https://lupin2498.github.io/quet-tl/> bằng trình duyệt rồi chọn "Cài đặt ứng dụng" / "Thêm vào Màn
  hình chính". Tự đặt ở nơi khác: giải nén `QuetTaiLieu-<phiên-bản>-pwa.zip`, đưa thư mục `app/` lên một nơi phát trang
  tĩnh qua HTTPS (chi tiết: `HUONG-DAN.txt` trong file zip).
