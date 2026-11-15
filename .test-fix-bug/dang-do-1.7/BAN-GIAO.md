# BÀN GIAO "QUÉT TÀI LIỆU" — bản 1.7 đang làm dở (phiên 15/11/2026, lượt bàn giao thứ hai)

> Ghi chú bàn giao giữa các phiên Claude Code (bản sao của gói zip gửi người dùng). Người dùng muốn trả lời **ngắn gọn, tiếng
> Việt, chỉ kết quả chính, không dán log, chỉ làm đúng việc được yêu cầu**.

- Phiên này: https://claude.ai/code/session_014gA7wbBm2Bgz6ZMDMQhM38 (nối tiếp `session_014gA7wb3yhoWiYwqJxv3pUD` <-
  `session_014gA7wa9M8LKvaxhCMd28dz`).
- Repo `lupin2498/quet-tl`, nhánh làm việc **`claude/new-session-10sr9q`** (đã push; chứa trọn nhánh cũ
  `claude/continue-session-6084o5`). Phiên mới được giao nhánh khác thì: `git fetch --depth=50 origin
  claude/new-session-10sr9q && git merge --ff-only origin/claude/new-session-10sr9q`.
- Đọc `CLAUDE.md` + `.test-fix-bug/` trước. Khoá ký nằm trong gói zip (`khoa-ky/quettailieu.jks`), KHÔNG có trong repo; đã
  kiểm: chứng thư SHA-256 `c624003c…79aad5` đúng khoá gốc, mật khẩu / bí danh như `make_release.sh`.

## 1. Yêu cầu của người dùng đang thực hiện (bản 1.7, build 8) — không đổi
1. Tìm nguyên nhân file Word sai chính tả và sửa luồng chuyển sang Word (không cần sửa file đã gửi).
2. Sửa + nâng cấp bộ lọc **Làm phẳng**: không biến dạng, không mất nét chữ, chất lượng ngang **Thần kỳ**.
3. Cho phép **kết hợp nhiều bộ lọc** trên một ảnh.
4. Gọi agent `qa-toan-dien:test-fix-bug`.
5. Xuất lại bộ cài APK + IPA (bản 1.7, build 8).

## 2. Trạng thái tóm tắt
| Hạng mục | Trạng thái |
|---|---|
| Kết hợp nhiều bộ lọc | Xong từ phiên trước (e255367) |
| VietSpell sửa SAI địa danh / họ tên ngoài từ điển (mức cao) | **XONG** (507bb74, Java + Swift, có ca hồi quy trong CI) — mục 5 |
| Bước đỏ API 34 "Chạm đúp 'Chia sẻ'" | **XONG** (4f3b589): lỗi thật trên máy chậm, sửa trong ứng dụng + bài test chờ theo điều kiện; lượt CI 39 API 34 đạt 43/43 |
| Nhận dạng trên ảnh trang đầy đủ: giữ / gỡ | **ĐÃ QUYẾT: GIỮ** (660190e), ngưỡng bài test đặt theo số thật — mục 5 |
| Làm phẳng: chữ in mờ đều / bút chì bị xoá, gạch chân biểu mẫu gợn sóng bị xoá | **ĐANG DỞ** — bản v9 (chỉ Java, chưa commit, chưa rà mã) đạt mọi bộ kiểm thử chuẩn tại chỗ — mục 6 |
| Agent `qa-toan-dien:test-fix-bug` (lượt 2) | **CHƯA GỌI** (đợi Làm phẳng xong để rà một lần trên bản đủ) |
| CI đủ bước trên HEAD cuối | Chưa. Lượt 39 / 42 trên 660190e: 5/6 nhánh đạt, `ci/android-29` đỏ 13 bước — nghi môi trường (mục 4) |
| Xuất bộ cài 1.7 | **Chưa** |
| Hỏi người dùng về giấy phép CC BY-SA 4.0 của `vispell.txt` | **Chưa hỏi** |

## 3. Commit của phiên này (trên `claude/new-session-10sr9q`, sau 53c7775)
- `507bb74` Word: bộ sửa chính tả không còn sửa sai địa danh / họ tên ngoài từ điển và văn bản không dấu (VietSpell.java +
  .swift, `make_spell_cases.py` có trang đáp án, `check_spell.py` mới, bước mới trong android.yml + ios.yml, CLAUDE.md, README).
