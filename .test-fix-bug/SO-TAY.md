# Sổ tay kiểm thử: quet-tl
<!-- Agent test-fix-bug tự cập nhật sau mỗi lần chạy. -->
## Lệnh và môi trường
- Mọi bước kiểm thử thuật toán của CI chạy tại chỗ bằng MỘT lệnh: `tests/tools/localtests.sh <repo> <tạm> [bước...]`
  (đủ bộ ~25 phút); biên dịch mã Android: `tests/tools/android_compile.sh <repo> <tạm>`. Công cụ thử nghiệm ngoài repo của
  bản 1.7 (ca đối kháng / săn lỗi Làm phẳng adv_cases.py, hunt_cases.py, make_faint.py, EvalAdv.java; đo chính tả SpellEval,
  SpellAcc) còn trong lịch sử git: `git show 52acf4a:.test-fix-bug/dang-do-1.7/cong-cu/...`.
- Lệnh build / test / đối chiếu Java ↔ Swift / fuzz: mục "Lệnh thường dùng" trong CLAUDE.md (chạy được nguyên văn). Thời
  gian tại chỗ (máy cloud 4 nhân): biên dịch algotest Swift ~95 giây, đối chiếu lõi Word (cw-in / cw-mid / cw-junk + spell)
  ~2,5 phút, đối chiếu ảnh (`cmp`) ~8 phút, fuzz Java 86 giây / Swift 55 giây, Word (EvalWord + check_docx --render) ~45 giây.
- Máy cloud không có Gradle / kho Maven của Google / máy ảo: kiểm biên dịch mã Android bằng aapt2 + javac với
  /usr/lib/android-sdk/platforms/android-23/android.jar (các lệnh đầu của build_apk.sh, ra thư mục tạm, không đụng
  android/build, không sinh khoá; đếm lambda = 0); MlKitOcr (src/mlkit) không biên dịch được tại chỗ.
- Swift 5.10.1 ở /opt/swift510 (`export PATH=/opt/swift510/usr/bin:$PATH`); chương trình Swift phải nhận ĐƯỜNG DẪN TUYỆT ĐỐI.
  Java nhận tham số có dấu cần `LC_ALL=C.UTF-8`.
- Phông của máy CI khác máy tại chỗ làm lệch số đo bộ sinh ảnh (CI có DejaVuSans-Oblique từ fonts-dejavu-extra): cài cho
  khớp rồi so `ci/android-build:core/flatten-cases.txt` với số tại chỗ trước khi tin biên an toàn.
- LibreOffice tại chỗ là 24.2 (tính chiều cao hàng bảng kiểu cũ), CI dùng 26.2 như Word: check_docx.py tự dò và bù.
- CI chỉ chạy bằng workflow_dispatch (công cụ GitHub actions_run_trigger, ref = nhánh làm việc; android.yml nhận
  only / apis). Dispatch mới HUỶ lượt cùng workflow đang chạy trên cùng ref. Android đủ 3 máy ảo ~50 phút, iOS ~15-25 phút.
- Kết quả: `git fetch origin '+refs/heads/ci/*:refs/remotes/origin/ci/*'` rồi `git show origin/ci/<nhánh>:summary.md`;
  dòng commit của nhánh ci ghi `sha=<commit> status=<success|failure>` (+ ` partial` nếu lượt chạy có only).
- `git fetch --depth 1 origin <nhánh>` (dò sổ tay ở nhánh khác) làm repo thành bản nông: kiểm bằng
  `git rev-parse --is-shallow-repository`, khôi phục bằng `git fetch --unshallow origin`.
- Dữ liệu ML Kit THẬT: ci/android-<api>:word_debug*/ (p<i>.jpg + p<i>.words.tsv, .words2.tsv, hires: .ocr2400.words.tsv; 21
  file .tsv, 3 323 từ). Lõi Word: đổi jpg sang ppm rồi `java -cp out EvalWord <thư-mục> <ra>`. Bộ sửa chính tả: chạy
  `VietSpell.correctLines` trên từng trang .tsv (cột 5 = số dòng, cột 6 = chữ), in từng từ bị đổi rồi `diff` trước / sau —
  mốc bản 1.7: 152 từ đổi.
