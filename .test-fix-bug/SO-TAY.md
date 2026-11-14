# Sổ tay kiểm thử: quet-tl
<!-- Agent test-fix-bug tự cập nhật sau mỗi lần chạy. -->
## Lệnh và môi trường
- Lệnh build / test / đối chiếu Java ↔ Swift / fuzz: mục "Lệnh thường dùng" trong CLAUDE.md (chạy được nguyên văn; lõi
  Word + đối chiếu hai bản + fuzz Java hết ~2 phút, biên dịch algotest Swift ~50 giây).
- Máy cloud không có Gradle / kho Maven của Google / máy ảo: kiểm biên dịch mã Android bằng aapt2 + javac với
  /usr/lib/android-sdk/platforms/android-23/android.jar (các lệnh đầu của build_apk.sh, ra thư mục tạm, không đụng
  android/build, không sinh khoá); MlKitOcr (src/mlkit) không biên dịch được tại chỗ.
- Swift 5.10 ở /opt/swift510 (LD_LIBRARY_PATH = usr/lib/x86_64-linux-gnu + usr/libexec/swift/lib, PATH thêm
  usr/libexec/swift/bin); chương trình Swift phải nhận ĐƯỜNG DẪN TUYỆT ĐỐI (đường dẫn tương đối một thành phần làm sập).
- LibreOffice tại chỗ là 24.2 (tính chiều cao hàng bảng kiểu cũ), CI dùng 26.2 như Word: check_docx.py tự dò và bù.
- CI chỉ chạy bằng workflow_dispatch (công cụ GitHub actions_run_trigger, ref = nhánh làm việc; android.yml nhận
  only / apis). Dispatch mới HUỶ lượt cùng workflow đang chạy trên cùng ref (concurrency theo workflow: Android và iOS
  độc lập). Android đủ 3 máy ảo ~40 phút (build 4 phút + máy ảo ~35 phút song song), iOS ~15-25 phút.
- Kết quả: `git fetch origin '+refs/heads/ci/*:refs/remotes/origin/ci/*'` rồi `git show origin/ci/<nhánh>:summary.md`;
  dòng commit của nhánh ci ghi `sha=<commit> status=<success|failure>` (+ ` partial` nếu lượt chạy có only).