- `4f3b589` Android: chạm đúp nút mở hộp thoại trên máy chậm không còn mở hai hộp thoại chồng nhau (`Ui.show`,
  `BaseActivity.dispatchTouchEvent`); `run_tests.py` t_double_tap chờ theo điều kiện (`wait_cond`, `activity_windows`).
- `660190e` Word: giữ nhận dạng trên ảnh trang đầy đủ; ngưỡng bước "Word trang lớn" theo số đo thật; tài liệu ghi đúng số đo.
- commit bàn giao (HEAD): chỉ đổi `.test-fix-bug/dang-do-1.7/` (ghi chú này, bản vá Làm phẳng v9 dở, công cụ), không đổi mã.
- Phiên bản không đổi: Android `versionCode 8 / versionName 1.7`, iOS `1.7 (8)`.

## 4. Kết quả CI
- Lượt 38 (Android) / 41 (iOS) trên 53c7775: 5/6 đạt; `ci/android-34` 3/43 vì máy ảo chết ("emulator-5554 not found") — môi trường.
- Lượt **39 / 42 trên 660190e** (có đủ ba commit mã của phiên này):
  - Đạt: `ci/android-build` (kể cả bước `check_spell.py` mới), `ci/android-24` 43/43, `ci/android-34` **43/43** (bước chạm đúp
    đạt), `ci/ios`, `ci/ios-algo` (đối chiếu Java <-> Swift + `check_spell.py` cả hai bản).
  - `ci/android-29`: **30/43**. Bằng chứng: logcat có 350 dòng `OutOfMemoryError ... growth limit 16777216` (heap ứng dụng bị
    chặn ở **16 MB**) từ tiến trình khởi động lúc 11:46:49 trở đi; cùng lượt, API 34 dùng tới 122 MB không lỗi; lượt 38 cùng
    cấu hình máy ảo đạt 43/43. Các bước đỏ đều là bước ngốn bộ nhớ (dựng trang lớn, Làm phẳng, 12 MP, dò ngón tay) hoặc hệ
    quả (trang "đang xử lý" nên Chia sẻ không mở hộp thoại, Xóa thông minh / Đánh dấu không mở). Bước đỏ đầu tiên (11:45,
    "Không thấy nút Word") thì ảnh chụp lúc lỗi vẫn có nút Word, trang 1 hiện ảnh CHƯA cắt mép. Ứng dụng khai
    `largeHeap`, nên giới hạn = `dalvik.vm.heapsize` của máy ảo. **Chưa chứng minh được** là do môi trường (nghi nhất) hay
    do mã mới — mã đổi trong phiên này không đụng đường xử lý ảnh. Việc đầu tiên của phiên sau: đọc lượt chạy lại (dưới).
- Lúc bàn giao đã dispatch lại `android.yml` (đủ ba máy ảo, không `only`) trên commit bàn giao: đọc `ci/android-29`
  (`git fetch origin '+refs/heads/ci/*:refs/remotes/origin/ci/*'`). Nếu API 29 lại đỏ kiểu thiếu bộ nhớ: `grep -c
  "growth limit" logcat.txt` trên cả ba nhánh, so `dalvik.vm.heapsize`; cân nhắc thêm `heap-size` cho bước máy ảo của
  android.yml (reactivecircus) — nhưng trước hết xác định vì sao lượt 38 không bị.
- Số đo "Word trang lớn" lượt 39 giữ nguyên: API 24 206 / 203 / 211, API 34 200 / 202 / 205 (ảnh đầy đủ / ảnh 2400 / file Word,
  trên 217 từ có dấu).

## 5. Việc đã xong trong phiên này (chi tiết để khỏi làm lại)

### 5A. VietSpell — văn bản đúng không bị đổi
- Nguyên nhân: từ ngoài từ điển bị coi là chữ đọc sai, mọi phương án rẻ hơn "giữ nguyên" đều được nhận (kể cả bớt chữ cái,
  bỏ dấu đã đọc được); hai phương án cạnh nhau tự làm ngữ cảnh cho nhau ("Đã Là" là từ ghép); âm tiết hiếm đổi không cần
  ngữ cảnh; chữ không dấu luôn bị coi là mất dấu.
