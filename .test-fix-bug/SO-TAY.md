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
- Dữ liệu ML Kit THẬT để chạy lại lõi Word tại chỗ: ci/android-<api>:word_debug/ (biên bản 2 trang) và
  word_debug_invoice/ (hoá đơn): p<i>.jpg + p<i>.words.tsv (+ p<i>.reread.jpg / p<i>.words2.tsv nếu có lượt 2) -> đổi jpg
  sang ppm rồi `java -cp out EvalWord <thư-mục> <ra>` (-Dreread.dump=1 ghi ảnh nhận dạng lại); đối chiếu Java <-> Swift
  bằng DumpCore --word / algotest --dump-word trên cùng thư mục. Ảnh JPEG lệch chút so với bitmap trên máy: quyết định
  sát ngưỡng (gọt "1" đầu từ) có thể khác bản trên máy.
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
- [2026-11-15] ML Kit (máy ảo API 24 / 29 / 34) đọc chữ viết tay của hoá đơn NGAY LƯỢT ĐẦU nhưng gộp hai ô liền nhau thành
  một từ vắt qua đường kẻ dọc ("25.00050.000", "Phần2", "2Må", "sCháo") -> 1.6 đưa cả hai vào một ô, ô bên cạnh trống. Đã
  sửa: splitAcrossRules tách tại đường kẻ (tỷ lệ bề rộng mực, ưu tiên hai số đúng dạng) rồi phân tích lại. Kiểm thử máy ảo
  trước đó vẫn ĐẠT vì đếm bằng khớp chuỗi con ("25.000" có trong "25.00050.000") -> nay khớp nguyên từ / nguyên số, ngưỡng
  10/14. Bài học: dữ liệu tổng hợp "nhận dạng lý tưởng" không bao giờ gộp ô; phải chạy lại lõi trên dữ liệu ML Kit thật.
- [2026-11-15] Vision (iOS 26.2 Simulator) và ML Kit đều đọc hết chữ viết tay của hoá đơn thử ở lượt đầu: đường đi nhận dạng
  lại không tự chạy trên CI -> SelfTest iOS ép bằng WordExport.testDropFirstPass (bỏ các từ chữ viết tay của lượt đầu); máy
  ảo: lượt 2 chỉ chạy ở trang biên bản (cụm chữ số / nét ký lượt đầu bỏ sót), dữ liệu ở word_debug/p<i>.reread.jpg.
- [2026-11-15] Số dòng (Word.line) của lượt nhận dạng lại đếm lại từ 1 -> trùng số dòng chữ in -> estimateSkew (trang ít
  đường kẻ) mất góc nghiêng. Đã sửa (lineBase); wd_ghichu + EvalWord kiểm skew_deg. Bộ sinh dữ liệu phải đánh số như bộ
  nhận dạng thật (mỗi lượt từ 1).
- [2026-11-15] dropStrokes (1.6) bỏ nhầm đường kẻ dọc của bảng 2 hàng hàng thấp (đoạn < 4 cỡ chữ vắt qua đường ngang giữa).
  Đã sửa (bridges: hai đầu chạm hai đường ngang dài khác); trang wd_bangthap.
- [2026-11-15] SelfTest iOS: bước tạo tài liệu tạm phải tự xoá (defer) — các bước đếm số tài liệu về sau (xoá tài liệu, danh
  sách cuối, sau đợt kiểm thử lỗi) đỏ dây chuyền.
## Bản đồ phủ
- Lõi Word (DocLayout / DocxWriter): JVM (EvalWord + check_docx --render), đối chiếu Java ↔ Swift (tổng hợp 2200 / 1300,
  rác, ML Kit thật của 3 máy ảo: 141/141 file trùng, Tesseract, ảnh chụp), fuzz hai phía 0 lỗi. Trang tổng hợp (19 / cỡ):
  công văn, biểu mẫu, văn bản, hoá đơn kẻ đỏ (+ _gop: hai ô gộp kiểu ML Kit), bảng thấp, ghi chú viết tay không bảng; mỗi
  trang + _blur + _skew (EvalWord kiểm góc nghiêng). Khám phá tại chỗ (chưa vào CI): hoá đơn in đen + bút xanh, in xanh +
  bút đen, cùng màu mực; trang đốm bẩn; trang khổ ngang; 1000-1400 điểm ảnh.
- Chuyển sang Word Android (máy ảo, ML Kit thật): huỷ, chia sẻ, lưu vào máy qua DocumentsUI (ghi file thật nếu lái được
  nút Save), dựng lại màn hình giữa chừng (cỡ chữ, không giữ hoạt động). Còn thiếu: tiến trình bị thu hồi giữa chừng.
- Chuyển sang Word iOS: SelfTest trên Simulator (Vision, huỷ, chia sẻ, hoá đơn + lượt nhận dạng lại ép buộc). Còn thiếu:
  iOS 15 (không có tiếng Việt), máy thật, ứng dụng xuống nền giữa lúc nhận dạng (Vision có thể không chạy được ở nền).
- Chuyển sang Word hoá đơn (1.6): máy ảo t_word_invoice (ML Kit thật, khớp nguyên từ >= 10/14, bảng >= 11 x 6, <= 2 hình).
- Phóng to hai ngón: máy ảo (t_pinch_zoom) + SelfTest iOS (testZoom, ảnh độ phân giải đầy đủ).
## Việc còn treo
- [ ] Lưu Word vào máy: tiến trình bị thu hồi giữa lúc chuyển để lại file .docx rỗng ở nơi người dùng chọn (bộ chọn mở
      TRƯỚC khi chuyển). Cách gọn: chuyển xong mới mở bộ chọn (như iOS), hoặc giữ quyền URI để dọn khi mở lại.
