# Sổ tay kiểm thử: quet-tl
<!-- Agent test-fix-bug tự cập nhật sau mỗi lần chạy. Giữ dưới 100 dòng. -->
## Lệnh và môi trường
- Lệnh dựng / thử từng phần: mục "Lệnh thường dùng" trong CLAUDE.md. Đủ bộ thuật toán (Java + Swift + so hai bản):
  `tests/tools/localtests.sh <repo> <tạm> [bước...]` — một mạch ~25 phút; chạy trên bản sao sạch, chia ba nhóm song song
  (`synth retouch keep word* fuzz` / `flatten*` / `swiftc salgo sfuzz cmp cw*`) còn ~15 phút.
- Android tại chỗ (không có Gradle của Google, adb, KVM): biên dịch `tests/tools/android_compile.sh`, thử đơn vị
  `tests/tools/android_unit.sh` (~2 phút). Giao diện chỉ thử được trên CI.
- Web: sửa `web/app` xong LUÔN dựng lại (`SKIP_CORE=1 web/build.sh --no-zip`; đổi lõi Java thì `web/build.sh`), không dựng
  khi bộ thử đang chạy. Ba trình duyệt chạy song song ~15 phút. Chứng minh "đỏ trước": dựng bản cũ ra chỗ khác, chạy bước
  mới với `--dist`. Bấm ngẫu nhiên dài hơn: `MONKEY_SEED`, `MONKEY_ACTIONS` + `--only 'Bấm ngẫu nhiên'`.
- CI gọi bằng REST (`gh api -X POST …/workflows/<file>/dispatches -f ref=<nhánh>`); lượt mới HUỶ lượt cùng workflow đang chạy
  trên cùng nhánh; `inputs[only]` là biểu thức chính quy. Android đủ ba máy ảo ~50 phút, iOS 15-25, web ~20. Đọc kết quả ở
  các nhánh `ci/*` (`summary.md`, `core/*.txt`, `test.log`, `logcat.txt`).
- Swift 5.10.1 ở /opt/swift510, chương trình Swift phải nhận đường dẫn TUYỆT ĐỐI. Java cần `-Dfile.encoding=UTF-8
  -Dstdout.encoding=UTF-8` (hoặc `LC_ALL=C.UTF-8`) để in / nhận chữ có dấu.
- Dữ liệu ML Kit THẬT (3 323 từ): `ci/android-<api>:word_debug*/`; đổi jpg sang ppm rồi chạy `EvalWord`. Mốc số từ bộ sửa chính
  tả đổi: 152.
- Dữ liệu cỡ 3508 nặng 26 MB / trang: kiểm `df -h` trước lượt đủ bộ, xoá sau khi đo; đỏ hàng loạt thì tìm "No space left".
- LibreOffice tại chỗ 24.2 tính chiều cao hàng bảng kiểu cũ (check_docx.py tự bù). Phông của máy CI khác làm lệch số đo sát
  ngưỡng (cài fonts-dejavu-extra cho khớp).
