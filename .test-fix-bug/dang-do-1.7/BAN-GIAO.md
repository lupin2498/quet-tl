# BÀN GIAO "QUÉT TÀI LIỆU" — bản 1.7 đang làm dở (phiên 15/11/2026)

> Ghi chú bàn giao giữa các phiên Claude Code (bản sao của gói zip gửi người dùng). Người dùng muốn trả lời **ngắn gọn, tiếng Việt, chỉ
> làm đúng việc được yêu cầu, không bàn thêm**.

- Phiên này: https://claude.ai/code/session_014gA7wb3yhoWiYwqJxv3pUD (nối tiếp `session_014gA7wa9M8LKvaxhCMd28dz`).
- Repo `lupin2498/quet-tl`, nhánh làm việc **`claude/continue-session-6084o5`** — mọi thứ đã push, kể cả bản sao các file
  của gói này (trừ khoá ký) ở `.test-fix-bug/dang-do-1.7/`.
- Đọc `CLAUDE.md` + `.test-fix-bug/` trong repo trước. Gói bàn giao cũ `QuetTaiLieu-ban-giao.zip` (lịch sử tới bản 1.3, ảnh
  thật, bộ cài cũ) KHÔNG bắt buộc — khoá ký nằm trong gói zip bàn giao gửi người dùng (`khoa-ky/quettailieu.jks`), không có trong repo.

## 1. Yêu cầu của người dùng đang thực hiện (bản 1.7)
1. Tìm nguyên nhân file Word sai chính tả và sửa luồng chuyển sang Word để lần sau không bị nữa (không cần sửa file đã gửi).
2. Sửa + nâng cấp bộ lọc **Làm phẳng**: không biến dạng, không mất nét chữ, chất lượng ngang **Thần kỳ**.
3. Cho phép **kết hợp nhiều bộ lọc** trên một ảnh.
4. Gọi agent `qa-toan-dien:test-fix-bug`.
5. Xuất lại bộ cài APK + IPA (bản 1.7, build 8).

## 2. Trạng thái tóm tắt
| Hạng mục | Trạng thái |
|---|---|
| Kết hợp nhiều bộ lọc (Android + iOS) | Xong (e255367, phiên trước); CI đạt; agent rà không thấy lỗi |
| Làm phẳng: giữ dấu thanh, nắn ảnh gốc rồi làm rõ tông Thần kỳ | Xong (e255367) |
| Làm phẳng: bảng có viền in mờ mất đường kẻ ở ảnh 1000 / 2000 px | **Đã sửa** (bf1d9e9), CI đạt; phiên trước kiểm trên trang bảng thật: không kém |
| Làm phẳng: trang biểu mẫu phẳng (dòng chấm / gạch chân) bị nắn méo | **Đã sửa** (7279053, agent), đủ bộ kiểm thử tại chỗ đạt; CI trên commit này đang chạy lúc bàn giao |
| Làm phẳng: chữ IN MỜ ĐỀU / chữ bút chì bị xoá hẳn (Thần kỳ thì còn) | **ĐANG DỞ** — bản thử Java đạt gần hết kiểm thử (mục 5A) |
| Làm phẳng: gạch chân liền mảnh của biểu mẫu trên trang gợn sóng bị xoá | Chưa sửa — bản thử 5A giữ được loại này |
| Sửa chính tả chữ nhận dạng (VietSpell, Java + Swift) | Xong (b55cfd6, 380063d, 1b0abea), CI đạt — **NHƯNG có lỗi mức cao: sửa SAI địa danh ngoài từ điển** ("Đắk Lắk" -> "Đã Là", "Bắc Kạn" -> "Bắc An"...), phần sửa đang dở (mục 5B) |
| Nhận dạng chữ trên ảnh trang đầy đủ thay vì ảnh 2400 | Xong (6d1a51f), CI đạt — **số đo không cho thấy lợi ích** (mục 4): cần quyết định giữ / gỡ |
| Agent test-fix-bug | Chạy ~35 phút thì dừng vì hết hạn mức sử dụng 5 giờ; báo cáo: `BAO-CAO-AGENT.md` |
| CI đủ bước | Trên 6d1a51f: 5/6 nhánh đạt, `ci/android-34` đỏ 1 bước (mục 4). Trên HEAD mới: đã dispatch lúc bàn giao, CHƯA có kết quả |
| Xuất bộ cài 1.7 | **Chưa** |