- Cách sửa (mô tả đầy đủ trong CLAUDE.md + chú thích `speculative()`): ứng viên mang cờ `V_EDIT / V_INS / V_SUBST / V_IL /
  V_LOSS`; phương án phỏng đoán chỉ nhận khi là từ ghép với âm tiết chắc chắn bên cạnh (`solidSyl`); từ viết hoa ở vị trí
  tên riêng (`nameContext`); `CAP_FREQ`; `skipUnaccented` cho dòng / trang không dấu; "sƠn" -> "sơn".
- Số đo: 4 500 từ tên riêng (thường + HOA): 259 -> **2** từ bị đổi ("GIÁY" -> "GIẤY", "MỶ" -> "MỸ": viết hoa toàn bộ, khác từ
  hay gặp đúng một dấu — hạn chế đã biết, đã ghi trong CLAUDE.md). ML Kit thật ba máy ảo (3 325 từ): không mất lần sửa
  đúng nào, bỏ 3 lần sửa sai. 300 trang lỗi tổng hợp có đáp án: sửa đúng 2 165 -> 2 132, sửa sai thành sai khác 244 -> 196, làm
  hỏng từ đúng 5 -> 5. `check_spell.py`: bản cũ 79 dòng lệch, bản mới 0 (205 dòng giữ nguyên + 20 dòng phải sửa).
- Còn biết (không sửa): "Nguyẽn Văn An" -> "Nguyên Văn An" (đầu vào đã sai, "nguyên văn" là từ ghép); dòng chỉ có chữ
  không dấu từ 3 từ trở lên không còn được thêm dấu (chủ ý); tên riêng viết thường / tên riêng đứng đầu dòng một mình vẫn
  có thể bị sửa dấu.
- Công cụ đo (trong `cong-cu/java/`, biên dịch kèm lớp lõi; chạy với `LC_ALL=C.UTF-8` nếu truyền chữ có dấu qua tham số):
  `SpellEval <vispell.txt> <file...>` (in từng từ bị đổi; file .tsv của ML Kit hoặc file văn bản, trang ngăn bằng `=====`),
  `SpellAcc <vispell.txt> <cases.tsv> <truth.tsv>` (đúng / sai so với đáp án; sinh bằng `thu-nghiem/make_spell_truth.py <ra>
  300`), `core/SpellDbg` (trạng thái + ứng viên của một từ), `core/PairQ` (mức từ ghép của cặp âm tiết), `SpellTry`.
  Dữ liệu ML Kit thật: `ci/android-<api>:word_debug*/p0*.tsv`.

### 5B. Chạm đúp "Chia sẻ" (API 34)
Lỗi thật trên máy chậm: `Ui.show` chặn theo thời gian tính từ lúc BẮT ĐẦU mở, `d.show()` lâu hơn 350 ms thì lần chạm thứ hai
lọt. Sửa: mốc lấy lúc hiện xong + `BaseActivity.dispatchTouchEvent` bỏ cử chỉ bắt đầu trước lúc hộp thoại hiện xong. Lượt 39:
API 24 / 34 đạt bước này; API 29 đỏ "không mở hộp thoại" là hệ quả thiếu bộ nhớ (trang đang xử lý), không phải bộ chặn.

### 5C. Nhận dạng trên ảnh đầy đủ
Giữ: chữ thường 9-10 pt ở ảnh 2400 chỉ cao ~13 điểm ảnh (ML Kit cần từ 16); trang tổng hợp in rõ không cho thấy khác biệt
(+3 / +1 / -2 trên 217) nhưng cũng không hại. Bài test: ảnh đầy đủ chỉ lỗi khi kém hơn ảnh 2400 quá 6 từ; file Word >= 88%.