## Bẫy của dự án
- make_release.sh chỉ xuất khi sáu nhánh ci/* đạt ĐÚNG HEAD bằng lượt đủ bước -> mọi commit, kể cả sổ tay, nằm trước lượt CI cuối.
- Chỉnh tham số thuật toán ảnh (DocDetector, Flatten, VietSpell): đo trên hạt giống / dữ liệu CHƯA dùng để chỉnh; bộ dùng để
  chỉnh luôn đẹp hơn thật.
- DocDetector: mép giấy thật có khoảng trắng phía trong và chạy tới hai góc; cạnh bảng, dải màu đầu trang, mép cuốn sách thì
  không — ba dấu hiệu `TEXT_CUT / END_CUT / LOSS_CUT` dựa vào đó.
- Làm phẳng: mọi ngưỡng tính theo cỡ chữ đo được; đổi cỡ ảnh phân tích (`ANALYSIS_LONG`) thì chạy đủ 1000 / 1400 / 2000 / 3508.
- VietSpell: cơ chế "bộ nhớ đệm" cần ca CẢ TRANG (`KEEP_PAGES` của make_spell_cases.py); mức từ ghép >= 1 làm mất lần sửa đúng.
- ML Kit đọc hai ô liền nhau thành một từ; khung từ lệch nửa chữ; số dòng đếm lại từ 1 ở lượt hai: dữ liệu "lý tưởng" không có.
- Android, việc nền giữ Activity là mất kết quả khi màn hình dựng lại -> `BgTask`. Dữ liệu lớn trong Bundle / Intent làm ứng
  dụng bị dừng (~1 MB) -> `Handoff`.
- Android, chạm đúp: hệ thống giao cú chạm TRƯỚC thông báo "hộp thoại đã đóng" -> không chỉ dựa vào mốc giờ
  (`Ui.tapBelongsToDialog`). Web: so theo `ev.timeStamp`, máy bận thì giờ xử lý trễ hơn khoảng chặn.
- Máy ảo API 24: chọn lưu đè thì bộ chọn tạo file "… (1).pdf", có lúc tự mở bàn phím che nút Lưu; không có `head -c`;
  `adb exec-out cat` có lần thiếu vài chục byte cuối -> đọc file bằng `read_out` (đối chiếu cỡ).
- Máy ảo: API 29 có lượt heap 16 MB, API 34 có lượt Pixel Launcher treo (đỏ hàng loạt từ bước đầu) -> môi trường, chạy lại.
  `am start -n` chồng thêm một MainActivity.
- iOS: ứng dụng ở nền thì Vision báo lỗi, CoreImage trả ảnh rỗng (`Foreground`). Bước SelfTest tạo tài liệu phải tự xoá.
- ElementTree (Python): phần tử không có con là "sai" trong `if` — so với None.
- Web, bộ thử: `page.mouse.up()` luôn nhả ở điểm di chuyển cuối, đa chạm / bút / lòng bàn tay phải bắn PointerEvent giả
  (`flick`, `fingers`); ứng dụng bỏ cú chạm trong 350 ms sau khi lớp đổi -> chờ `tapReady`.
- Web, giả lập hỏng hóc: kho đóng = `db.close()`; hết chỗ = `IDBObjectStore.prototype.put` ném lỗi; worker chết = `ErrorEvent`
  trên worker CÒN chạy; gán đè hàm của mô-đun ES từ `page.evaluate` không có tác dụng -> chờ một cờ chứng tỏ chỗ gài đã chạy.
- Web: `s.doc()` chỉ trả vài trường tóm tắt, so trường không có là undefined = undefined, luôn "đạt".
- Web: WebKit huỷ mọi lần đọc ảnh của trang cũ khi tải lại ("Cannot load blob…") -> bộ thử bỏ đúng lỗi đó; mã tự chữa file hỏng
  phải đọc hỏng hai lần mới xoá.
- Web: `realback` chạy hai trình duyệt thì mỗi trình duyệt một Xvfb (`xvfb-run -a`); màn hình mới phải có lối ra cho vòng đóng
  của bước "Bấm ngẫu nhiên".
## Bản đồ phủ
| Phần | Đã có | Còn thiếu |
|---|---|---|
| Tìm mép trang | toạ độ thật 6/6; EvalEdges 30 nhóm x 8 ảnh; so Java ↔ Swift ↔ JavaScript | ảnh chụp thật nhiều máy |
| Bộ lọc, xoá, Làm phẳng | EvalRetouch 75, EvalFlatten 1000-3508, EvalKeep, kết hợp bộ lọc, fuzz, so ba bản | giấy gấp thật ở 3508 |
| Sửa chính tả | 236 dòng có đáp án, ML Kit thật, fuzz, so hai bản | văn bản thật dài |
| Word | check_docx dựng bằng LibreOffice, ML Kit / Vision thật, rác, fuzz | Word thật của Microsoft, trang ngang / Letter |
| Android | 71 thử đơn vị (lưu trữ, vòng đời, hộp thoại, cảm ứng, ảnh, máy ảnh) + 45 bước máy ảo x 3 API | máy thật, ML Kit ngoài máy ảo |
| iOS | SelfTest + SelfTestBugs trên Simulator, lõi trên Linux | máy thật, iOS 15, máy ảnh, xuống nền thật |
| Web | 70 bước x 3 trình duyệt, nút Quay lại thật, lõi so JVM | iPhone thật (bộ nhớ, bảng chia sẻ, bàn phím ảo) |
## Việc còn treo
- [ ] Tìm mép: ~1% ảnh tổng hợp vẫn mất nội dung (giấy trắng trên nền trắng thiếu sáng, trang tràn khung có bảng lớn).
- [ ] Làm phẳng: lưới nét đứt dày / vạch ngắn ngẫu nhiên không bị xoá; giấy ô li nhận là bảng; cỡ 2700 còn vài chỗ sát ngưỡng.
- [ ] VietSpell: âm tiết hiếm đứng một mình bị đổi ("cây trẩu" -> "trầu"); đổi quy tắc `rare` phải đo lại ML Kit thật + đáp án.
- [ ] Word ở trang <= 1400: đậm / nghiêng kém; chữ viết tay lượt đầu làm hỏng đo đậm; cỡ chữ khúc ngắn trong ô hút về cỡ chính.
- [ ] check_docx.py: trang ngang / khổ Letter.
- [ ] Ảnh rất dài (600 x 12000) thu còn rộng ~160 điểm, chữ không đọc được (giới hạn cạnh dài 3508) — ba nền tảng.
- [ ] Chữ trắng trên màu chủ đạo #00B596 tương phản 2,6:1 (chuẩn 4,5:1) — màu chung ba nền tảng, chờ chủ dự án.
- [ ] Android, mức thấp: một trang hỏng trong doc.json làm cả tài liệu không hiện; xoá tài liệu lớn chạy trên luồng chính; nét
      đang ký / chữ đang gõ trong hộp thoại mất khi màn hình dựng lại.
- [ ] Web, mức thấp: worker chết mà không bắn lỗi thì lời gọi treo (chưa tái hiện được); màn hình đóng lúc bộ chọn ảnh còn
      mở thì ảnh vừa chọn bị bỏ không báo.
## Ghi nhanh
## Nhật ký
- 2027-01-02 | nhánh claude/zen-keller-l7zzak | toàn diện, cả ba bản | lõi đủ bộ fail=0, Android đơn vị 71/71, web ba trình duyệt
  đạt hết | Android, iOS, web, lõi: xem lịch sử git từ 20db5f3 (mỗi lỗi một commit kèm bước thử) | đỏ do môi trường / bộ thử: 5
  (bộ chọn file, bàn phím và adb của Android 7, CI thiếu máy macOS, hai trình duyệt chung màn hình X)
- 2026-11-15 (lượt 1, 2) | claude/new-session-unacb0 | Làm phẳng, VietSpell, chạm đúp | sửa 5 lỗi | công cụ đo còn trong lịch sử:
  `git show 52acf4a:.test-fix-bug/dang-do-1.7/cong-cu/...`
- 2026-11-15 | ccr-a84dbcdc-md5mqy | Word 1.6 (hoá đơn kẻ đỏ, nhận dạng lại) | sửa 5 lỗi
- 2026-11-14 | ccr-94c47273-h3s26m | Word + phóng to (bản 1.5) | sửa 2 lỗi