## 3. Repo
- Commit của phiên này trên `claude/continue-session-6084o5` (sau e255367 + 3 commit VietSpell của phiên trước):
  - `bf1d9e9` Làm phẳng: bảng có đường viền in mờ không còn mất đường kẻ; kiểm thử xem trước Xóa thông minh.
  - `6d1a51f` Word: nhận dạng chữ trên ảnh trang đầy đủ (Android ML Kit, iOS Vision); kiểm thử trang lớn; tài liệu.
  - `7279053` Làm phẳng: trang biểu mẫu phẳng có dòng chấm / gạch chân không còn bị nắn méo (agent test-fix-bug).
  - commit bàn giao (HEAD): chỉ thêm `.test-fix-bug/dang-do-1.7/` (ghi chú + bản vá dở), không đổi mã.
- Phiên bản: Android `versionCode 8 / versionName 1.7`, iOS `1.7 (8)`, `build_apk.sh` mặc định 1.7 (8).

## 4. Kết quả CI trên 6d1a51f (Android lượt 37, iOS lượt 40)
- Đạt: `ci/android-build` (Gradle + ML Kit + mọi kiểm thử JVM), `ci/ios-algo`, `ci/ios` (SelfTest, gồm `checkWordHires` 4 PASS),
  `ci/android-24` 43/43, `ci/android-29` 43/43.
- `ci/android-34`: **42/43** — đỏ bước cũ "Chạm đúp không mở trùng màn hình" (`Chạm đúp 'Chia sẻ' mở hai hộp thoại chồng
  nhau`). Chưa kết luận; agent nghi bài test / môi trường (ảnh `screens/116_double_tap_share.png` chỉ thấy MỘT hộp thoại; bài
  test suy ra "hai hộp thoại" vì sau Back + 0,8 s vẫn còn hộp thoại; API 24 / 29 cùng lượt đạt). Chưa xem `ui/FAIL_...xml`,
  `screens/117_FAIL_...png`.
- Bước mới "Chuyển sang Word trang lớn" (trang A4 300 dpi chữ 9,5 pt, 217 từ có dấu), ML Kit thật:

  | Máy ảo | Nhận dạng trên ảnh đầy đủ (3508) | Trên ảnh 2400 (như cũ) | Trong file Word (sau VietSpell) |
  |---|---|---|---|
  | API 24 | 206 | 203 | 211 |
  | API 29 | 204 | 203 | 206 |
  | API 34 | 200 | 202 | 205 |

  => ảnh đầy đủ KHÔNG hơn rõ rệt (+3 / +1 / -2 trên 217) trong khi thời gian nhận dạng tăng. Cần quyết định: gỡ (về 2400) hoặc
  đo thêm trên trang thật rồi mới giữ. VietSpell có ích rõ (+3..+8 từ).
- Số khác: "Word" 2 trang 27-29/40 lần đúng cả dấu; hoá đơn bảng 12 x 6, chữ viết tay trong ô 13-14/14.

## 5. Việc đang dở (bản vá trong `.test-fix-bug/dang-do-1.7/`)

### 5A. Làm phẳng xoá chữ in mờ đều / chữ bút chì — bản thử "giữ như Thần kỳ, chỉ xoá vết bẩn nhận ra được"
- Lỗi: ngoài mặt nạ giữ (lõi nét + vùng quanh chữ ĐẬM + lưới bảng) mọi thứ thành trắng; chữ nhạt đều không có lõi nên mất cả
  đoạn. Trang tổng hợp có đoạn in mờ (35% độ đậm) + dòng ngày tháng nghiêng mờ + 3 dòng "bút chì": Thần kỳ còn đủ, Làm phẳng
  mất 15,4% điểm mực ở cỡ 1400, 6,5% ở 2400, 11-12% trên trang gợn sóng (đo kiểu EvalKeep). Ảnh thật mờ cũng bị.