## 6. Việc đang dở: Làm phẳng giữ chữ in mờ / bút chì / gạch chân biểu mẫu
- Lỗi và thiết kế bản thử v8: như ghi chú cũ — ngoài mặt nạ giữ mọi thứ thành trắng nên chữ nhạt đều (không có lõi nét) mất
  cả đoạn; v8 giữ tông Thần kỳ ngoài mặt nạ, chỉ xoá ô vết bẩn nhận ra được (`dirtBlocks`, hằng `DIRT_*`).
- **Bản v9 dở** = `lam-phang-giu-chu-mo-v9-dang-do-java.patch` (áp được lên HEAD: `git apply`; CHỈ `Flatten.java`, +504 / -7
  dòng). Do một agent con làm tiếp từ v8 rồi bị dừng giữa chừng (~45 phút): **chưa commit, chưa ai rà mã, agent chưa viết
  báo cáo** — phải đọc lại diff trước khi tin. Khác v8: quầng mờ sát nét mực không tính vào cụm vết bẩn, vạch mảnh chạy
  tới mép phải còn thấy ở quãng sát mép, thêm hằng `DIRT_HALF / DIRT_MEM / DIRT_SIDE`, bỏ `DIRT_PASSES`.
- Số đo tại chỗ (tôi tự chạy lại sau khi agent dừng, phông như CI):

  | | Bản gốc (HEAD) | v8 | v9 dở |
  |---|---|---|---|
  | EvalFlatten bộ wavy 1400 | 88/88 (`wv_crumple` 1,47%) | 87/88 (`wv_crumple` 1,65%) | **88/88** (`wv_crumple` 1,50% — SÁT ngưỡng 1,5%) |
  | Ca hồi quy 1000 / 1400 / 2000 | 83/83 x 3 | 83/83 x 3 | **83/83 x 3** |
  | EvalRetouch / EvalKeep | 76/76, 41/41 | chưa chạy | **76/76, 41/41** |
  | Chữ in mờ 25-50% (trang phẳng + gợn sóng, 1400): điểm mực mất | 0,04-15,4% | 0,00% | **0,00%** |
  | Gạch chân biểu mẫu trên trang có nếp gấp (ca đối kháng, 1400): độ liền thấp nhất | 81,7-85,0%; một ca 1,9% | 87,7-88,2%; 1,9% | **94,3-100%** |
  | Chữ mờ NẰM NGAY trên vệt nếp gấp (ca đối kháng): chữ mờ mất | 46-100% | 10,8-51,6% | 10,8-51,6% (chưa giải quyết) |

- CHƯA làm: (1) rà diff v9; (2) thêm ca hồi quy vào `tests/tools/make_flatten_cases.py` + kiểm tra trong `EvalFlatten` (chữ in
  mờ / bút chì trang phẳng + gợn sóng; biểu mẫu gạch chân liền trên trang gợn sóng / có nếp gấp — lấy từ
  `cong-cu/thu-nghiem/make_faint.py`, `hunt_cases.py` và `cong-cu/lam-phang-v9/adv_cases.py`; ca mới phải ĐỎ với bản gốc, ĐẠT
  với bản sửa ở cả ba cỡ); (3) port `Flatten.swift` 1-1, bước `cmp` trùng tuyệt đối; (4) đủ bộ `localtests.sh` + fuzz hai
  phía; (5) cập nhật CLAUDE.md / README / android/README (câu "trắng ngoài mặt nạ" đổi thành "giữ tông Thần kỳ ngoài mặt nạ,
  chỉ xoá vết bẩn nhận ra được"); (6) cân nhắc biên an toàn cho `wv_crumple` (1,50% so với ngưỡng 1,5%: bộ sinh ảnh đổi
  phiên bản numpy / Pillow là có thể lật) — KHÔNG nới ngưỡng, tìm cách bắt thêm mẩu vệt.
- Chữ mờ nằm ngay trên vệt nếp gấp vẫn mất 10-50%: ca khó, có thể để là hạn chế đã biết (ghi vào tài liệu) nếu không xử lý
  được mà không làm lại vệt nếp gấp.
- Công cụ của agent ở `cong-cu/lam-phang-v9/` (`adv_cases.py <repo>/tests/tools <ra> <cỡ>`: 11 ca đối kháng; `EvalAdv <thư-mục>`:
  chữ mờ mất / độ liền gạch chân / nền bẩn; `core/DirtBridge.java` cần bản v9; `evalall.sh`, `build.sh`, `cmpres.py` còn ghi
  cứng đường dẫn thư mục tạm của phiên cũ — sửa lại trước khi dùng).
