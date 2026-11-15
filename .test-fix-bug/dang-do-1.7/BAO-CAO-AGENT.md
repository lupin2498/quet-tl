# Báo cáo của agent test-fix-bug lúc dừng (15/11/2026, ~10:30 UTC)

Agent chạy từ ~06:27 tới ~07:00 UTC thì dừng vì hết hạn mức sử dụng 5 giờ; 10:23 UTC được gọi lại chỉ để viết báo cáo này.
Lưu ý của phiên chính: phần Làm phẳng (4 file) agent nói "đã xong" ĐÃ được commit thành `7279053`; phần VietSpell dở KHÔNG
commit — lưu ở `vietspell-dia-danh-dang-do-java.patch`, `VietSpell.java` trong repo vẫn là bản gốc.
S = thư mục scratchpad của phiên (không còn ở phiên mới); các bộ sinh / đầu vào cần thiết đã chép vào gói bàn giao
(`cong-cu/thu-nghiem/`).

## 1. Lỗi / điểm yếu đã phát hiện
Tái hiện Làm phẳng: `python3 cong-cu/thu-nghiem/hunt_cases.py <repo>/tests/tools <ra> <cỡ>` (28 trang wv_h_* / wv_flat_h_*;
`ONLY=<tên>` để lọc) rồi `java -cp <lớp> EvalFlatten <ra>`. Chưa chạy cỡ 600 và 3508.
- F1 [Trung bình, ĐÃ SỬA — commit 7279053] Trang biểu mẫu PHẲNG có nhãn + dòng chấm / gạch chân bị nắn méo (textLines nối
  nhãn với dòng chấm thành một dòng có bậc). Dịch tối đa 3,0 / 4,1 / 5,0 -> 1,7 / 1,7 / 2,3 px ở cỡ 1000 / 1400 / 2000.
- F2 [Cao, CHƯA SỬA] Gạch chân liền mảnh của biểu mẫu trên trang GỢN SÓNG bị xoá: độ liền 4,0% (2000), 82,2% (1400), 86,6%
  (1000); trang phẳng còn đủ (trang `wv_h_form`). Bản thử "giữ chữ mờ" của phiên chính (quy tắc vạch chạy tới mép mới là nếp
  gấp) giữ được loại này.
- F3 [Trung bình, chưa sửa] Trang chữ nhạt đều gợn sóng (`wv_h_lighttext`): không nắn ở cả ba cỡ (field = null) vì
  textHeight trên mặt nạ chặt không thấy chữ.
- F4 [Thấp-TB, chưa sửa] Biểu mẫu gợn sóng cỡ 2000: hàng dòng chấm còn cong (lệch TB 10,16 -> 3,58 trước sửa F1, 4,01 sau;
  lệch max 15,0 -> 21,2). Ở cỡ 1000 lệch TB 1,84 (ngưỡng 1,77). Các ca này không nằm trong repo.
- F5 [Thấp, chưa sửa] Khung trang đơn 2 ngang + 2 dọc (`wv_h_frame`): hai nét dọc không được nắn (6,38 -> 6,38 ở 1400); khung
  đôi nắn một phần (6,06 -> 3,66).
- F6 [Thấp, chưa sửa] Bảng thấp 1 hàng không chữ (`wv_h_twotables`): nét dọc liền 71,2% ở cỡ 1000.
- F7 [Thấp] Sát ngưỡng 90% ở cỡ 1000: `wv_h_fadeleft` 89,1%, `wv_h_faintrules` 87,1%.
- F8 [Thấp] Xoay ngang: `wv_h_allfaint`, `wv_h_grid` (1400) không nhận ra hướng; biểu mẫu phẳng thưa chữ xoay ngang bị nắn ~5 px.
- Không thấy lỗi ở ba cỡ: bảng không viền ngoài, in mờ phía dưới, cả trang nhạt 0,45, kẻ mảnh 1 px xám, con dấu + chữ ký đè
  bảng không viền.
- Bộ lọc kết hợp: không thấy lỗi (rà Enhancer / Processor / EditorActivity, chạy 11 tổ hợp có Làm phẳng). Ba điểm theo thiết
  kế cần biết: Làm phẳng + bộ lọc tông thì vệt nếp gấp còn lại; nút "Gỡ bỏ" ngón tay thay cả tập kết hợp bằng Thần kỳ; trạng
  thái bảng lọc không lưu khi màn hình dựng lại (bộ lọc đã lưu, chỉ mất quyền Huỷ).