- Bộ nhớ đỉnh của một bộ lọc: chương trình JVM chỉ giữ một mảng điểm ảnh, dò nhị phân `-XX:+UseSerialGC -Xmx<n>m` nhỏ nhất
  chạy xong (Làm phẳng 2480 x 3508: 115 MB, Thần kỳ 91 MB).
- Công cụ đọc file ca thử: `Files.readAllLines` (Java) và `open()` mặc định (Python) tách dòng ở cả `\r` nằm trong từ rác —
  đọc byte rồi tách theo `\n`.
- Ảnh PPM 2480 x 3508 nặng 26 MB: vài bộ ca thử cỡ 3508 + ảnh kết quả (EvalFlatten có tham số thư mục ra) làm ĐẦY ổ tạm
  (lượt 2: ~4 GB trong 40 phút) -> lượt đủ bộ đang chạy đỏ giả (EvalFlatten ném lỗi, fuzz 242 lỗi, Word 0 trang). Kiểm `df -h`
  trước lượt đủ bộ, không ghi ảnh kết quả ở cỡ lớn trừ khi cần xem, xoá ngay sau khi đo; log có "No space left on device".
- Bản web, chạy từ `web/` (biến môi trường và công cụ: `web/README.md`): sửa `web/app` xong LUÔN dựng lại `SKIP_CORE=1
  ./build.sh --no-zip` (không dựng khi bộ test đang chạy). Đủ bộ: `node tests/e2e/run.mjs --browser <b> --out <thư-mục>`
  (67 bước, WebKit 66; 12–14 phút); vài bước: `--only '<biểu-thức>'`; bản dựng khác: `--dist <thư-mục>`. Nút Quay lại thật:
  `node tests/realback/run.mjs --browser <b> --out <thư-mục> --strict` trong Xvfb. Lõi: `tests/coretests.sh <tạm>`. Bấm
  ngẫu nhiên dài hơn: `MONKEY_SEED=<hạt> MONKEY_ACTIONS=<số>` cùng `--only 'Bấm ngẫu nhiên'`.
- Web, chứng minh "đỏ trước": dựng bản của commit gốc ra thư mục riêng rồi chạy đúng bước mới với `--dist` trỏ tới đó; lời
  báo của bước đỏ phải nêu đúng triệu chứng thật, không phải bước thử tự hỏng.