- Các điểm yếu khác của Làm phẳng (F3-F8) trong `BAO-CAO-AGENT.md` mục 1: chưa đụng tới.

## 7. Nguyên nhân Word sai chính tả (để báo người dùng khi giao bản 1.7)
1. Bản in gốc đã sai dấu ở một số chữ (phông cũ: "Óng" thay "Ống"...) — bộ nhận dạng nào cũng đọc như vậy.
2. ML Kit (mô hình La-tinh) không có mô hình ngôn ngữ tiếng Việt: mất / nhầm dấu -> đã thêm bộ sửa chính tả `VietSpell`
   (trên file của người dùng 41 từ sai còn 18, trong đó 10 từ là "Ống" in sai từ gốc); phiên này sửa nốt lỗi nó đổi sai tên
   riêng / địa danh / văn bản không dấu.
3. Bộ lọc Làm phẳng cũ xoá dấu thanh, làm đứt đường kẻ trước khi nhận dạng -> đã sửa (e255367, bf1d9e9).
4. Ảnh trang 3508 bị thu về 2400 trước khi nhận dạng -> nay nhận dạng trên ảnh đầy đủ (lợi ích chưa đo được trên trang in rõ).
5. iOS Vision: cấu hình đúng, không đổi.

## 8. Việc còn lại theo thứ tự
1. Đọc lượt Android chạy lại trên commit bàn giao; kết luận API 29 (mục 4).
2. Làm phẳng (mục 6): rà v9 -> ca hồi quy -> port Swift -> đủ bộ tại chỗ -> commit. Không xong thì quyết định để bản sau và
   ghi là hạn chế đã biết (chữ in mờ đều bị Làm phẳng xoá, Thần kỳ thì còn).
3. Gọi agent `qa-toan-dien:test-fix-bug` — PHẢI truyền `model: "fable"` (hoặc `"opus"`); lời giao việc nêu nhánh, phạm vi
   (VietSpell, Làm phẳng, chạm đúp, Word), thời lượng, và các lỗi đã lọt (địa danh, chữ in mờ). Agent cập nhật sổ tay
   `.test-fix-bug/` TRƯỚC lượt CI cuối (nội dung cần ghi: `BAO-CAO-AGENT.md` mục 4 + mục 9 dưới đây).
4. Xoá `.test-fix-bug/dang-do-1.7/` (trước lượt CI cuối), cập nhật tài liệu.
5. Lượt CI cuối đủ bước (android.yml không `only` + ios.yml) trên đúng HEAD cuối: sáu nhánh `ci/*` đều `status=success`,
   không commit thêm sau đó.
6. `tests/tools/make_release.sh 1.7 <thư-mục-ra> <gói>/khoa-ky/quettailieu.jks` rồi gửi người dùng APK + IPA, kèm báo cáo
   nguyên nhân (mục 7) và các hạn chế đã biết.
7. Hỏi người dùng: `vispell.txt` lấy tần suất từ wordfreq nên mang giấy phép **CC BY-SA 4.0** (README đã ghi nguồn) — có
   chấp nhận không.

## 9. Kinh nghiệm cần ghi vào sổ tay `.test-fix-bug/` (chưa ghi)
- Bộ sửa chính tả sau OCR: mọi thay đổi quy tắc phải chạy danh sách tên riêng ngoài từ điển (thường + HOA) với khẳng định
  "văn bản đúng không được đổi" VÀ dữ liệu bộ nhận dạng thật để không mất lần sửa đúng; bộ lỗi tổng hợp không có tên riêng
  nên không bắt được (bằng chứng: 259 từ bị đổi mà bộ cũ vẫn xanh).
- Bộ chặn chạm đúp theo thời gian phải tính từ lúc việc đầu XONG, không phải lúc bắt đầu; máy ảo chậm mới lộ.
- Máy ảo API 29 trên CI có lượt heap ứng dụng chỉ 16 MB: dấu hiệu là hàng loạt bước "hết thời gian chờ xử lý" + logcat
  `growth limit 16777216` — xem logcat trước khi nghi sản phẩm (nếu lượt chạy lại xác nhận là môi trường).