- V1 [CAO, SỬA DỞ] VietSpell sửa SAI địa danh / họ tên ngoài từ điển vốn đọc đúng:
  - "Đắk Lắk" -> "Đã Là", "UBND TỈNH ĐẮK LẮK" -> "UBND TỈNH ĐÃ LÀ", "Bắc Kạn" -> "Bắc An"
  - "Krông Pắc" -> "Rộng Pác", "Ia Grai" -> "là Grai", "H'Hen Niê" -> "Niên", "Đăk Tô" -> "Đã Tô"
  - "Kon Plông" -> "Kon Lông", "Chư Păh" -> "Chư Pa", "Cư Jút" -> "Cư Út", "Pác Nặm" -> "Pác Năm"
  Không bị (35 dòng thử): họ tên Kinh, mã hàng, số, viết tắt, tiếng Anh, email, địa danh miền xuôi / Tây Bắc.
  Tái hiện: đưa các dòng trên qua `cong-cu/java/SpellTry.java` (biên dịch kèm lớp lõi) với `android/app/src/main/assets/vispell.txt`.

## 2. Phần VietSpell dở (`vietspell-dia-danh-dang-do-java.patch`, chỉ Java)
Thêm cờ `V_SPEC` / `V_IL` (đóng vào caseOut / cCase, `CASE_MASK`), `extraMark()`, `Tok.nextCap`. Trong `decode`, từ ngoài từ
điển chỉ nhận phương án phỏng đoán (bớt / thêm chữ cái, bỏ dấu đã đọc được) khi ngữ cảnh >= `CTX_SUPPORT`; I -> l không dùng
khi từ sau viết hoa. Biên dịch được, mới thử bằng SpellTry.
- Đã hết sai: Ia Grai, Niê, Đăk Tô / Hà / Glei, Đắk Nông, Đắk Mil, Kon Plông, Búk, Jút, Nặm.
- CÒN SAI: "Đắk Lắk" -> "Đã Là" (kể cả chữ hoa), "Bắc Kạn" -> "Bắc An", "Krông" -> "Rông", "Pắc" -> "Pác", "Chư Păh" -> "Pa",
  "Chư Prông" -> "Rông". Chưa xác minh nguyên nhân; nghi hai phương án phỏng đoán cạnh nhau tự làm ngữ cảnh cho nhau qua
  thưởng cặp (thử không tính thưởng cặp / bộ nhớ đệm khi âm tiết bên cạnh cũng là phương án phỏng đoán; xem `correctLines` lặp
  3 lượt có biến chữ vừa sửa thành bằng chứng không).
- CHƯA port sang `VietSpell.swift`, CHƯA chạy EvalWord / check_docx / cmpword / fuzz, chưa có ca hồi quy (nên thêm ca địa danh
  / họ tên phải giữ nguyên — kể cả chữ hoa toàn bộ — vào `make_spell_cases.py`).

## 3. CI trên 6d1a51f
- Bước đỏ API 34 "Chạm đúp không mở trùng màn hình" ("Chạm đúp 'Chia sẻ' mở hai hộp thoại chồng nhau"): CHƯA kết luận; nghi
  lỗi bài test / môi trường — ảnh `screens/116_double_tap_share.png` (1,2 s sau chạm đúp) chỉ thấy MỘT hộp thoại; bài test
  suy ra "hai hộp thoại" chỉ vì sau Back + 0,8 s (chờ cố định) vẫn còn hộp thoại; API 24 / 29 cùng lượt đạt. Chưa xem
  `ui/FAIL_...xml` và `screens/117_FAIL_...png`. Nên làm bền bài test (chờ điều kiện sau Back, đếm cửa sổ hộp thoại bằng
  `dumpsys window`); nếu thật có hai hộp thoại thì sửa `DocumentActivity`.
- "Chuyển sang Word trang lớn" (217 từ có dấu): API 24: ảnh đầy đủ 206 / ảnh 2400 203 / file Word 211 (51,8 s); API 29: 204 /
  203 / 206 (58,5 s); API 34: 200 / 202 / 205 (67,5 s). Với ML Kit thật, ảnh đầy đủ KHÔNG hơn rõ rệt ảnh 2400.
- SelfTest iOS `checkWordHires`: 4 PASS (ảnh kết quả và ảnh nhận dạng dài 2909, 159 từ, bảng 13 x 5, khớp 9/10 cụm, 5999 ms).
  Hoá đơn iOS: bảng 12 x 6, chữ viết tay 14/14, 2 hình; lượt 2: +34 từ, 14/14.

## 4. Nội dung lẽ ra ghi vào sổ tay `.test-fix-bug/`
- `git fetch --depth 1 origin <nhánh>` làm repo thành bản nông; khôi phục bằng `git fetch --unshallow origin`; kiểm bằng
  `git rev-parse --is-shallow-repository`.
- Kinh nghiệm chung: bộ sửa chính tả sau OCR phải được thử bằng danh sách tên riêng / địa danh ngoài từ điển (Đắk Lắk, Bắc
  Kạn, Krông, Ia, Niê), cả chữ hoa toàn bộ, với khẳng định "văn bản đúng không được đổi".
- Kinh nghiệm chung: bộ nắn trang phải có ca trang PHẲNG chứa phần tử thấp hơn dòng chữ (dòng chấm, gạch chân); đo dịch tối
  đa trên trang phẳng (bằng chứng: `wv_flat_form` 3/6 -> 6/6).