- Bản thử: `.test-fix-bug/dang-do-1.7/lam-phang-giu-chu-mo-v8-java.patch` (áp được lên HEAD; CHỈ `Flatten.java`, chưa port Swift):
  - mặt nạ giữ hai mức (2 = nét mực của bản sao đã làm sạch / đường kẻ lưới, 1 = vùng quanh chữ); `sampleMask` trả mức lớn nhất;
  - `enhance`: điểm ngoài mặt nạ giữ nguyên tông Thần kỳ, chỉ thành trắng khi thuộc ô vết bẩn của `dirtBlocks`;
  - `dirtBlocks` (hằng `DIRT_*`): cụm điểm hơi tối ngoài mặt nạ (bỏ quầng mờ sát nét mực) là vết bẩn khi (a) rộng cả hai chiều
    > 5 cỡ chữ (mạng nếp gấp, bóng), (b) dài > 12 cỡ chữ mà không thẳng mảnh, (c) dải chéo dài (> 2,5 cỡ chữ, lệch trục > ~10
    độ), (d) khúc vạch mảnh mà kéo dài theo hướng của nó thì chạy tới mép ảnh / tới vết bẩn khác (`runOut`, `markPath`) — vệt
    nếp gấp và dòng kẻ giấy vở chạy suốt trang; gạch chân biểu mẫu, đường kẻ rời dừng giữa trang nên được GIỮ; cụm gọn cỡ chữ
    luôn được giữ.
- Kết quả bản thử (Java, phông như CI, trên 6d1a51f): chữ in mờ mất **0,00%** ở mọi ca; ca hồi quy 77/77 ở cả ba cỡ 1000 /
  1400 / 2000; bộ `make_wavy_images` 87/88 — còn **1 kiểm tra đỏ**: `wv_crumple` "hết vệt nếp gấp" 1,65% (ngưỡng 1,5%; bản hiện
  tại 1,47%): còn vài mẩu vệt nếp gấp ngắn trong ô bảng / cạnh chỗ giao nhau. EvalRetouch / EvalKeep / fuzz CHƯA chạy lại.
- Còn phải làm: (1) xử lý nốt `wv_crumple` (hoặc cân nhắc lại ngưỡng — đánh đổi "không bao giờ xoá chữ mờ" lấy vài mẩu vệt
  nếp gấp); (2) thêm ca hồi quy chữ in mờ / bút chì + gạch chân biểu mẫu gợn sóng vào `make_flatten_cases.py` và kiểm tra
  trong EvalFlatten / EvalKeep (bộ sinh thử `.test-fix-bug/dang-do-1.7/cong-cu/thu-nghiem/make_faint.py`, `hunt_cases.py`; đo bằng `.test-fix-bug/dang-do-1.7/cong-cu/java/
  KeepCmp.java`); (3) port Swift 1-1, đối chiếu Java ↔ Swift phải trùng; (4) chạy đủ bộ tại chỗ (`.test-fix-bug/dang-do-1.7/cong-cu/localtests.sh`) rồi
  CI; (5) cập nhật CLAUDE.md / README (đoạn mô tả Flatten: "trắng ngoài mặt nạ" sẽ đổi).
- Chưa sửa: trang chữ nhạt đều gợn sóng không được nắn (textHeight trên mặt nạ chặt không thấy chữ).

### 5B. VietSpell sửa sai địa danh / họ tên ngoài từ điển (mức CAO — nên sửa trước khi phát hành)
- "Đắk Lắk" -> "Đã Là", "UBND TỈNH ĐẮK LẮK" -> "UBND TỈNH ĐÃ LÀ", "Bắc Kạn" -> "Bắc An", "Krông Pắc" -> "Rộng Pác", "Ia Grai" ->
  "là Grai", "Chư Păh" -> "Chư Pa"... (họ tên Kinh, mã hàng, số, viết tắt, tiếng Anh, địa danh miền xuôi không bị).