- [ ] Exporter (PDF / ảnh) dùng chung cơ chế Task của WordExport nếu thấy mất kết quả khi dựng lại màn hình.
- [ ] iOS: thử chuyển sang Word rồi chuyển ứng dụng xuống nền trên máy thật (trang nhận dạng ở nền có thành dạng ảnh?).
- [ ] check_docx.py: hỗ trợ trang ngang / khổ Letter để đưa ca trang ngang vào CI.
- [x] Word ở trang độ phân giải thấp (cạnh dài <= 1200): mất "-" giữa hai từ / đầu dòng — ĐÃ SỬA sau phiên kiểm thử:
      nhánh onlyStrokes của dropRuleJunk chỉ tính đường kẻ đi qua phần trong khung (Java + Swift); CI kiểm thêm trang 1100
      bằng `check_docx.py --content-only` (kiểu chữ ở ảnh nhỏ chỉ ghi lại).
- [ ] Word ở trang độ phân giải thấp (<= 1400): nhận đậm / nghiêng kém (chữ cao ~10 điểm ảnh); 1300: "Số:" nghiêng đỏ
      của wd_hoadon ra chữ đứng (chỉ thấy khi chạy check_docx ở 1300, CI không chạy cỡ này).
- [ ] Chữ viết tay đọc NGAY lượt đầu (ML Kit / Vision thật) làm hỏng đo đậm của chữ in cùng trang (wd_hoadon_gop: tiêu đề
      in đậm ra chữ thường) — nét tay dày đẩy mốc bề dày nét lên. check_docx chỉ ghi lại kiểu chữ của trang _gop.
- [ ] Cụm mực trong ô bảng mà lượt 2 không đọc được bị BỎ (1.5 giữ dạng hình nhỏ): chữ số in lượt đầu bỏ sót ("7", "1" của
      trang biên bản) có thể mất khỏi ô — quyết định thiết kế 1.6 ("ô bảng không chứa hình"); cần dữ liệu lượt 2 của
      word_debug/ (máy ảo) để biết ML Kit đọc lại được bao nhiêu.
- [ ] Lượt 2 gửi đi nhận dạng lại cả cụm mực NGOÀI bảng (nét ký mảnh): từ đọc bừa có độ tin cậy 0,3-0,5 thay hình bằng chữ
      rác. Cân nhắc: ngoài bảng đòi MIN_CONF như lượt đầu (chưa có dữ liệu thật cho thấy lỗi, chưa sửa).
- [ ] Chi phí lượt 2: thêm một lượt nhận dạng cả trang cho mỗi trang còn cụm mực chưa đọc (iOS "Word 3 trang" 10,5 s ->
      14-18 s trên Simulator). Có thể cắt ảnh nhận dạng lại theo khung các cụm.
- [ ] Gọt ký tự đầu "1" viết tay sát đường kẻ ô (dropRuleJunk, bề rộng chữ viết tay không khớp Times): "10.000" -> "0.000"
      khi ảnh hơi khác (JPEG); phần đã tách thì không gọt (keepEnds).
- [ ] Cỡ chữ khúc ngắn (< 4 ký tự) trong ô bị hút về cỡ chữ chính của trang (tol 35%): "Lớp" 12 pt ra 14 pt.
## Ghi nhanh
- Chuyển sang Word trên máy ảo: ~15 s / 2 trang ở API 34, ~19 s ở API 24 (ML Kit 7-10 s / trang, dàn trang 0,2-0,7 s); từ
  1.6 có thêm lượt 2 ở trang còn cụm mực chưa đọc (thời gian từng trang: dòng QuetWord trong test.log, word_log()).
- Trang dạng ảnh trong file Word ~0,4-0,6 MB / trang (JPEG 90, cạnh dài 2400); document.xml ~65 KB / trang có chữ.
- Hoá đơn thử (word_invoice.jpg): iOS Vision 2,9-4,2 s, máy ảo 36-39 s cả bước (nhập ảnh + xử lý + chuyển).
## Nhật ký
- 2026-11-15 | nhánh ccr-a84dbcdc-md5mqy | Word 1.6 (hoá đơn kẻ đỏ có chữ viết tay, lượt nhận dạng lại) | tại chỗ:
  check_docx 2200 --render 258 / 1100 146 kiểm tra 0 lỗi, đối chiếu Java <-> Swift tổng hợp + rác + ML Kit thật TRÙNG,
  fuzz 150k / 129k 0 lỗi | sửa 5 lỗi (Cao: hai ô gộp một từ ML Kit; Trung bình: bảng thấp mất đường dọc, trang không bảng
  mất khử nghiêng, Huỷ chờ hết lượt 2; Hạ tầng: SelfTest iOS để lại tài liệu, kiểm thử khớp chuỗi con) | 0 lần đỏ do môi
  trường | ~2 giờ
- 2026-11-14 | nhánh ccr-94c47273-h3s26m | Word + phóng to (bản 1.5), vòng đời Word, lưu Word vào máy | tại chỗ: lõi
  11/11 bước + fuzz 400/250 vòng + Retouch 76/76, Làm phẳng 83/83, EvalKeep 40/40; iOS CI 129/129 (533deca) | sửa 2 lỗi
  (Trung bình: mất kết quả Word khi màn hình dựng lại; Hạ tầng: lượt CI một phần được coi là đủ để phát hành) + bộ nhớ
  khi lưu Word + 2 bước kiểm thử máy ảo mới | 1 lần đỏ do môi trường (API 34: Pixel Launcher treo) | ~2 giờ (kết quả CI cuối: xem báo cáo phiên)