## Bẫy của dự án
- [2026-11-14] make_release.sh chỉ xuất bộ cài khi sáu nhánh ci/* đạt ĐÚNG HEAD bằng lượt chạy đủ bước -> mọi commit (kể
  cả sổ tay) phải nằm trước lượt CI cuối; không thêm commit "[skip ci]" sau lượt CI cuối. Lượt only=... nay ghi
  " partial" và bị make_release.sh từ chối (commit 6b0ba93).
- [2026-11-14] Kiểm thử máy ảo: task gốc mở bằng `am start -n` (không action) thì `start_app(launcher=True)` chồng một
  MainActivity mới thay vì đưa màn hình đang dở trở lại -> bước cần rời ứng dụng rồi quay lại phải force-stop rồi mở bằng
  ý định trình khởi chạy trước (như t_process_death, t_word_recreate).
- [2026-11-14] Việc nền dài báo kết quả qua `if (Ui.alive(a)) done.run(...)` với Activity lúc bắt đầu -> Activity bị dựng
  lại (cỡ chữ, "Không giữ hoạt động") là mất kết quả âm thầm. Chuyển sang Word đã sửa bằng WordExport.Task + attach /
  detach (commit 0dfa7cf); Exporter (PDF / ảnh) vẫn theo mẫu cũ (nhanh nên ít gặp).
- [2026-11-14] Máy ảo API 34 trên CI có lượt Pixel Launcher treo hẳn: hộp thoại "isn't responding" hiện lại vài giây một
  lần, bấm Wait không hết -> 13/40 bước đỏ (lượt 30, 533deca; API 24 / 29 cùng lượt 40/40). Nay bấm "Close app" cho ANR
  của ứng dụng khác (run_tests.py other_app_anr). Đỏ hàng loạt kiểu "Đợi X nhưng màn hình là Y" ngay từ bước đầu: xem
  test.log có dòng "hộp thoại hệ thống" trước khi nghi sản phẩm.
- [2026-11-14] check_docx.py giả định trang dọc khổ A4: trang ngang (sinh bằng make_word_pages.py sửa khổ) báo lỗi
  "một section khổ A4" và thiếu các dòng nằm ngoài trang của đáp án — không phải lỗi sản phẩm (đã thử: bố cục, bảng,
  kiểu chữ, vị trí dòng của trang ngang đều đạt).
## Bản đồ phủ
- Lõi Word (DocLayout / DocxWriter): JVM (EvalWord + check_docx --render), đối chiếu Java ↔ Swift (tổng hợp, rác, ML Kit,
  Tesseract, ảnh chụp; thêm trang khổ ngang: 114/114 file trùng từng byte), fuzz hai phía (đã chạy 400 vòng Java /
  250 vòng Swift tại chỗ: 0 lỗi), trang dày 4800 từ ~0,5 s / trang (JVM). Trang khổ ngang và trang 1000-1400 điểm ảnh
  mới thử khám phá, chưa thành test CI.
- Chuyển sang Word Android (máy ảo, ML Kit thật): huỷ, chia sẻ, lưu vào máy qua DocumentsUI (ghi file thật nếu lái được
  nút Save), dựng lại màn hình giữa chừng (cỡ chữ, không giữ hoạt động). Còn thiếu: tiến trình bị thu hồi giữa chừng.
- Chuyển sang Word iOS: SelfTest trên Simulator (Vision, huỷ, chia sẻ). Còn thiếu: iOS 15 (không có tiếng Việt), máy thật,
  ứng dụng xuống nền giữa lúc nhận dạng (Vision có thể không chạy được ở nền).
- Phóng to hai ngón: máy ảo (t_pinch_zoom) + SelfTest iOS (testZoom, ảnh độ phân giải đầy đủ).
## Việc còn treo
- [ ] Lưu Word vào máy: tiến trình bị thu hồi giữa lúc chuyển để lại file .docx rỗng ở nơi người dùng chọn (bộ chọn mở
      TRƯỚC khi chuyển). Cách gọn: chuyển xong mới mở bộ chọn (như iOS), hoặc giữ quyền URI để dọn khi mở lại.
- [ ] Exporter (PDF / ảnh) dùng chung cơ chế Task của WordExport nếu thấy mất kết quả khi dựng lại màn hình.
- [ ] iOS: thử chuyển sang Word rồi chuyển ứng dụng xuống nền trên máy thật (trang nhận dạng ở nền có thành dạng ảnh?).
- [ ] check_docx.py: hỗ trợ trang ngang / khổ Letter để đưa ca trang ngang vào CI.
- [ ] Word ở trang độ phân giải thấp (ảnh nhập, cạnh dài <= 1200 điểm ảnh): mất "-" giữa hai từ ("Độc lập - Tự do") và
      "-" đầu dòng ("- Lưu: VT, HC."), nhận đậm / nghiêng kém (<= 1400). Có từ trước 533deca (lõi 573e728 cũng vậy).
      Tái hiện: `make_word_pages.py <thư-mục> 1100` -> EvalWord -> check_docx.py (lỗi "mọi dòng chữ ... thiếu"); 1300+ đạt.
      Nguyên nhân (đã gắn log tạm): DocLayout.dropRuleJunk, nhánh onlyStrokes (dòng ~1208) — khung từ "-" nới 2 điểm ảnh
      nên đường gạch chân dưới tiêu ngữ (cách chân chữ 2-3 điểm ảnh ở ảnh nhỏ) bị coi là "đường kẻ chạy xuyên khung".
      Hướng sửa: nhánh này chỉ tính đường kẻ đi qua phần trong khung (không tính phần nới); sửa cả DocLayout.swift.
      CI chỉ kiểm trang 2200 điểm ảnh -> nên thêm một cỡ nhỏ vào bước Word của android.yml khi đã sửa.
## Ghi nhanh
- Chuyển sang Word trên máy ảo: ~15 s / 2 trang ở API 34, ~19 s ở API 24 (ML Kit 7-10 s / trang, dàn trang 0,2-0,7 s).
- Trang dạng ảnh trong file Word ~0,4-0,6 MB / trang (JPEG 90, cạnh dài 2400); document.xml ~65 KB / trang có chữ.
## Nhật ký
- 2026-11-14 | nhánh ccr-94c47273-h3s26m | Word + phóng to (bản 1.5), vòng đời Word, lưu Word vào máy | tại chỗ: lõi
  11/11 bước + fuzz 400/250 vòng + Retouch 76/76, Làm phẳng 83/83, EvalKeep 40/40; iOS CI 129/129 (533deca) | sửa 2 lỗi
  (Trung bình: mất kết quả Word khi màn hình dựng lại; Hạ tầng: lượt CI một phần được coi là đủ để phát hành) + bộ nhớ
  khi lưu Word + 2 bước kiểm thử máy ảo mới | 1 lần đỏ do môi trường (API 34: Pixel Launcher treo) | ~2 giờ (kết quả CI cuối: xem báo cáo phiên)