- Phần sửa dở của agent: `.test-fix-bug/dang-do-1.7/vietspell-dia-danh-dang-do-java.patch` (chỉ Java, biên dịch được, CHƯA port Swift, chưa
  chạy kiểm thử): đã hết sai một phần (Ia Grai, Niê, Đăk Tô, Đắk Nông, Kon Plông...), CÒN SAI "Đắk Lắk", "Bắc Kạn", "Krông",
  "Pắc", "Chư Păh". Chi tiết + hướng xử lý: `BAO-CAO-AGENT.md` mục 2. Đầu vào thử: `.test-fix-bug/dang-do-1.7/cong-cu/thu-nghiem/in1.txt`, `in2.txt`
  (chạy qua `.test-fix-bug/dang-do-1.7/cong-cu/java/SpellTry.java`).
- Không kịp sửa thì phải báo người dùng đây là hạn chế đã biết.

### 5C. Các điểm yếu khác của Làm phẳng do agent tìm ra (chưa sửa): xem `BAO-CAO-AGENT.md` mục 1 (F3–F8).

## 6. Nguyên nhân Word sai chính tả (để báo người dùng)
1. Bản in gốc đã sai dấu ở một số chữ (tài liệu phông cũ: "Óng" thay "Ống"...) — bộ nhận dạng nào cũng đọc như vậy.
2. ML Kit (mô hình La-tinh) không có mô hình ngôn ngữ tiếng Việt: đọc mất / nhầm dấu (ấ, ố, đ -> d, I / l...). => đã thêm bước
   sửa chính tả `VietSpell` (Android + iOS): trên dữ liệu ML Kit thật của CI 62 -> 85/120 cụm đúng cả dấu; trên file của người
   dùng 41 từ sai còn 18 (10 từ là "Ống" in sai từ gốc), không làm hỏng từ đúng trong file đó (nhưng xem lỗi địa danh 5B).
3. Bộ lọc Làm phẳng cũ xoá dấu thanh, làm đứt đường kẻ trước khi nhận dạng => đã sửa (e255367, bf1d9e9).
4. Ảnh trang 3508 px bị thu về 2400 px trước khi nhận dạng => đã cho nhận dạng trên ảnh đầy đủ (6d1a51f) nhưng số đo CI không
   cho thấy lợi ích (mục 4).
5. iOS Vision: cấu hình đúng, không đổi.

## 7. Việc còn lại theo thứ tự
1. Đọc kết quả lượt CI trên HEAD (đã dispatch lúc bàn giao): `git fetch origin '+refs/heads/ci/*:refs/remotes/origin/ci/*'`.
2. VietSpell 5B (mức cao): hoàn tất + port Swift + ca hồi quy địa danh, hoặc ghi là hạn chế đã biết.
3. Làm phẳng 5A (chữ in mờ / bút chì, gạch chân biểu mẫu): hoàn tất hoặc quyết định để bản sau.
4. Bước đỏ API 34 ("Chạm đúp 'Chia sẻ'"): làm bền bài test hoặc sửa `DocumentActivity` nếu lỗi thật.
5. Quyết định giữ / gỡ nhận dạng trên ảnh đầy đủ (mục 4); nếu giữ: đặt ngưỡng `t_word_hires` theo số thật.
6. Gọi lại agent `qa-toan-dien:test-fix-bug` — PHẢI truyền `model: "fable"` (hoặc `"opus"`); không truyền thì agent chết ngay
   vì lỗi chọn mô hình. Agent cập nhật sổ tay `.test-fix-bug/` trước lượt CI cuối (nội dung cần ghi: `BAO-CAO-AGENT.md` mục 4).
7. Lượt CI cuối đủ bước (android.yml không truyền `only` + ios.yml) trên đúng HEAD cuối, sáu nhánh `ci/*` đều
   `status=success`, không commit thêm sau đó (xoá `.test-fix-bug/dang-do-1.7/` TRƯỚC lượt này).