## Bẫy của dự án
- [2026-11-14] make_release.sh chỉ xuất bộ cài khi sáu nhánh ci/* đạt ĐÚNG HEAD bằng lượt chạy đủ bước -> mọi commit (kể
  cả sổ tay) phải nằm trước lượt CI cuối; lượt only=... ghi " partial" và bị từ chối (commit 6b0ba93).
- [2026-11-14] Kiểm thử máy ảo: task gốc mở bằng `am start -n` thì `start_app(launcher=True)` chồng một MainActivity mới ->
  bước cần rời ứng dụng rồi quay lại phải force-stop rồi mở bằng ý định trình khởi chạy (t_process_death, t_word_recreate).
- [2026-11-14] Việc nền dài báo kết quả qua `if (Ui.alive(a)) done.run(...)` với Activity lúc bắt đầu -> Activity bị dựng
  lại là mất kết quả âm thầm. Word đã sửa (WordExport.Task, 0dfa7cf); Exporter (PDF / ảnh) vẫn theo mẫu cũ.
- [2026-11-14] Máy ảo API 34 có lượt Pixel Launcher treo hẳn ("isn't responding" hiện lại vài giây một lần): đỏ hàng loạt
  kiểu "Đợi X nhưng màn hình là Y" ngay từ bước đầu — xem test.log có "hộp thoại hệ thống" trước khi nghi sản phẩm.
- [2026-11-15] Máy ảo API 29 có lượt zygote chạy với heap ứng dụng 16 MB: hàng loạt bước "hết thời gian chờ xử lý" + logcat
  `growth limit 16777216`; lượt 39 đỏ 13 bước, lượt 40 CÙNG MÃ đạt 43/43 với 0 dòng -> môi trường, chạy lại; run_tests.py
  ghi chú "MÔI TRƯỜNG" vào summary.md khi gặp.
- [2026-11-14] check_docx.py giả định trang dọc khổ A4: trang ngang báo lỗi "một section khổ A4" — không phải lỗi sản phẩm.
- [2026-11-15] ML Kit đọc chữ viết tay của hai ô liền nhau thành MỘT từ vắt qua đường kẻ dọc ("25.00050.000"): đã sửa
  (splitAcrossRules); bài test đếm bằng khớp nguyên từ. Dữ liệu "nhận dạng lý tưởng" không bao giờ gộp ô.
- [2026-11-15] Số dòng (Word.line) của lượt nhận dạng lại đếm lại từ 1 (lineBase); bộ sinh dữ liệu phải đánh số như thật.
- [2026-11-15] SelfTest iOS: bước tạo tài liệu tạm phải tự xoá (defer) — các bước đếm số tài liệu về sau đỏ dây chuyền.
- [2026-11-15] VietSpell, "bộ nhớ đệm" của trang: âm tiết CÓ trong từ điển bị đổi theo từ khác nó một dấu lặp lại trên
  CÙNG TRANG ("Giàng A Páo" -> "Giang" khi trang có "Hà Giang"). Các dòng KEEP của make_spell_cases.py chia 12 dòng một
  trang nên không bắt được -> ca cần ngữ cảnh cả trang đặt vào `KEEP_PAGES` (commit 44e9194). Cùng cơ chế: địa danh cạnh
  âm tiết viết hoa NGOÀI từ điển ("thôn Séo Lủng" -> "Lũng" khi trang có "LŨNG CÚ") — phép kiểm tên riêng nay không đòi từ
  bên cạnh có trong từ điển.
- [2026-11-15] VietSpell, bước "chỉ đổi khi chắc chắn" xét giữ nguyên một từ với phương án MỚI của từ bên cạnh: hai âm tiết
  hiếm của một từ láy cùng bị đổi ("bụ bẫm" -> "bu bấm"). Đã sửa: cặp chữ ĐỌC ĐƯỢC là từ ghép mức 2 thì giữ (pairOrig).
  Mức >= 1 làm mất lần sửa đúng trên dữ liệu thật ("tiễn hành" -> "tiến hành") — đừng nới.
- [2026-11-15] Làm phẳng: cỡ chữ đo được (`an.hc * an.k`) KHÔNG tỉ lệ theo cỡ ảnh — cùng trang wv_folds: 0,86% cạnh dài ở
  1400 (k = 1), 1,37% ở 3508 (k = 4), 1,33% ở 600. Mọi ngưỡng "bội số cỡ chữ" (DIRT_LINE, ZONE, gap) vì thế khác nhau giữa
  cỡ CI (1000-2000) và cỡ ảnh kết quả thật (tới 3508). Bộ sinh vẽ nếp gấp sâu 30% = sát ngưỡng lõi tq (0,70): ở cỡ nhỏ làm
  mờ còn ~27% nên vừa lọt, ở 3508 mẩu vệt thành "lõi nhạt" (nét đứt còn lại ở mọi bản từ 1.6).
- [2026-11-15] Chạm đúp: bộ chặn theo thời gian phải tính từ lúc việc đầu XONG, không phải lúc bắt đầu (4f3b589); hộp thoại
  chờ (ProgressDialog) không đi qua Ui.show — phải gọi Ui.waitShown() để BaseActivity bỏ cú chạm xếp hàng, và tác vụ chạy
  thẳng từ nút phải tự chặn chạy trùng (Exporter.runWithProgress, 1939c00). Thêm nút / hộp thoại mới thì rà cả hai.
  Cờ "đang chạy" KHÔNG đủ: lượt CI 42 (chạy riêng bước mới, API 24) vẫn lưu 2 ảnh — tác vụ ngắn xong, hộp thoại chờ đóng,
  rồi cú chạm thứ hai mới tới (kịch bản monkey chèn từng sự kiện kiểu chờ xử lý xong, nên chạm thứ hai luôn bắt đầu SAU khi
  chạm đầu được xử lý hết; API 29 / 34 lưu qua MediaStore chậm hơn nên đạt nhờ may). Nay chặn thêm theo thời gian từ lúc
  tác vụ XONG (REPEAT_GUARD_MS = 500).
- [2026-11-15] Bước máy ảo MỚI nên được chạy riêng trước lượt CI cuối: dispatch android.yml với `only` = bước mới + các bước
  nó cần trạng thái (vd. "Chụp đơn|Công cụ chỉnh sửa|Lưu tài liệu|Chia sẻ PDF|Lưu ảnh vào Thư viện") — ~7 phút thay vì 50.
- [2027-01-01] Web: `page.mouse.up()` của Playwright luôn nhả ở điểm di chuyển cuối nên không lộ lỗi "nhấc tay ở chỗ khác";
  đa chạm, bút, lòng bàn tay cũng phải bắn bằng PointerEvent giả (`web/tests/e2e/steps_edge.mjs`, 06aeb42).
- [2027-01-01] Web: cú `.click()` ngay sau khi hộp thoại đóng bị bộ chặn chạm đúp (350 ms) nuốt, lần xuất file thứ hai trong
  600 ms bị bỏ qua -> bước thử phải chờ qua các khoảng đó (d6440fe, 4eb7520).
- [2027-01-01] Web, giả lập hỏng hóc: kho đóng giữa chừng = `db.close()`; hết chỗ / từ chối ghi = `IDBObjectStore.prototype.put`
  ném lỗi; worker chết = `ErrorEvent` trên worker CÒN chạy (WebKit bỏ qua sự kiện gửi tới worker đã dừng); bộ nhận dạng
  chữ chết = bọc `window.Worker`. Gán đè hàm của mô-đun ES từ `page.evaluate` không có tác dụng mà không báo lỗi: chờ một
  cờ chứng tỏ chỗ gài đã chạy (a3340a7).
- [2027-01-01] Web: `s.doc()` / `s.idle()` chỉ trả về vài trường tóm tắt; so một trường không có trong đó là so undefined
  với undefined, lúc nào cũng "đạt" -> bước mới phải chạy trên bản CŨ và đọc đủ danh sách lỗi nó gom được: thiếu dòng
  nào thì phép kiểm ấy chưa có tác dụng (`web/tests/e2e/lib.mjs: doc()`).
- [2027-01-01] Web: tải lại trang lúc ảnh đang được đọc thì WebKit huỷ mọi lần đọc của trang CŨ và báo "Cannot load blob …
  access control checks" / `NotReadableError` (kể cả khi mã đã bắt) -> bộ thử tự bỏ đúng hai lỗi ấy trong lúc
  `page.reload()` đang chạy (`lib.mjs: cancelled`); mã tự chữa file ảnh hỏng (`Processor.remake`) phải đọc hỏng hai lần
  cách nhau 400 ms mới được xoá file (1cbb276).
- [2027-01-01] Web: bước "Bấm ngẫu nhiên" cùng hạt giống vẫn dừng ở màn hình khác nhau tuỳ tốc độ máy; màn hình cắt không có
  nút đóng và Esc chỉ đóng hộp thoại -> vòng đóng về trang chủ phải dùng nút Quay lại (2435fdb). Thêm màn hình mới thì xem
  vòng ấy có lối ra không.
- [2027-01-01] Web: `tests/realback/run.mjs` bấm nút thật bằng `xdotool`, chạy hai trình duyệt trên cùng một màn hình X thì
  cửa sổ đè nhau và cả hai đỏ giả -> mỗi trình duyệt một Xvfb riêng (`xvfb-run -a`), lúc đó chạy song song được.
- [2027-01-01] Web: bước "Trợ năng" bỏ qua đúng cặp chữ trắng trên màu chủ đạo #00B596 (tương phản 2,6:1, chuẩn 4,5:1) vì
  màu dùng chung ba nền tảng; đổi màu thì bỏ ngoại lệ này.
## Bản đồ phủ
- Làm phẳng: EvalFlatten bộ wavy 1400 + ca hồi quy 1000 / 1400 / 2000 (CI), EvalKeep 500-3000, đối chiếu Java ↔ Swift 175
  ảnh, fuzz. Chạy tay lượt này (CHƯA vào CI, đỏ sẵn): cỡ 220 / 320 / 450 / 600 (không thêm ca đỏ so với bản trước), 3508
  (wavy 85/88, ca hồi quy 104/110 — xem việc còn treo), trang nhiều vạch mảnh 600 / 1400 / 3508 (thời gian 2,5-4,0 giây ở
  3508, không bùng nổ), bộ nhớ đỉnh. Còn thiếu: ảnh chụp thật có nếp gấp ở 3508; máy thật.
- Kết hợp bộ lọc: FuzzCore (vài tập) + phép thử ngoài repo trên mọi tập con (mã / toggle / thứ tự CHAIN, = áp lần lượt,
  geometric = false): 12 768 kiểm tra 0 lỗi. Giao diện bảng lọc: máy ảo.
- VietSpell: check_spell.py (216 dòng giữ nguyên + 20 dòng phải sửa, cả hai bản), đối chiếu Java ↔ Swift spell.txt, fuzz;
  chạy tay: ML Kit thật 3 323 từ, 300 trang lỗi có đáp án (sửa đúng 2 132 / hỏng 5 / sai khác 196), 2 039 từ văn bản đúng tự
  viết (15 từ bị đổi ở 0f56fdc -> 5 sau ba bản sửa — việc còn treo). Còn thiếu: văn bản thật dài (truyện, báo) để đo tỷ lệ làm hỏng từ hiếm.
- Lõi Word (DocLayout / DocxWriter): JVM (EvalWord + check_docx --render 284 + 159), đối chiếu Java ↔ Swift, fuzz hai phía.
- Chuyển sang Word Android (máy ảo, ML Kit thật): huỷ, chia sẻ, lưu vào máy, dựng lại màn hình giữa chừng, hoá đơn, trang
  lớn. iOS: SelfTest trên Simulator (Vision). Còn thiếu: tiến trình bị thu hồi giữa chừng; iOS 15; máy thật; xuống nền.
- Chạm đúp (máy ảo t_double_tap): Quét, mở tài liệu, Sửa, Thêm, Xong, Chia sẻ; t_save_images: Lưu ảnh (đạt ở cả ba API
  từ lượt 43). Còn thiếu: chạm đúp MỤC trong hộp thoại (chạm thứ hai rơi xuống màn hình dưới), nút trong Editor /
  Erase / Markup, iOS.
- Web (Playwright, ba trình duyệt; 40 bước `steps.mjs` + 27 bước `steps_edge.mjs`): nhấc tay / đa chạm / bút; đóng, tải lại,
  đóng băng trang hoặc ẩn thẻ giữa lúc nhập / thay / xoá / chuyển Word; kho dữ liệu đóng / hỏng / hết chỗ / từ chối ghi; file
  ảnh hỏng; worker ảnh / xuất file / nhận dạng chữ chết; 150 trang; rò bộ nhớ; ảnh dị thường; trợ năng; bấm ngẫu nhiên; nút
  Quay lại thật (realback). Còn thiếu: iPhone thật (giới hạn bộ nhớ, bảng chia sẻ, bàn phím ảo, máy ảnh), cập nhật bản đã cài
  lên màn hình chính, trang công khai.
## Việc còn treo
- [ ] Làm phẳng ở 3508 (cỡ ảnh thật): vệt nếp gấp còn lại — wv_crumple 2,02% (đỏ từ bản 1.6: 2,30%), wv_flat_fold 5,10%,
      wv_foldtable 4,48% (bước làm sạch giữ mẩu vệt <= 1,6 cỡ chữ như lõi nhạt); HỒI QUY của 0f56fdc: wv_folds 1,21 ->
      2,14%, wv_formline 1,16 -> 2,66% (mẩu vệt ở khe giữa hai đoạn văn ngắn hơn DIRT_LINE x cỡ chữ đo được nên là "nội
      dung", runOut không khớp lại được trong vùng quanh chữ nên không tới). Chỉ với nếp ĐẬM: sửa bộ sinh cho nếp sâu
      15% thì bộ wavy 3508 đạt 88/88 ở cả hai bản; sâu 21%: bản 0f56fdc 88/88, bản trước 87/88 (bản mới sạch hơn). Cần: chuẩn hoá cỡ chữ theo cỡ ảnh, rồi đưa
      EvalFlatten 3508 vào CI. Tái hiện: `make_wavy_images.py <ra> 3508`, `make_flatten_cases.py <ra> 3508`, EvalFlatten.
- [ ] Làm phẳng 3508: trang biểu mẫu PHẲNG bị nắn 7,5 px (giới hạn 5,0), wv_flat_faint xoay ngang 6,9 px (có từ trước).
- [ ] Làm phẳng: lưới nét đứt dày / vạch ngắn ngẫu nhiên không còn bị xoá (10% / 2,9% điểm nền còn lại ở 1400; bản trước
      xoá sạch) — hệ quả của "giữ tông ngoài mặt nạ"; giấy ô li được nhận là bảng và làm đậm (có từ trước).
- [ ] VietSpell: âm tiết hiếm đứng một mình không có từ ghép bảo vệ vẫn bị đổi ("cây trẩu" -> "trầu", "nổi mẩn" -> "mẫn",
      "tré" -> "trẻ", "nghen" -> "nghẽn"): 415 / 2 493 âm tiết hiếm của từ điển khi đặt vào câu khung đúng. Quy tắc `rare`
      (RARE = 650) — đổi thì phải đo lại ML Kit thật + 300 trang đáp án.
- [x] Chạm đúp "Lưu ảnh": lượt 42 (chạy riêng) API 24 đỏ (lưu 2 ảnh), API 29 / 34 đạt; đã thêm bộ chặn theo thời gian
      từ lúc tác vụ xong (1dbba88) — lượt 43 (đủ bước, đúng 1dbba88): bước "Lưu ảnh vào Thư viện" đạt ở cả ba API,
      test.log ghi sau chạm đúp thêm đúng 1 ảnh (2 -> 3) ở API 24 / 29 / 34.
- [ ] Lưu Word vào máy: tiến trình bị thu hồi giữa lúc chuyển để lại file .docx rỗng ở nơi người dùng chọn.
- [ ] Exporter (PDF / ảnh): Activity dựng lại giữa chừng thì mất kết quả; nay bấm lại trong lúc tác vụ cũ còn chạy chỉ
      hiện "Đang xử lý..." (cờ running). Cách gọn: dùng cơ chế Task của WordExport.
- [ ] iOS: chuyển sang Word rồi xuống nền trên máy thật. check_docx.py: hỗ trợ trang ngang / khổ Letter.
- [ ] Word ở trang <= 1400: nhận đậm / nghiêng kém; chữ viết tay đọc ngay lượt đầu làm hỏng đo đậm của chữ in cùng trang;
      cụm mực trong ô bảng lượt 2 không đọc được bị bỏ; lượt 2 nhận cả cụm ngoài bảng (chữ rác tin cậy 0,3-0,5); gọt "1"
      viết tay sát đường kẻ ("10.000" -> "0.000" khi ảnh JPEG hơi khác); cỡ chữ khúc ngắn trong ô bị hút về cỡ chính.
- [ ] Ba nền tảng: Xóa thông minh / Đánh dấu bấm Hủy hoặc Quay lại khi đã sửa nhiều thì bỏ hết, không hỏi (web: `onBack` của
      `markup.js`, `erase.js` không có `onBack`) — chờ quyết định chung.
- [ ] Web, nghi ngờ mức thấp, chưa sửa: worker chết mà không bắn sự kiện lỗi thì lời gọi treo (chưa tái hiện được); mọi
      RangeError báo thành "thiếu bộ nhớ" (`ui.js`); Esc không huỷ hộp thoại chờ có nút Huỷ, không đóng khung ký tên; xoay
      máy khi đang ký có thể cắt nét; màn hình đóng trong lúc bộ chọn ảnh của hệ thống còn mở thì ảnh vừa chọn bị bỏ không
      báo (Thêm trang, Chụp lại).
- [ ] Web và Android: ảnh rất dài (600 x 12000) thu còn rộng ~160 điểm, chữ không đọc được (giới hạn cạnh dài 3508).
## Ghi nhanh
- Chuyển sang Word trên máy ảo: ~15 s / 2 trang ở API 34, ~19 s ở API 24; hoá đơn iOS Vision 2,9-4,2 s.
- "Word trang lớn" (217 từ có dấu): ảnh đầy đủ / ảnh 2400 / file Word = 206 / 203 / 211 (API 24), 200 / 202 / 205 (API 34).
- Làm phẳng trên JVM: 2480 x 3508 trang nhàu ~3-4 s (đo lúc máy bận tới 11 s), 990 x 1400 ~0,5-1 s, 424 x 600 ~0,3 s.
- Lượt có thời lượng: xem `date` trước mỗi quyết định "bỏ vì hết giờ" (lượt 2 ước lượng trễ ~25 phút so với đồng hồ thật
  nên suýt bỏ hai bản sửa); thay đổi cần chờ lượt đủ bộ đang chạy thì kiểm chứng song song trên bản sao `git archive HEAD`
  rồi áp vào repo khi lượt kia đã đọc xong file liên quan (so `cmp` từng file với bản sao).
## Nhật ký
- 2027-01-01 | nhánh qa-web | sha 2435fdb | chế độ toàn diện, CHỈ `web/` | Chromium 67/67, Firefox 67/67, WebKit 66/66 | sửa 20 lỗi (8 nhóm: kho dữ liệu,
  worker, cảm ứng, bộ nhớ, chạy nền, chạm đúp, tên file, kéo thả), thêm 27 bước thử | 4 lần đỏ: 3 do bài test (2 WebKit, 1 Firefox), 1 do lần sửa trước chưa trọn | khoảng 4 giờ
- 2026-11-15 (lượt 2 bản 1.7) | nhánh claude/new-session-unacb0 | Làm phẳng sau 0f56fdc (rà mã, cỡ 220-3508, vạch mảnh, bộ
  nhớ), VietSpell, chạm đúp, kết hợp bộ lọc | tại chỗ đủ bộ fail=0: EvalSynth 6/6, Retouch 76/76, Làm phẳng 88/88 +
  110/110 x 3, EvalKeep 41/41, Word 284 + 159, fuzz 163 580 / 137 976, đối chiếu Java <-> Swift 175 ảnh + lõi Word trùng,
  check_spell đạt; CI trung gian trên 0f56fdc: 6/6 nhánh đạt, máy ảo 43/43 x 3 | sửa 4 lỗi (TB: họ "Giàng" bị đổi; TB-Cao: từ láy hiếm bị đổi cả hai âm tiết; Thấp-TB: địa danh "Séo Lủng"
  bị đổi; TB: chạm đúp "Lưu ảnh" lưu hai lần) | ghi nhận: Làm phẳng 3508 còn vệt (chưa sửa) | 1 lần đỏ do môi trường (ổ tạm đầy vì dữ liệu 3508) | ~60 phút
- 2026-11-15 (lượt 1 bản 1.7, bị dừng vì hết hạn mức) | Làm phẳng + VietSpell | F1 sửa (7279053), F2-F8 + V1 bàn giao
  (V1 sửa ở 507bb74, F2 ở 0f56fdc) | sổ tay không kịp ghi -> từ nay ghi theo mốc.
- 2026-11-15 | nhánh ccr-a84dbcdc-md5mqy | Word 1.6 (hoá đơn kẻ đỏ, lượt nhận dạng lại) | check_docx 258 + 146, đối chiếu
  trùng, fuzz 150k / 129k | sửa 5 lỗi (Cao: hai ô gộp một từ ML Kit; TB: bảng thấp, khử nghiêng, Huỷ; Hạ tầng) | ~2 giờ
- 2026-11-14 | nhánh ccr-94c47273-h3s26m | Word + phóng to (bản 1.5), vòng đời Word, lưu Word vào máy | lõi 11/11 bước,
  Retouch 76/76, Làm phẳng 83/83, EvalKeep 40/40; iOS CI 129/129 | sửa 2 lỗi (TB: mất kết quả Word khi dựng lại màn hình;
  Hạ tầng: lượt CI một phần được coi là đủ) | 1 lần đỏ do môi trường (API 34: Pixel Launcher treo) | ~2 giờ