- Công cụ đọc file ca thử: `Files.readAllLines` (Java) và `open()` mặc định (Python) tách dòng ở cả `\r` nằm trong từ rác —
  đọc byte rồi tách theo `\n`. Java nhận tham số có dấu cần `LC_ALL=C.UTF-8`.
- Agent con làm việc dài nên được yêu cầu commit / ghi báo cáo theo từng mốc: bị dừng giữa chừng thì không mất dấu vết.

## 10. Môi trường cho phiên mới (máy cloud, environment "quet-tl")
- Swift 5.10.1: tải `https://download.swift.org/swift-5.10.1-release/ubuntu2404/swift-5.10.1-RELEASE/swift-5.10.1-RELEASE-ubuntu24.04.tar.gz`,
  giải nén vào `/opt/swift510` (`tar -xzf ... -C /opt/swift510 --strip-components=1`), `PATH=/opt/swift510/usr/bin:$PATH`.
- `apt-get install -y aapt apksigner zipalign android-sdk-platform-23 tesseract-ocr tesseract-ocr-vie hunspell-vi` (phông
  DejaVu + Liberation, LibreOffice, poppler, pypdf, numpy, pillow đã có sẵn trên máy lần này — vẫn nên kiểm `fc-list`).
- `cong-cu/localtests.sh <repo> <thư-mục-tạm> [bước...]` (bước: synth retouch flatten keep word fuzz salgo sfuzz cmp cmpword;
  đủ bộ ~17 phút; `cmpword` nay có thêm `cw-spell`). Mốc trên 53c7775: TỔNG fail=0 (Làm phẳng 88/88 + 83/83 x 3, EvalKeep
  41/41, Retouch 76/76, Word 284 + 159, fuzz 163 582 / 137 982, đối chiếu 172 ảnh trùng). Trên HEAD mã mới: word, fuzz,
  sfuzz, cmpword đã chạy lại, fail=0.
- `cong-cu/android_compile.sh <repo> <tạm>`, `cong-cu/flat_quick.sh <lớp> <thư-mục-dữ-liệu>`, `cong-cu/ev.py`.
- CI chỉ chạy bằng workflow_dispatch (công cụ GitHub MCP `actions_run_trigger`, ref = nhánh); dispatch mới huỷ lượt đang
  chạy cùng workflow + ref; kết quả đọc ở các nhánh `ci/*` (Android ~50 phút, iOS ~15 phút).
- Dữ liệu thật của người dùng (PDF / Word mẫu) chỉ có ở máy của phiên `session_014gA7wa9M8LKvaxhCMd28dz`.
- Commit: thông điệp tiếng Việt theo mẫu Triệu chứng / Nguyên nhân / Cách sửa / Kiểm thử; không ghi tên mô hình; đuôi
  `Co-Authored-By: Claude <noreply@anthropic.com>` + `Claude-Session: <đường dẫn phiên>`.

## 11. Nội dung gói
```
HANDOFF.md            tệp này
BAO-CAO-AGENT.md      báo cáo của agent test-fix-bug lượt 1 (F1-F8 của Làm phẳng; V1 đã sửa xong ở 507bb74)
dang-do/              lam-phang-giu-chu-mo-v9-dang-do-java.patch (mới nhất, chưa rà), lam-phang-giu-chu-mo-v8-java.patch (mốc cũ)
cong-cu/              localtests.sh, android_compile.sh, flat_quick.sh, ev.py, java/ (đo chính tả + gỡ rối Làm phẳng),
                      thu-nghiem/ (bộ sinh ca thử), lam-phang-v9/ (ca đối kháng + công cụ của agent Làm phẳng)
khoa-ky/quettailieu.jks   KHOÁ KÝ GỐC — giữ riêng, KHÔNG commit (SHA-256 chứng thư c624003c…79aad5)
```
(Trong repo: cùng nội dung ở `.test-fix-bug/dang-do-1.7/`, không có khoá ký; hai bản vá nằm ngay trong thư mục đó.)