8. Xuất bộ cài: `tests/tools/make_release.sh 1.7 <thư-mục-ra> <gói-zip>/khoa-ky/quettailieu.jks` rồi gửi người dùng APK + IPA.
9. Hỏi người dùng (chưa hỏi): dữ liệu sửa chính tả `vispell.txt` lấy tần suất từ wordfreq nên mang giấy phép **CC BY-SA 4.0**
   (README đã ghi nguồn) — có chấp nhận không.

## 8. Môi trường cho phiên mới (máy cloud, environment "quet-tl")
- Swift 5.10.1: tải `https://download.swift.org/swift-5.10.1-release/ubuntu2404/swift-5.10.1-RELEASE/swift-5.10.1-RELEASE-ubuntu24.04.tar.gz`,
  giải nén vào `/opt/swift510` (`tar -xzf ... -C /opt/swift510 --strip-components=1`), `PATH=/opt/swift510/usr/bin:$PATH`.
- `apt-get install -y aapt apksigner zipalign android-sdk-platform-23 fonts-liberation fonts-dejavu-core tesseract-ocr
  tesseract-ocr-vie hunspell-vi libreoffice-writer-nogui poppler-utils`; `pip3 install pypdf` (numpy, pillow có sẵn).
  **Phải có `fonts-dejavu-core`** — thiếu thì trang tổng hợp khác CI (đã từng làm lọt lỗi).
- `.test-fix-bug/dang-do-1.7/cong-cu/localtests.sh <repo> <thư-mục-tạm> [bước...]`: bản sao các bước JVM + Swift của hai workflow (bước: synth retouch
  flatten keep word fuzz salgo sfuzz cmp cmpword; đủ bộ ~17 phút); `.test-fix-bug/dang-do-1.7/cong-cu/android_compile.sh <repo> <tạm>`: biên dịch mã ứng
  dụng Android với android-23.jar; `.test-fix-bug/dang-do-1.7/cong-cu/flat_quick.sh <lớp> <thư-mục-dữ-liệu>`: số đo EvalFlatten bốn bộ;
  `.test-fix-bug/dang-do-1.7/cong-cu/java/*.java` (Run, KeepCmp, SpellTry, core/FlatDbg, core/DirtDbg, core/PrevDbg): biên dịch kèm lớp lõi
  (`javac -cp <lớp> -d <lớp> ...`); `.test-fix-bug/dang-do-1.7/cong-cu/ev.py`: rút gọn file nhật ký phiên khác (list_events).
- CI chỉ chạy bằng workflow_dispatch (công cụ GitHub MCP `actions_run_trigger`, ref = nhánh); dispatch mới huỷ lượt đang chạy
  cùng workflow + ref; kết quả đọc ở các nhánh `ci/*` (Android đủ 3 máy ảo ~50 phút, iOS ~15 phút).
- Dữ liệu thật của người dùng (PDF / Word mẫu của bản 1.7) chỉ có ở máy của phiên `session_014gA7wa9M8LKvaxhCMd28dz`. Phiên đó
  đã kiểm bf1d9e9 trên trang bảng thật: không kém e255367 ở cả ba cỡ 3508 / 2000 / 1200 (dấu thanh đủ, đường kẻ liền, viền
  trái + vùng in mờ còn). Lượt rà soát độc lập VietSpell của phiên đó chưa gửi kết quả.
- Commit: thông điệp tiếng Việt theo mẫu Triệu chứng / Nguyên nhân / Cách sửa / Kiểm thử; không ghi tên mô hình.

## 9. Thư mục này
Bản sao trong repo của gói bàn giao (không có khoá ký): `BAN-GIAO.md` (tệp này), `BAO-CAO-AGENT.md`, hai bản vá dở
(`git apply` lên HEAD), `cong-cu/` (script kiểm thử tại chỗ + công cụ gỡ rối + bộ sinh ca thử). XOÁ thư mục này khi các
việc dở đã xong, trước lượt CI cuối của bản phát hành.
