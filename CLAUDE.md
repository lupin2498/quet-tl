# Quét Tài Liệu — hướng dẫn cho Claude Code

Ứng dụng quét giấy tờ kiểu CamScanner (Android, iOS, web): chụp → tự tìm mép trang → kéo tay cầm chỉnh vùng cắt →
nắn phẳng theo khổ giấy (A4/Letter) → bộ lọc làm rõ chữ (có "Làm phẳng" cho giấy mấp mô / gấp nếp: nắn thẳng dòng chữ,
bảng biểu và chỉ giữ nội dung) → chỉnh sửa (xoá thông minh, đánh dấu, tiêu đề trang, cắt dán; phóng to bằng hai ngón) →
lưu/chia sẻ PDF, JPG, hoặc chuyển sang Word (.docx) giữ nguyên bố cục (nhận dạng chữ trên máy, bảng kẻ thành bảng Word).
Giao diện tiếng Việt.

## Cấu trúc
- `android/` — dự án Android Studio (Java, không thư viện ngoài, minSdk 24, targetSdk 34).
  - `app/src/main/java/vn/quettailieu/scanner/core/` — thuật toán Java thuần, KHÔNG phụ thuộc Android
    (`DocDetector` tìm mép: chọn bốn cạnh trong các đoạn thẳng dò được và bốn mép ảnh; cạnh đi giữa trang bị hạ điểm theo ba
    dấu hiệu MẤT NỘI DUNG — chữ nằm sát ngay phía trong `TEXT_CUT`, cạnh không tới hai góc `END_CUT`, chữ còn chạy tiếp phía
    ngoài trên cùng tờ giấy `LOSS_CUT` —, càng nhiều cạnh là mép ảnh thì các cạnh còn lại càng phải rõ (`BORDER_CUT`), bốn
    cạnh đều là mép ảnh = KHÔNG tìm thấy, giữ cả ảnh: cắt mất chữ tệ hơn nhiều so với còn thừa nền. Chỉnh các hằng này thì đo
    bằng `EvalEdges` trên hạt giống CHƯA dùng để chỉnh; `Geom` hình học + tỷ lệ khổ giấy, `Enhancer` bộ lọc, `Retouch` gỡ ngón tay / xoá thông minh /
    khử nhiễu / làm nét / dọn mép, `Flatten` bộ lọc "Làm phẳng" (bản 1.7): `prepare` làm sạch một BẢN SAO trên hình học gốc
    (chỉ giữ nét mực; vệt nếp gấp còn là vạch thẳng nên nhận ra được) -> mặt nạ giữ (điểm bản sao còn giữ + vùng quanh chữ
    `ZONE_X/ZONE_Y`: dấu thanh, nét nhạt) + dò dòng chữ / đường kẻ bảng uốn lượn, khớp trường dịch chuyển trơn (bình phương
    tối thiểu trên lưới, gradient liên hợp) -> nắn ẢNH GỐC cùng mặt nạ (`remap(..., mask)`; mặt nạ ba mức: 2 nét mực, 1 vùng quanh
    chữ, 0 còn lại) -> `enhance`: tông "Thần kỳ" (`Enhancer.tonePro`, hằng `PRO_*`) cho MỌI điểm, kể cả ngoài mặt nạ (chữ in
    mờ đều, chữ bút chì, gạch chân mảnh của biểu mẫu — không có lõi nét đậm nên không vào mặt nạ — còn như ở Thần kỳ; các bản
    trước để trắng mọi thứ ngoài mặt nạ nên mất cả đoạn in mờ); chỉ ô NHẬN RA là vết bẩn mới thành trắng (`dirtBlocks`, hằng
    `DIRT_*`, xét các cụm điểm hơi tối ngoài mặt nạ: VẠCH mảnh thẳng là vệt nếp gấp / dòng kẻ in sẵn khi kéo dài theo hướng
    của nó — `runOut`, khớp lại liên tục theo điểm của vạch — thì chạy tới mép ảnh, hoặc khi nó chéo quá ~10 độ; gạch chân /
    đường kẻ rời / nét gạch nằm theo dòng chữ và dừng giữa trang là nội dung, kể cả khi nối liền với vệt nếp gấp cắt qua
    (`DIRT_KEEP_PCT`); MẢNG lớn — mạng vệt của giấy nhàu, bóng đổ, vân tay — là vết bẩn trừ phần còn lại gọn cỡ chữ) cùng
    "nút" chỗ hai vệt nếp gấp cắt nhau (`dropKnots`, hằng `KNOT_*`: cụm nhỏ mà bước làm sạch giữ nhầm như chữ — phải nằm
    trên hai dải vết bẩn cắt nhau, nhạt hơn hẳn mực của trang, đứng riêng không sát nội dung nào; nút sát chữ để nguyên).
    Hạn chế đã biết: chữ in mờ nằm NGAY trên vệt nếp gấp mất phần nằm trong dải vệt (10-40% số điểm của dòng đó); nét bút
    chì chéo dài (gạch bỏ, mũi tên) bị coi là vệt nếp gấp; gạch chân nhạt gần như trùng với một nếp gấp chạy dọc theo nó bị
    xoá cùng nếp; biểu mẫu chỉ có nhãn + gạch chân trên giấy gợn mạnh chưa nắn thẳng hết ở ảnh lớn. Vệt
    nếp gấp chạy QUA chữ (trong vùng quanh chữ của mặt nạ) thì không xoá mà đo bóng của nó dọc đường đi giữa các chữ rồi CHIA
    khỏi ảnh (`unshade`, `shadeLine`, `centerLine`, `section`, hằng `SHADE_*`): vệt mất, nét mực giữ nguyên độ đậm. Ảnh phân
    tích cạnh dài `ANALYSIS_LONG` = 1170 để ảnh kết quả cỡ thật (3508) thành khối 3 x 3 — cỡ chữ đo được (`an.hc * an.k`, gốc
    của mọi ngưỡng) mới tỉ lệ theo cỡ ảnh; CI chạy `EvalFlatten` ở 1000 / 1400 / 2000 / 3508 (cỡ lẻ như 2700 còn vài chỗ sát
    ngưỡng). Lưới bảng nhận lại trên ảnh đã nắn (đường
    kẻ chéo giờ đã thẳng; khúc nhạt của đường kẻ thuộc lưới vẫn giữ — chỉ trong dải quanh đường tâm `Analysis.ruleC`, vệt nếp
    gấp nhạt dính vào đường kẻ thì không; đường thò quá `OVERHANG` cỡ chữ ra ngoài lưới là vệt nếp gấp) và làm đậm như bản cũ
    (`ruleKind`). Dò lưới (`grid`): hai điều kiện chống vệt nếp gấp không được loại đường kẻ thật của bảng in mờ một phía —
    đường "nhạt hơn hẳn các đường khác" vẫn thuộc lưới khi hai đầu dừng đúng ở đường vuông góc ngoài cùng và nó cắt >= 2
    đường đậm; "thò ra ngoài" tính theo cả giao điểm ngoài cùng lẫn đầu mút chung của các đường cùng hướng (`commonEnds`,
    viền bảng dù đường viền không dò ra). `Flatten.dewarp` chỉ nắn (dùng khi kết hợp với bộ lọc tông màu). Bản trước
    làm sạch rồi mới nắn: mất dấu thanh / chữ nhạt, đường kẻ chụp nghiêng thành nét đứt -> bộ nhận dạng chữ đọc sai dấu.
    Kết hợp nhiều bộ lọc: mã `Enhancer.COMBO | (1 << bộ lọc)...` (`combine`, `toggle`, `members`, `has`; một bộ lọc = số cũ),
    áp theo thứ tự cố định `Enhancer.CHAIN` (xoá nét bút, khử nhiễu, Làm phẳng, tông màu, xám / đen trắng); có bộ lọc tông
    màu thì Làm phẳng chỉ nắn. Lưu trong trường `filter` của trang như cũ (bản cũ đọc mã kết hợp thành "Tăng cường").
    `PdfWriter`; chuyển sang Word: `DocLayout` phân tích ảnh trang + các từ do
    bộ nhận dạng chữ trả về -> đường kẻ bảng (gộp, lưới, ô gộp; đường kẻ màu / hơi cong / nghiêng cục bộ — `gentleCurve`,
    `posAt`; khúc bị chữ viết tay vắt qua nhận khi thẳng hàng với đường dài; nét chữ thẳng khác màu / vắt qua đường kẻ không
    phải đường kẻ — `dropStrokes`), đo từng từ theo số đo phông Times New Roman của `WordFont`
    (cỡ, đậm, nghiêng, gạch chân, màu; chiều cao chữ đo theo khung mực VÀ theo dải thân chữ, hai số chênh hẳn thì bề rộng
    phân xử — `frameFits`, số: `brokenBand` —, khung cắt mất dấu của chữ hoa thì tính tới đỉnh chữ không dấu — `frameTop`;
    đậm = bề dày nét / cỡ chữ theo CHIỀU CAO so với trung vị của trang, từ toàn chữ hoa có ngưỡng riêng — `BOLD_CUT`,
    `BOLD_CUT_CAPS`; nghiêng = hình chiếu sắc hơn khi nắn nghiêng, bỏ các ký tự có nét chéo sẵn như 7, 2, V, A, Y — `leans`),
    khử nghiêng, lọc rác của bộ nhận dạng, tách từ đọc gộp qua đường kẻ dọc của bảng
    ("25.00050.000" -> hai ô), khung chờm sang dòng bên cạnh thu về các hàng của chính từ đó (`ownRows`), dòng chấm không đọc
    ra thành chữ "....." (`findLeaders`); dòng điền do bộ nhận dạng đọc ra ("......", "____", dính vào nhãn "việc:____") không
    dùng để đo cỡ chữ, số dấu tính lại theo bề rộng mực (`fitFill`), khung lấn sang chữ đứng sát thì trả lại cho chữ đó
    (`shareFill`); gạch chân tính theo TỪNG TỪ (`W.underline`): nét ngắn không dò ra thành đường kẻ thì tách khỏi khung chữ
    (`underlineRows`), đường kẻ sát dưới từ là gạch chân chứ không phải nét chữ khi hàng ngay trên nó trống ở mọi chữ không
    đuôi (`isUnderline`, `gapInk` — phân biệt với chân chữ số "2022"); xếp dòng / hộp chữ, hạ cỡ chữ cho vừa giãn dòng thật (`fitPitch`: trang in phông rộng hơn Times New Roman
    — Courier, Verdana — ra cỡ chữ Word lớn hơn khoảng cách hai dòng, dòng dưới đè lên dòng trên; bề rộng dòng bù bằng giãn
    chữ); mực chưa đọc được: cụm có nét liền lớn (logo, con dấu, chữ ký to) thành hình, cụm
    chữ được đánh dấu để NHẬN DẠNG LẠI (`Result.rereadImage()`: ảnh chỉ còn các cụm đó, đường kẻ + chữ đã đọc xoá trắng; từ
    lượt 2 mang `Word.pass = 1`, nhận độ tin cậy từ `MIN_CONF_CELL`, chữ thường, cỡ không quá cỡ chính của trang) — cụm
    chữ trong ô bảng KHÔNG BAO GIỜ thành hình; `WordDoc` là mô hình trang; `DocxWriter` ghi DOCX — mỗi dòng một đoạn chiều
    cao chính xác, bảng Word thật, hình / đường kẻ neo theo trang, tự ghi zip; `VietSpell` sửa chính tả chữ nhận dạng:
    mô hình kênh nhiễu trên âm tiết (ứng viên cùng chữ cái gốc + nhầm chữ quen thuộc I/l, l->i, m<->n, ê->ô, ư->r, ký tự
    rác trước chữ hoa, hoa / thường, 0/O/I/l trong số; chi phí nguyên = tần suất + mất / nhầm dấu - từ ghép với âm tiết bên
    cạnh - "bộ nhớ đệm" của trang), Viterbi theo dòng; âm tiết có trong từ điển chỉ đổi khi hơn hẳn VÀ có ngữ cảnh (hoặc rất
    hiếm), tên riêng / mã / viết tắt / tiếng nước ngoài giữ nguyên, sửa lại kết quả không đổi gì thêm; KHÔNG đổi khi chữ đọc
    được đã là từ ghép có ở cả hai từ điển với chữ ĐỌC ĐƯỢC bên cạnh (`pairOrig`: hai âm tiết hiếm của "bụ bẫm", "móm mém",
    "cá trắm" không cùng bị đổi vì phương án mới của âm tiết này xoá ngữ cảnh của âm tiết kia; cả khi từ ghép bị ngắt ở
    cuối dòng — `edgeSyl`: "tài / sản"), hay khi là từ viết hoa chữ
    đầu đứng cạnh một từ viết hoa chữ đầu khác — có trong từ điển hay không ("Séo Lủng" trên trang có "LŨNG CÚ") — hoặc đứng
    liền một chữ hoa đứng riêng (`besideInitial`: "Giàng A Páo" trên trang có "Hà Giang"). Âm tiết bên cạnh đã thuộc một từ
    ghép KHÁC thì không làm ngữ cảnh cho phương án mới ("dán nhãn tài sản" không thành "nhân tài", "thẻ hiện tại" không thành
    "thể hiện"). Từ NGOÀI từ điển: chữ thường không dấu ("server", "bit") chỉ đổi sang âm tiết hay gặp hoặc có từ ghép đỡ
    (`PLAIN_KEEP`);
    tên riêng / địa danh ("Đắk Lắk", "Bắc Kạn", "Krông Pắc", "Ia Grai", "H'Hen Niê", "Bru") trông y như chữ đọc sai, nên
    phương án phỏng đoán (`speculative`: phải bớt / thêm chữ cái; từ viết hoa chữ đầu ở vị trí tên riêng — không đứng đầu
    câu hoặc đứng trước từ viết hoa khác, `nameContext`; từ viết hoa toàn bộ mà phải bỏ dấu đã đọc được / thay chữ cái;
    "I" -> "l" ở chữ không dấu) chỉ được chọn khi là từ ghép với âm tiết chắc chắn bên cạnh (`solidSyl`; từ viết hoa đúng
    hình dạng âm tiết: từ ghép có ở cả hai từ điển); chữ "không sạch" (chữ lạ, hai dấu thanh, hoa / thường lẫn lộn) là chữ
    hỏng, sửa như cũ. Dòng / trang KHÔNG DẤU (từ 3 từ trở lên không từ nào có dấu; trang dưới 1/4 số từ có dấu) để nguyên,
    không thêm dấu (`skipUnaccented`). Hạn chế đã biết: tên riêng viết hoa toàn bộ khác một từ hay gặp đúng một dấu ("GIÁY"
    -> "GIẤY", "MỶ" -> "MỸ") không phân biệt được với chữ đọc sai dấu; âm tiết rất hiếm đứng một mình, không có từ ghép
    bảo vệ, vẫn bị đổi sang âm tiết hay gặp khác nó một dấu ("cây trẩu" -> "trầu", "nổi mẩn" -> "mẫn"); dữ liệu chỉ có
    danh sách từ ghép, không có tần suất cặp từ, nên chữ đúng đứng cạnh âm tiết tạo thành từ ghép quen với phương án khác vẫn
    bị đổi ("có thẻ" -> "có thể", "có nhãn" -> "có nhân") — đo trên 339.000 từ văn bản đúng: ~0,04% bị đổi. `DocLayout.setSpeller`
    đặt bộ sửa; `analyze` (công khai / `depth == 0`) sửa chữ MỘT lần trước mọi bước đo, từ được sửa là bản sao — `Word` của
    người gọi giữ nguyên. Dữ liệu `assets/vispell.txt` (âm tiết + tần suất + cặp từ ghép, ~280 KB, bản sao y hệt
    `ios/Resources/vispell.txt`) sinh bằng `tests/tools/gen_viet_spell.py`, không sửa tay; đầu file là ghi chú nguồn +
    giấy phép CC BY-SA 4.0 — hằng `NOTICE` của bộ sinh, bộ đọc bỏ qua các dòng `#`).
  - Các Activity (đều kế thừa `BaseActivity`: chặn mở trùng màn hình khi chạm đúp, `runWhenResumed`, `saveDoc`; cú chạm thứ
    hai của một lần chạm đúp: hộp thoại mở qua `Ui.show` (hộp thoại chờ `ProgressDialog`: `Ui.guardTaps` + `waitShown` +
    `dialogClosed`) bỏ cú chạm bắt đầu lúc nó vừa hiện, `dispatchTouchEvent` bỏ cú chạm thật ra thuộc về hộp thoại vừa mở /
    vừa đóng (`Ui.tapBelongsToDialog`) — xét theo LÚC CHẠM, không theo lúc xử lý; `Exporter.runWithProgress` bỏ lần gọi mới
    khi tác vụ trước chưa xong HOẶC vừa xong chưa quá `REPEAT_GUARD_MS` — tác vụ ngắn xong trước khi cú chạm thứ hai tới nên
    cờ "đang chạy" không đủ): `MainActivity`
    (trang chủ), `CameraActivity` (Camera2, Đơn/Hàng loạt), `CropActivity` + `CropView` (chỉnh 4 góc, kính lúp),
    `EditorActivity` + `PageStripView` (thanh công cụ ba nhóm Ảnh / Đánh dấu / Trang; lọc — ô "Kết hợp nhiều bộ lọc" bật
    chế độ chạm để thêm / bớt, tiêu đề bảng lọc hiện tên tập; xoay, cắt lại, so sánh,
    lời nhắc ngón tay, tiêu đề trang, cắt dán; chụm / dang hai ngón phóng trang tới 6 lần, giữ mức phóng khi đổi bộ lọc),
    `EraseActivity` + `EraseView` (Xóa thông minh), `MarkupActivity` + `MarkView` (Đánh dấu; `MarkRender` vẽ chung cho
    màn hình chỉnh sửa và ảnh kết quả), `DocumentActivity` (Thêm / Sửa / Chia sẻ / Word / Lưu PDF / Lưu ảnh).
  - Chuyển sang Word: `WordExport` (từng trang: ảnh kết quả cạnh dài tối đa 2400 = ảnh phân tích -> nhận dạng chữ, trang
    dưới 1600 điểm ảnh được phóng lên trước; trang LỚN hơn ảnh phân tích (ảnh kết quả dài tới 3508) thì nhận dạng trên ảnh
    trang ĐẦY ĐỦ (`recognizePage`, tới `OCR_FULL_LONG`) rồi quy khung từ về ảnh phân tích — ở ảnh 2400 chữ thường 9-10 pt
    của trang A4 chỉ cao ~13 điểm ảnh, dưới mức ML Kit cần (chữ cao từ 16 điểm ảnh); số đo trên máy ảo với trang tổng hợp
    in rõ: không kém, hơn không rõ rệt (206 / 204 / 200 so với 203 / 203 / 202 trên 217 từ có dấu ở API 24 / 29 / 34) nên
    giữ vì chữ nhỏ hơn / ảnh chụp mờ mới là chỗ cần -> `DocLayout` -> còn cụm mực chữ chưa đọc thì nhận dạng lại trên `rereadImage()` và phân tích
    lại cùng các từ lượt 2 -> `DocxWriter`; dữ liệu sửa chính tả nạp một lần (`WordExport.speller`) rồi `DocLayout.setSpeller`;
    bản debug ghi `cache/word_debug/p<i>.jpg|.words.tsv|.reread.jpg|.words2.tsv` (chữ CHƯA sửa; có file mốc
    `cache/word_debug/ab2400` thì nhận dạng thêm trên ảnh 2400 -> `p<i>.ocr2400.words.tsv` để so chất lượng);
    trang không đọc được chữ vào Word dạng ảnh; hộp thoại chờ có
    nút Huỷ; chạy bằng `BgTask`). Bộ nhận dạng chữ là ML Kit Text Recognition (mô hình La-tinh đóng kèm, chạy trên máy) — thư viện ngoài DUY
    NHẤT; lớp nối `MlKitOcr` nằm ở `app/src/mlkit/java` và được `Ocr` nạp theo tên lớp, nên `build_apk.sh` (không Gradle,
    không ML Kit) vẫn dựng được (bản đó đưa trang vào Word dạng ảnh). Manifest gỡ quyền INTERNET mà ML Kit khai báo: ứng
    dụng không dùng mạng.
  - Việc nền mà người dùng đang chờ (xuất PDF / ảnh, Word, ghép trang, nhập ảnh — `Importer`) là `BgTask`, sống NGOÀI
    Activity: màn hình bị dựng lại (đổi cỡ chữ, giao diện tối, "Không giữ hoạt động") có cùng `taskKey()` tự gắn lại, hiện lại
    hộp thoại chờ và nhận kết quả; xong lúc ứng dụng ở nền thì chờ quay lại mới báo. Việc mới kéo dài quá một giây phải đi
    qua đây, đừng giữ Activity trong Runnable nền. `SaveTarget`: ghi vào file người dùng chọn (dựng xong ở file tạm rồi mới
    ghi, cắt đuôi file cũ dài hơn, dọn file rỗng khi bị dừng giữa chừng). `Handoff`: dữ liệu lớn (nét vẽ, bước hoàn tác) qua
    lần dựng lại màn hình và khi trả kết quả — để trong Bundle / Intent quá ~1 MB là hệ thống dừng ứng dụng.
  - Chỉnh sửa trang KHÔNG phá huỷ: `Page.erase` / `Page.marks` (JSON chuẩn tắc trong `Edits`) + `Doc.header`; `Processor.render`
    dựng lại theo thứ tự nắn phẳng → dò ngón tay → xoá → lọc → đánh dấu → xoay → tiêu đề. Toạ độ chuẩn hoá theo ảnh đã nắn
    phẳng (chưa xoay); cắt lại thì `Edits.remap` dời theo vùng cắt mới. Tên ảnh kết quả = băm của mọi tham số.
    Bộ lọc "Làm phẳng" dời điểm ảnh: nét xoá lưu theo ảnh TRƯỚC khi lọc nên màn hình Xóa thông minh xem trước bộ lọc với
    `geometric = false` (chỉ làm sạch, không nắn); đánh dấu vẽ SAU bộ lọc trên ảnh đã nắn. Trường nắn phụ thuộc độ phân
    giải nên nền của màn hình Đánh dấu (`Processor.markupBase` / `ImageOps.markupBase`) lọc ảnh nắn phẳng ĐẦY ĐỦ như ảnh kết
    quả rồi mới thu nhỏ (`Enhancer.movesPixels`).
  - `DocStore.open()` trả về MỘT đối tượng `Doc` dùng chung cho mọi màn hình đang mở tài liệu đó (không nạp bản sao
    riêng rồi ghi đè nhau); tài liệu đã xoá thì `save()` bỏ qua. Bản nháp bị bỏ dở được khôi phục khi mở lại ứng dụng.
    `DocStore.write` ném lỗi khi không ghi được: màn hình gọi qua `BaseActivity.saveDoc` và CHỈ báo thành công khi nó trả về
    true. Thay ảnh / xoá trang (`replaceSource`, `removePages`) ghi danh sách trang trước rồi mới xoá file; file không trang nào
    dùng do `Processor.gc` dọn; ảnh kết quả / ảnh nắn phẳng hỏng thì màn hình dựng lại từ ảnh gốc (mỗi ảnh một lần).
  - `app/src/test/java` — bộ thử đơn vị JUnit + Robolectric (lưu trữ, vòng đời màn hình, hộp thoại, cảm ứng, ảnh, máy ảnh);
    CI chạy bằng `testDebugUnitTest`, tại chỗ không cần kho Maven của Google: `tests/tools/android_unit.sh`.
  - `tools/desktop/` — chạy thuật toán trên JVM: `TestDetect`, `EvalSynth` (so với toạ độ thật), `EvalEdges`
    (vùng cắt tự động trên 30 nhóm cảnh của `tests/tools/make_edge_scenes.py` — nền, kiểu giấy, tư thế, ánh sáng: tỉ lệ ảnh mất
    nội dung / thừa nền, quá ngưỡng thì thoát mã 1), `EvalRetouch` (gỡ ngón tay,
    xoá thông minh, bộ lọc mới trên trang tổng hợp), `EvalFlatten` (Làm phẳng: độ thẳng / độ sạch / giữ nội dung — kể cả chữ in mờ, gạch
    chân — trên trang nhàu tổng hợp có đáp án hình học), `EvalKeep` (Làm phẳng giữ dấu thanh / chấm / đường kẻ mảnh trên ảnh chụp tài liệu
    phẳng cạnh dài 500-1754 điểm ảnh, không nắn méo trang phẳng tổng hợp nhiều cỡ), `FuzzCore` (kiểm thử độ bền), `DumpCore`
    (xuất kết quả để đối chiếu với bản Swift), `EvalWord` (chuyển các trang `<tên>.ppm` + `<tên>.words.tsv` — kết quả
    "nhận dạng chữ" cho sẵn; có `<tên>.words2.tsv` thì gộp làm lượt nhận dạng lại như ứng dụng; `-Dreread.dump=true` ghi
    ảnh nhận dạng lại — sang .docx; kiểm bằng `tests/tools/check_docx.py`). `EvalWord`, `DumpCore --word`, `FuzzCore` chạy
    cùng bộ sửa chính tả như ứng dụng (dữ liệu `android/app/src/main/assets/vispell.txt` tính từ thư mục gốc repo;
    `-Dvispell=none` tắt, `-Dspell.log=true` in từng từ được sửa của `EvalWord`).
- `ios/` — bản iOS (Swift/UIKit, CoreImage), dự án sinh bằng XcodeGen (`ios/project.yml`).
  - `ios/Sources/DocDetector.swift`, `Enhancer.swift`, `Retouch.swift`, `Flatten.swift`, `DocLayout.swift`, `DocxWriter.swift`,
    `WordDoc.swift`, `VietSpell.swift` port 1-1 từ bản Java (sửa thuật toán thì sửa cả hai; CI so từng điểm ảnh / từng ký tự XML giữa hai
    bản); `WordFont.swift` + `WordFont.java` sinh bằng `tests/tools/gen_word_font.py` (không sửa tay). Vision là dự phòng
    khi tìm mép và là bộ nhận dạng chữ của tính năng chuyển sang Word (`WordExport.swift`; tiếng Việt cần iOS 16+; trang lớn
    hơn ảnh phân tích 2400 thì Vision nhận dạng trên ảnh trang đầy đủ, khung chuẩn hoá quy về ảnh phân tích; chữ được
    sửa chính tả bằng `VietSpell`, dữ liệu `Resources/vispell.txt` có trong bộ cài — khác `TestImages`, bị bỏ khỏi IPA).
  - Giao diện chỉnh sửa: `EditorViewController` (ô trang `PageCell` là UIScrollView: chụm / dang hai ngón phóng tới 6 lần),
    `EraseViewController`, `MarkupViewController` (chung khung `EditScreen.swift`, vùng vẽ `PageCanvasView`),
    `MarkRender.swift`, `Collage.swift`, mô hình `Edits.swift` (`EraseOp`, `Mark`, `PageHeader`).
  - `DocStore` (`Models.swift`): cùng quy tắc như bản Android (`write` ném lỗi, `saveDoc` báo, `replaceSource` / `removePages` /
    `gc`). Ứng dụng ở nền thì iOS từ chối GPU — Vision báo lỗi (trang vào Word thành ảnh), CoreImage trả ảnh rỗng (ghi ra đĩa là
    dùng lại mãi) — nên bước dùng chúng chạy qua `Foreground.shared.run` (đợi người dùng quay lại, rời giữa chừng thì làm lại);
    `BackgroundTime` xin thêm ~30 giây cho việc dở.
  - `Enhancer.swift`, `Retouch.swift`, `Flatten.swift`, `PdfWriter.swift`, `DocDetector.swift`, `DocLayout.swift`,
    `DocxWriter.swift`, `WordDoc.swift`, `WordFont.swift`, `VietSpell.swift` chỉ dùng Foundation -> kiểm thử nhanh trên Linux bằng
    `ios/Tests/linux/main.swift` (job `algo-linux`, kết quả ở nhánh `ci/ios-algo`; đọc `ios/Resources/vispell.txt`, biến môi
    trường `VISPELL=none` tắt bộ sửa). `DocxWriter.swift` nhận hàm nén DEFLATE
    từ lớp ứng dụng (framework Compression không có trên Linux; không truyền thì ghi zip không nén).
  - Chạy app với tham số `-selftest` để tự kiểm thử trên Simulator (kết quả: Documents/selftest/); `SelfTestBugs.swift` là các
    bước hồi quy của từng lỗi đã sửa (ngón tay giả, kho từ chối ghi, xuống nền giữa chừng…).
- `web/` — bản web (PWA, từ bản 1.7): trang tĩnh cài được lên màn hình chính, chạy ngoại tuyến, tài liệu chỉ nằm trong
  trình duyệt (IndexedDB), không gọi máy chủ nào khác (CSP `default-src 'self'`). Xem `web/README.md`.
  - KHÔNG có bản port thứ ba của lõi: `web/build.gradle` biên dịch NGUYÊN `android/.../core/*.java` + lớp nối
    `web/src/main/java/.../web/WebCore.java` (các hàm xuất cho JavaScript; mảng điểm ảnh qua ranh giới không sao chép,
    ARGB như bản Android) sang mô-đun ES `core.js` bằng TeaVM 0.17.1. Phần bổ trợ biên dịch `FloatPlugin` (+ `F32`) làm
    tròn mọi phép tính float về độ chính xác đơn (`Math.fround`) nên bản JavaScript cho ĐÚNG kết quả của JVM: ảnh trùng
    từng điểm ảnh, PDF từng byte, `document.xml` + chữ đã sửa chính tả từng ký tự (`web/tests/coretests.sh` đối chiếu).
    Sửa lõi Java thì bản web đổi theo, không phải sửa gì thêm — nhưng lõi chỉ được dùng các lớp Java mà TeaVM có (không
    `java.awt` / `javax.imageio` / luồng / phản chiếu); CI web chạy lại khi lõi đổi.
  - `web/app/` — giao diện: mô-đun JavaScript thuần (không khung, không bộ đóng gói), DOM dựng bằng `h()` của `ui.js`,
    chuỗi tiếng Việt trong mã. `main.js` khởi động + chỉ MỘT thẻ chạy ứng dụng (Web Lock `qtl-app`; thẻ mở sau chờ hoặc
    "Dùng ở đây" — mỗi thẻ giữ bản `Doc` riêng trong bộ nhớ, hai thẻ sẽ ghi đè nhau); `ui.js`: chồng màn hình / hộp
    thoại, mỗi mục một mục lịch sử để nút Quay lại của trình duyệt đóng từng lớp — lịch sử được đồng bộ theo VỊ TRÍ (mỗi
    mục đánh số trong `history.state`; thừa thì lùi một lần sau một nhịp, thiếu thì đẩy thêm, lệnh lùi không có popstate
    thì gọi lại) chứ không đếm từng lệnh `history.back()`: WebKit gộp hai lệnh lùi liền nhau và bỏ lệnh lùi khi một lượt
    tải file về bắt đầu, nút "Quay lại" trong giao diện đóng thẳng màn hình (`goBack`). Nút Quay lại THẬT của trình duyệt
    BỎ QUA mục lịch sử tạo ra khi người dùng không thao tác (Chromium: sau lần bấm Quay lại, `pushState` khi chưa có
    thao tác mới làm mọi mục của trang bị bỏ qua — lần bấm sau văng khỏi ứng dụng; Firefox: bỏ qua mục chưa được thao
    tác; WebKit: mục tạo quá ~10 giây sau thao tác cuối bị đánh dấu vĩnh viễn, chọn file không tính là thao tác) nên:
    một lần bấm = đóng MỘT lớp dù lùi qua mấy mục; lớp từ chối đóng (màn hình chỉnh sửa luôn từ chối: lưu rồi tự đóng)
    thì TIẾN lại `history.go(+n)` tới mục còn đó (`fwdMax`), KHÔNG đẩy mục mới; `pushAllowed()` — sau lần bấm của người
    dùng (`userNav`) phải có thao tác thật (`gesture()`: click / pointerup / keydown tin cậy) mới được `pushState`,
    WebKit còn phải trong `GESTURE_FRESH_MS` trừ khi ứng dụng là trang đầu của thẻ (`ROOT_FIRST`); chưa được đẩy thì lớp
    mới "đi nhờ" mục của lớp dưới (đi nhờ mục GỐC thì Quay lại rời ứng dụng); việc biết trước là lâu và không được tính
    là thao tác — bộ chọn ảnh / máy ảnh của hệ thống, `capture.js: pickImages` — thì giữ sẵn một mục lịch sử ngay trong
    cú chạm (`reserveBack`, chỉ có tác dụng ở WebKit khi trước ứng dụng còn trang khác), màn hình mở ra sau đó tiến tới
    mục ấy. Thêm lớp tự xử lý Quay lại (`onBack` trả về false) thì không cần làm gì thêm; thêm chỗ mở màn hình sau một
    việc lâu ngoài trang thì dùng `reserveBack`; ĐỪNG gọi `pushState` / `history.back()` ở nơi khác; chặn chạm đúp
    (`guard`, `blockTaps`,
    `tapReady` — như `BaseActivity` / `Ui.show`; bộ lọc ở `window` bỏ CẢ cử chỉ của cú chạm bắt đầu trước khi lớp vừa mở /
    vừa đóng được vẽ xong + 350 ms, theo `ev.timeStamp` nên máy bận cũng đúng: lớp phủ tự dựng ngoài `modal` / `pushScreen`
    thì gọi `blockTaps()` khi hiện và khi ẩn; Xóa thông minh / Đánh dấu đã sửa thì hỏi trước khi bỏ — `confirmDiscard`), hộp thoại giữ tiêu điểm bàn phím + Esc (lớp phủ riêng của màn hình: `onEscape`;
    danh sách trang chủ dựng lại
    từ đầu mỗi lần nạp lại: `renderList` trả tiêu điểm về đúng dòng đang đứng — mất tiêu điểm thì Enter không mở gì, máy
    CI chậm từng lỗi bước "dùng bằng bàn phím" vì thế), dải thông báo `banner` chiếm
    chỗ riêng ở trên cùng (đặt nổi ở đáy thì che thanh nút); `nextFrame()` có hạn 250 ms (thẻ bị che thì trình duyệt
    không gọi `requestAnimationFrame`: chờ nó là đứng mãi); `store.js`: tài liệu + file ảnh trong IndexedDB, một `Doc`
    dùng chung cho mọi màn hình, bản nháp (`draft`) tới khi bấm ✓ và được khôi phục khi mở lại — như `DocStore`; dữ liệu
    ảnh lưu dạng `{type, data: ArrayBuffer}`, KHÔNG lưu Blob (Safari duyệt riêng tư — và mọi phiên WebKit của Playwright —
    từ chối Blob / File trong IndexedDB: không nhập được ảnh nào), bên gọi vẫn đưa vào / nhận về Blob; mọi lần đọc / ghi
    kho đi qua `work()` (trình duyệt đóng kết nối — iOS khi ứng dụng nằm nền lâu — thì mở lại và làm lại một lần); thay
    ảnh / xoá trang lưu danh sách trang TRƯỚC rồi mới xoá file, nhập nhiều ảnh thì lưu sau từng ảnh, file không trang
    nào dùng được dọn lúc khởi động (`sweep` trong `recoverDrafts`, chỉ tài liệu không thẻ nào đang mở); kho từ chối ghi
    thì `Doc` dùng chung phải trở về như trước lần ghi (`rename`, `deleteDoc`, nút ✓ của màn hình cắt) và màn hình báo
    lý do — quên gỡ dấu `deleted` thì mọi lần lưu về sau bị bỏ qua mà không báo;
    `processor.js`: dựng ảnh kết quả không phá huỷ theo đúng thứ tự của `Processor.render`; file ảnh kết quả / ảnh nắn
    phẳng hỏng hoặc mất trong kho thì dựng lại từ ảnh gốc (`remake`: mỗi ảnh một lần, `loadWarp`; bên gọi bỏ URL cũ bằng
    `Urls.drop`; đọc hỏng HAI lần cách nhau 400 ms mới coi là file hỏng mà xoá — trang đang tải lại thì WebKit huỷ mọi
    lần đọc ảnh của trang cũ, trông y như file hỏng); `core.js` + `worker.js`: ba
    Web Worker chạy lõi (xem trước / dựng ảnh / xuất file); worker gặp lỗi nặng thì bị bỏ, lần gọi sau dựng worker MỚI
    và TRỐNG — thứ gì nằm trong bộ nhớ worker phải mở lại được (phiên Xóa thông minh: `begin` / `inSession` của
    `erase.js`) hoặc dừng và báo lỗi (các trang Word đã dàn: `holder` / `PagesLost` của `wordexport.js`); `exporter.js`
    (PDF, JPG; lưu bằng tải về, iPhone qua bảng
    chia sẻ; `REPEAT_GUARD_MS` như bản Android); `wordexport.js` + `ocr.js` + `ocrwords.js`: chuyển sang Word bằng
    Tesseract.js (mô hình tiếng Việt đóng kèm; lớp nối quy từ / khung / độ tin cậy về thang của lõi; trang lớn nhận dạng
    trên ảnh đầy đủ, lượt nhận dạng lại như bản Android; không chạy được bộ nhận dạng thì trang vào Word dạng ảnh, bộ
    nhận dạng được mở lại cho trang sau — Tesseract.js không báo gì khi worker của nó chết nên `ocr.js` đua mỗi việc với
    sự kiện `error` của worker); `unglue.js` — RIÊNG bản web: Tesseract hay đọc dính hai ba từ đứng sát nhau trong ô bảng
    thành một ("Sốlượng", "Tủhồsơ", "Bàn7", "VT,HC."); chỉ tách khi có ĐỦ hai bằng chứng — chính tả (hai phía đều đúng
    hình dạng âm tiết, số đứng sát âm tiết có dấu, chữ sau dấu phẩy...) và khe trắng thật trên ảnh ở đúng chỗ đó rộng
    >= 1,5 lần mọi khe khác của từ — bề rộng khe một mình không phân biệt được với từ in thưa; `wordsFromTesseract` cần ảnh
    đã nhận dạng (tham số thứ tư) để làm việc này;
    `deskew.js` — RIÊNG bản web: ước lượng góc nghiêng bằng hình chiếu, trang nghiêng từ 3 độ được xoay thẳng trước khi
    nhận dạng (Tesseract không đọc được trang nghiêng quá ~8 độ; lõi vẫn tự khử nghiêng 0,1-8 độ như cũ); `sw.js`: lưu
    sẵn theo danh sách file + mã băm do bước dựng ghi, ĐỐI CHIẾU nội dung tải về với mã băm (`fetchChecked`: GitHub Pages
    đệm 10 phút nên `sw.js` mới có thể đi cùng file cũ; cất nhầm là ứng dụng đã cài trộn hai bản, mà xoá dữ liệu trang để
    chữa thì mất tài liệu — còn lệch thì bản mới không được cài), cập nhật chỉ tải file đã đổi, bản mới chờ tới khi bấm
    "Tải lại", nhận ảnh chia sẻ (`share-target`); `about.js` + `licensetext.js`: Giới thiệu, cài lên máy, giấy phép.
    `js/icons.js` sinh bằng `web/tools/gen_icons.py` từ `android/app/src/main/res/drawable` (không sửa tay).
    Hết chỗ lưu (`QuotaExceededError`): mọi chỗ ghi báo "hết dung lượng lưu trữ — hãy xoá bớt tài liệu cũ rồi thử lại"
    (`ui.isQuota` / `storageFull`), bấm ✓ không lưu được thì ở lại màn hình chỉnh sửa, tài liệu cũ không hỏng; hàm của
    `store.js` đổi tài liệu trong bộ nhớ rồi mới ghi (`rename`, `setHeader`, `removePage`, `replaceSource`, `deleteDoc`)
    trả lại trạng thái cũ và ném lỗi khi ghi hỏng, nơi gọi phải báo. Bộ nhớ:
    không giữ ảnh của cả tài liệu cùng lúc — màn hình tài liệu chỉ nạp ảnh các trang quanh chỗ đang xem (`watcher` /
    `letGo` của `document.js`; `loading="lazy"` không đỡ được gì vì dữ liệu ảnh đã đọc ra khỏi kho), cắt dán giải mã
    từng trang (`collage.js`). Con trỏ: chỗ NHẤC tay cũng là một điểm của nét / khung / tay cầm (`pageview.js`,
    `markup.js`, `crop.js`); lần kéo bị ngón thứ hai hay hệ thống cắt ngang thì mục trở về chỗ cũ và không thành bước
    hoàn tác. `blockStrayDrops` (`main.js`): thả file ra ngoài chỗ nhận ảnh không được để trình duyệt mở file thay ứng
    dụng.
  - `web/tools/build_dist.py` (gọi qua `web/build.sh`) gom `web/dist/` và `web/build/QuetTaiLieu-<bản>-pwa.zip` (thư mục
    `app/` = `dist/`, kèm `HUONG-DAN.txt`, `GIAY-PHEP.txt`); cùng mã nguồn cho cùng kết quả từng byte, mã bản dựng = băm
    nội dung. Phiên bản của bản web: `web/app/js/version.js` (+ `web/package.json`) — đổi cùng `versionName` của Android.
    `web/licenses/`: ghi chú + nguyên văn giấy phép của các thành phần đi kèm (TeaVM và thư viện chạy của nó, Tesseract.js
    / tesseract.js-core và các thư viện biên dịch trong lõi nhận dạng, các gói JavaScript gói trong file dựng sẵn); bước
    dựng ghép cùng ghi chú đầu `vispell.txt` thành `licenses.txt` và DỪNG khi giấy phép của gói npm đang cài không còn
    khớp nguyên văn đã ghi hoặc file dựng sẵn của Tesseract.js gói thêm / bớt gói (`NPM_LICENSES`, `BUNDLED`).
  - `web/tests/` — `coretests.sh` (lõi JavaScript ↔ JVM, nắn nghiêng, tách từ dính, file giấy phép, chuyển sang Word bằng
    Tesseract thật trong Node: mọi trang ra chữ, không từ nào của đáp án dính nhau / bị tách đôi), `core/`
    (`RefCore.java`, `dump.mjs`, `compare.py`, `deskew_test.mjs`, `unglue_test.mjs`, `licensetext_test.mjs`,
    `ocr_pages.mjs`), `e2e/` (Playwright: `run.mjs`, `steps.mjs` — các bước tương ứng `tests/android/run_tests.py`,
    `steps_edge.mjs` — tình huống ngoài luồng chính: worker chết, kho từ chối ghi / mất file, đóng ứng dụng giữa chừng,
    thẻ bị che, nhấc tay lệch điểm di chuyển cuối, tài liệu 150 trang, trợ năng, bấm ngẫu nhiên với `MONKEY_SEED` /
    `MONKEY_ACTIONS`; tổng cộng 71 bước, WebKit 70,
    `lib.mjs`, `make_inputs.py`; `summary.md` ghi lại sau TỪNG bước, bước chạy quá `STEP_TIMEOUT_S` giây bị coi là treo;
    khác biệt giữa các trình duyệt thử đã gặp: Firefox của Playwright BỎ sự kiện bấm / nhả chuột ngoài khung nhìn và
    không chặn (`route`) được yêu cầu của worker — bước thử dùng máy chủ riêng với `deny`; máy CI dùng phông DejaVu Sans
    rộng hơn phông máy phát triển ~12 %, thử lại tại chỗ bằng `FONTCONFIG_FILE` trỏ tới cấu hình ánh xạ sang DejaVu;
    WebKit của Playwright: `setOffline` chặn cả yêu cầu do service worker trả lời (thử ngoại tuyến bằng cách tắt máy chủ),
    thuộc tính gán thẳng vào `navigator.storage` mất khi bộ dọn rác chạy (thay hàm ở nguyên mẫu), lớp phủ vẽ trong
    `requestAnimationFrame` chưa kịp vẽ khi lệnh kế tiếp tới (`s.painted()`), `page.screenshot()` tự chèn `<style>` nên
    báo vi phạm CSP giả; nút Quay lại của trình duyệt bấm qua `s.back()` — chờ `backSettled`; `page.goBack()` KHÔNG
    đi qua cơ chế bỏ qua mục lịch sử của trình duyệt, và mọi lệnh `evaluate` / `waitForFunction` / locator của
    Playwright kèm một "thao tác giả" (Chromium `userGesture`, WebKit `emulateUserGesture`) — bước thử tự mở lớp bằng
    `ui.modal` phải gọi `ui.gesture()` như người dùng vừa chạm; WebKit trên máy CI Ubuntu 26.04 đổi dấu cách trong tên
    file tải về thành "_" — `Session.download` trả tên ứng dụng yêu cầu), `realback/run.mjs` (nút Quay lại THẬT: trình
    duyệt có giao diện trong Xvfb, bấm nút trên thanh công cụ bằng `xdotool`, trang tự báo trạng thái qua console để
    giữa hai lần bấm không lệnh nào chạy vào trang; kịch bản WebKit "trang đầu tiên của thẻ" mở ứng dụng bằng
    `window.open`; bộ chọn file thật không mở được dưới Playwright — phép thử chọn ảnh chậm bằng hộp thoại thật làm
    tay với `MiniBrowser`, cách làm ghi ở `slowImport`),
    `serve.mjs` (máy chủ trang tĩnh; `deny` giả lập bản cài thiếu file, `swap` giả lập CDN còn giữ file cũ, `pages` phát
    ở thư mục con theo cách của GitHub Pages: `run.mjs --pages /quet-tl/`, CI chạy như vậy; `run.mjs --from <bản-dựng>`:
    cài bản ĐANG đặt trên mạng — `git archive origin/gh-pages` — rồi cập nhật lên bản đang thử, tài liệu do bản cũ ghi phải
    còn nguyên; thiếu tham số này thì bước đó bị bỏ qua), `live.mjs` (so từng file của
    trang ĐANG đặt trên mạng với bản dựng; dùng thử trang đó: `run.mjs --url <địa-chỉ>`). Playwright / ESLint KHÔNG nằm trong
    `web/package.json` (ứng dụng không cần): cài riêng, phiên bản ghim ở đầu `web.yml`.
- `tests/android/run_tests.py` — kiểm thử giao diện tự động trên máy ảo (adb + uiautomator); mã thoát khác 0 nếu có bước lỗi.
- `tests/images/` — ảnh thử TỔNG HỢP (sinh bằng `tests/tools/make_test_images.py`), kèm `gt.txt` toạ độ góc thật;
  `edit_page.jpg` (trang có ngón tay giữ giấy + chữ viết tay + con dấu, sinh bằng `make_retouch_images.py <thư-mục> 1400 <thư-mục-ảnh>`)
  dùng cho kiểm thử giao diện phần chỉnh sửa; `wavy_page.jpg` (biểu mẫu nhàu, gấp nếp, có vân tay, sinh bằng
  `make_wavy_images.py <thư-mục> 1400 <thư-mục-ảnh>`) cho bộ lọc Làm phẳng (bản sao ở `ios/Resources/TestImages/`).
- `tests/tools/` — `make_core_inputs.py` + `make_retouch_images.py` + `make_wavy_images.py` + `compare_core.py` (đối chiếu
  Java ↔ Swift trên cùng dữ liệu tổng hợp), `check_pdfs.py` (kiểm tra PDF bằng pypdf). `make_wavy_images.py` sinh trang
  nhàu / gấp nếp / gợn sóng `wv_*.ppm` kèm đáp án trong thư mục con `gt/` (trang phẳng, bản đồ biến dạng, vị trí nếp gấp...);
  `make_flatten_cases.py` sinh các ca hồi quy cùng định dạng (con dấu đè lên bảng, chữ viết bút xanh dưới tiêu đề in đen,
  bảng gấp nếp sâu, bảng chụp nghiêng có vùng in mờ `wv_slanttable`, giấy vở kẻ dòng; đoạn in mờ đều + chữ bút chì
  `wv_faint` / `wv_flat_faint` — đáp án ghi khung `faint`; biểu mẫu đã điền có gạch chân liền mảnh màu xám, gấp tư
  `wv_formline` — gạch chân ghi như `hrule`; trang `wv_flat_*` là trang phẳng đối chứng) — chạy bằng `EvalFlatten` (kiểm cả
  độ liền đường kẻ bảng / gạch chân: mỗi đường >= 90%; chữ trong khung `faint` so với "nắn + Thần kỳ": mất không quá 3%).
  `EvalKeep` so Làm phẳng với Thần kỳ. `make_edge_scenes.py <thư-mục> [số-ảnh-mỗi-nhóm] [hạt-giống] [--ppm]` sinh ảnh chụp tổng
  hợp cho `EvalEdges` (`--ppm`: cảnh nhỏ `edge_*.ppm` cho bước đối chiếu Java ↔ Swift ↔ JavaScript).
  Chuyển sang Word: `make_word_pages.py` vẽ công văn / biểu mẫu / văn bản / hoá đơn kẻ đỏ có chữ viết tay (`wd_hoadon`:
  đường kẻ võng, mép nghiêng, dòng chấm, logo; chữ viết tay ở `<tên>.words2.tsv` = lượt nhận dạng lại) / phiếu có bảng thấp
  (`wd_bangthap`: bảng 2 hàng cao 14 pt, đường kẻ dọc ngắn vắt qua đường ngang giữa vẫn là đường kẻ) / giấy đề nghị không bảng
  có bút phê viết tay (`wd_ghichu`: góc nghiêng ước lượng theo dòng chữ); `wd_hoadon_gop`: hoá đơn như ML Kit thật đọc (chữ
  viết tay ngay lượt đầu, hai ô liền nhau thành một từ vắt qua đường kẻ dọc — phải tách lại đúng ô; kiểu chữ chỉ ghi lại);
  `wd_ngang`: bảng tổng hợp trên giấy nằm ngang (file Word phải là khổ ngang); `wd_maychu`: văn bản + bảng bằng phông máy
  chữ Liberation Mono (rộng hơn Times New Roman: dòng không được đè lên nhau; chữ hoa in thường không được thành đậm);
  `wd_tungan`: ba bảng chữ không chân toàn từ ngắn khó đo ("CCCD", "LỄ", "cũ", "Áo", "VAY"; cỡ, đậm, nghiêng phải đúng),
  `wd_tungan_dong`: cùng trang đó với khung từ THEO DÒNG (`line_frames`: cắt ngang dưới dấu của chữ hoa) thay vì sát mực;
  `wd_dondien`: đơn có dòng chấm / gạch dưới để
  điền (đứng riêng, dính vào nhãn, nhãn chỉ đọc được ở lượt nhận dạng lại — tham số `again` của `line`), một từ gạch chân,
  cột số nhiều cỡ; `wd_dondien_lech`: khung của dòng chấm lấn sang chữ đứng trước như Tesseract thật
  (+ bản mờ, bản nghiêng: đáp án ghi `skew_deg`,
  `EvalWord` kiểm góc khử nghiêng, sai quá 0,15 độ thì thoát mã 1; `words2.tsv` đánh số dòng lại từ 1 như lượt nhận dạng thứ
  hai thật) bằng Liberation Serif kèm `<tên>.words.tsv` ("nhận dạng chữ" lý tưởng) và đáp án `<tên>.gt.json`; `--photo
  <ảnh.jpg>` ghi ảnh chụp hoá đơn trên bàn (`tests/images/word_invoice.jpg`, bản sao ở `ios/Resources/TestImages/`: bước
  máy ảo "Chuyển sang Word hoá đơn..." chạy ML Kit thật, SelfTest iOS chạy Vision); `wd_congvan_ocr` / `wd_vanban_ocr`:
  chữ nhận dạng có lỗi chính tả kiểu ML Kit thật (`OCR_NOISE`), đáp án là chữ đúng — bộ sửa phải sửa hết (không có bộ sửa
  thì `check_docx.py` báo lỗi); `make_word_junk.py` sinh trang có kết quả nhận dạng đầy rác (`wj_dien_*`: biểu mẫu để điền đọc lộn xộn); `make_spell_cases.py` sinh
  `spell_cases.tsv` (dòng chữ tổng hợp làm hỏng kiểu bộ nhận dạng + chữ rác) -> `DumpCore --word` / `algotest --dump-word`
  ghi `spell.txt`, `compare_core.py --word` so hai bản; cuối file là các trang CÓ ĐÁP ÁN (`spell_expect.tsv`): văn bản đúng
  có địa danh / họ tên / tên dân tộc / thương hiệu ngoài từ điển + dòng không dấu (không được đổi chữ nào, kể cả viết hoa
  toàn bộ; các dòng `KEEP` chia 12 dòng một trang — ca cần ngữ cảnh CẢ TRANG, vd. họ "Giàng" cùng trang với "Hà Giang", từ
  láy hiếm cùng trang với từ hay gặp khác một dấu, đặt vào `KEEP_PAGES`) và lỗi kiểu ML Kit thật (phải sửa) —
  `check_spell.py <thư-mục> <spell.txt>...` kiểm, thoát mã 1 khi lệch; `gen_viet_spell.py` sinh `vispell.txt` từ các gói tải sẵn (wordfreq,
  underthesea, pyvi; hunspell-vi chỉ để lọc); `check_docx.py` kiểm file Word (cấu trúc OOXML, bảng / chữ / kiểu chữ so với đáp án, không hình
  nào trong bảng, ô bảng so cả đậm / nghiêng / cỡ — nhiều bảng cùng số hàng cột trên một trang thì so theo thứ tự —, dòng
  chấm / gạch dưới so không kể số dấu, gạch chân so từng khúc chữ; `--size a4|letter|fit`: khổ giấy đã chọn khi chạy `EvalWord <vào> <ra>
  <khổ>`; `--render`: dựng lại bằng LibreOffice + poppler, đo độ lệch vị trí từng dòng, không dòng nào đè lên dòng khác); `check_docx_zip.py` kiểm gói .docx bất kỳ; `gen_word_font.py`
  sinh bảng số đo phông; `make_release.sh` xuất bộ cài từ kết quả CI (xem cuối file).

## Lệnh thường dùng
- Build Android: `cd android && ./gradlew assembleDebug assembleRelease`
- Build Android không cần Gradle (Linux, dùng android.jar API 23): `android/build_apk.sh`
- Kiểm thử thuật toán: `javac -encoding UTF-8 -d out android/app/src/main/java/vn/quettailieu/scanner/core/*.java android/tools/desktop/*.java && java -cp out EvalSynth tests/images/gt.txt out/det`
- Kiểm thử vùng cắt tự động: `python3 tests/tools/make_edge_scenes.py out/edges 8 && java -cp out EvalEdges out/edges`.
- Kiểm thử đơn vị bản Android (JUnit + Robolectric, không cần plugin Gradle): `tests/tools/android_unit.sh <repo> <thư-mục-tạm-ngoài-repo> [Lớp...]`.
- Kiểm thử phần làm đẹp / xoá thông minh: `python3 tests/tools/make_retouch_images.py out/rt 1400 && java -cp out EvalRetouch out/rt`.
- Kiểm thử bộ lọc Làm phẳng: `python3 tests/tools/make_wavy_images.py out/wv 1400 && java -cp out EvalFlatten out/wv [thư-mục-ghi-ảnh-kết-quả]`;
  giữ nội dung ở ảnh nhỏ + không nắn méo trang phẳng: `python3 tests/tools/make_retouch_images.py out/f1500 1500 && java -cp out EvalKeep tests/images out/f1500`.
- Kiểm thử chuyển sang Word (cần phông `fonts-liberation`; `--render` cần LibreOffice + poppler):
  `python3 tests/tools/make_word_pages.py out/wd 2200 && java -cp out EvalWord out/wd out/wd-docx && python3 tests/tools/check_docx.py out/wd out/wd-docx --render`.
  Đối chiếu lõi Word Java ↔ Swift (mô hình trang, document.xml, hình cắt, từng phần của DOCX, cả ba khổ giấy):
  `java -cp out DumpCore --word out/wd out/wd-j && algotest --dump-word out/wd out/wd-s && python3 tests/tools/compare_core.py --word out/wd-j out/wd-s`
  (thêm `python3 tests/tools/make_word_junk.py out/wj` cho các trang rác).
- Kiểm thử độ bền: `java -cp out FuzzCore out/fuzz 60` (Java), `algotest --fuzz 60 <thư-mục-có-sample.jpg>` (Swift); file
  .docx do fuzz ghi ra kiểm bằng `python3 tests/tools/check_docx_zip.py out/fuzz`.
- Đối chiếu Java ↔ Swift: `python3 tests/tools/make_core_inputs.py in && python3 tests/tools/make_retouch_images.py in 700 && python3 tests/tools/make_wavy_images.py in 700 && java -cp out DumpCore in j && algotest --dump in s && python3 tests/tools/compare_core.py in j s`
  (`algotest` = `swiftc -O ios/Sources/{DocDetector,Enhancer,Retouch,Flatten,Geom,PdfWriter,WordFont,WordDoc,DocxWriter,DocLayout,VietSpell}.swift ios/Tests/linux/main.swift`).
- Sửa chính tả chữ nhận dạng: đối chiếu Java ↔ Swift trực tiếp `python3 tests/tools/make_spell_cases.py out/wj` rồi chạy
  `DumpCore --word` / `algotest --dump-word` trên `out/wj` (spell.txt) và kiểm đáp án (địa danh giữ nguyên, lỗi thật được
  sửa) `python3 tests/tools/check_spell.py out/wj out/wj-j/spell.txt out/wj-s/spell.txt`; sinh lại dữ liệu (sau khi đổi quy tắc chính tả trong
  generator): `python3 tests/tools/gen_viet_spell.py --wordfreq <wordfreq-3.1.1.whl> --underthesea <underthesea-9.5.0.whl>
  --pyvi <pyvi-0.1.1.whl>` (ghi cả hai bản sao; `--check` chỉ so). Tham số của mô hình nằm trong `VietSpell.java/.swift`
  (sửa cả hai); thận trọng hơn đầy đủ: văn bản đúng chính tả không được bị đổi — đổi quy tắc thì thêm dòng vào `KEEP` /
  `FIX` của `make_spell_cases.py` và thử cả danh sách tên riêng ngoài từ điển, cả dạng viết hoa toàn bộ.
- Chạy lại tại chỗ mọi bước kiểm thử thuật toán của CI (JVM + Swift trên Linux, đối chiếu hai bản):
  `tests/tools/localtests.sh <repo> <thư-mục-tạm-ngoài-repo> [bước...]` (xem đầu file: các bước, phông / công cụ cần có);
  kiểm biên dịch mã Android không cần Gradle: `tests/tools/android_compile.sh <repo> <thư-mục-tạm>`.
- Chạy riêng vài bước kiểm thử máy ảo: `gh workflow run android.yml --ref <nhánh> -f only='Xóa thông minh|Đánh dấu' -f apis='[34]'`
  (biến `TEST_ONLY` của `run_tests.py`; kết quả vẫn đẩy lên các nhánh `ci/android-*`).
- Bản web: dựng `web/build.sh` (JDK 17+, Gradle hoặc `android/gradlew`, Node 18+, Python 3; `SKIP_CORE=1 web/build.sh
  --no-zip` dựng lại nhanh khi chỉ sửa giao diện) -> `web/dist/` + `web/build/QuetTaiLieu-<bản>-pwa.zip`; chạy thử
  `node web/tests/serve.mjs web/dist 8080`; kiểm thử lõi `web/tests/coretests.sh <thư-mục-tạm> [img word deskew unglue
  licenses ocr]`; kiểm thử giao diện `node web/tests/e2e/run.mjs --browser chromium --out <thư-mục> [--only <biểu-thức>]` (cần
  Playwright; LUÔN dựng lại `dist` sau khi sửa `web/app`, và không dựng lại khi bộ kiểm thử đang chạy — bước kiểm thử
  thấy mã bản dựng đổi giữa chừng); nút Quay lại thật `xvfb-run -a -s "-screen 0 1280x900x24" node
  web/tests/realback/run.mjs --browser chromium --out <thư-mục>` (cần `xdotool`; chạy lại sau MỌI thay đổi ở chồng
  "Quay lại" của `ui.js` hoặc ở `onBack` của một màn hình); kiểm tĩnh `cd web && npx eslint@10 app tests tools`.
- Build iOS (macOS): `cd ios && xcodegen generate && xcodebuild -project QuetTaiLieu.xcodeproj -scheme QuetTaiLieu -sdk iphoneos -configuration Release CODE_SIGNING_ALLOWED=NO build`

## CI (GitHub Actions)
- `.github/workflows/android.yml`: build APK (Gradle, kèm ML Kit), bộ thử đơn vị, kiểm thử thuật toán (tìm mép, vùng cắt tự động, Retouch, Làm phẳng, chuyển sang
  Word — dựng lại bằng LibreOffice) + fuzz, chạy máy ảo API 24, 29 & 34 với `tests/android/run_tests.py` (job lỗi nếu có
  bước không đạt; bước "Chuyển sang Word" chạy ML Kit thật trên máy ảo, file .docx + dữ liệu nhận dạng đẩy về nhánh kết quả).
- `.github/workflows/ios.yml`: kiểm thử thuật toán Swift trên Linux (so toạ độ thật, fuzz, đối chiếu với bản Java — kể cả lõi
  Word), build IPA (ký ad-hoc, bỏ ảnh thử) + chạy tự kiểm thử trên iOS Simulator (`SelfTest.swift`: có chuyển sang Word bằng
  Vision), chụp màn hình.
- `.github/workflows/web.yml`: job `build` dựng bản web (TeaVM + Tesseract.js đã ghim), kiểm file bộ cài khớp bản dựng,
  ESLint, `web/tests/coretests.sh` -> nhánh `ci/pwa` (`summary.md`, `pwa/QuetTaiLieu-<bản>-pwa.zip`, `core-log/`,
  `word-ocr/*.docx`; dòng commit `pwa run=… sha=… status=…`); job `e2e` chạy `web/tests/e2e/run.mjs` trên Chromium,
  Firefox và WebKit (file PDF / Word xuất ra kiểm bằng `check_pdfs.py`, `check_docx_zip.py`) -> nhánh `ci/pwa-chromium`,
  `ci/pwa-firefox`, `ci/pwa-webkit` (`summary.md`, `shots/`, `fail_*.png|.log` của bước lỗi, `realback/summary.md` —
  nút Quay lại thật, chạy với `--strict`, cũng chép vào cuối `summary.md`; bước kiểm thử có giới hạn
  thời gian riêng ngắn hơn giới hạn của job nên lượt quá giờ vẫn đẩy kết quả dở dang, `status=failure`; dòng commit
  `pwa-<trình-duyệt> run=… sha=… status=…[ partial]`). KHÔNG dùng artifact (hạn mức lưu artifact của tài khoản đã từng
  đầy: "Artifact storage quota has been hit"): mỗi job tự dựng lại bản web và job `e2e` dừng nếu mã bản dựng của nó khác
  job `build` (cùng mã nguồn phải cho cùng bản dựng). Chạy khi đẩy lên `main` HOẶC nhánh `claude/**` có đổi `web/`, lõi
  Java, `vispell.txt`, `tests/tools`, `tests/images`; gọi tay: `gh workflow run web.yml --ref <nhánh>
  -f only='<biểu-thức>' -f browsers='["webkit"]'` (có `only` thì ghi "partial"; trình duyệt không chạy thì nhánh của nó
  vẫn ở commit cũ).
- `.github/workflows/pages.yml` (chỉ gọi tay: `gh workflow run pages.yml --ref <nhánh>`): đưa bản web lên
  <https://lupin2498.github.io/quet-tl/>. Không dựng lại — lấy file zip ở `ci/pwa`, dừng nếu bốn nhánh `ci/pwa*` chưa đều
  success đủ bước trên ĐÚNG commit của `--ref` (nên mọi commit, kể cả tài liệu, phải nằm trước lượt `web.yml` cuối) ->
  đẩy đè nhánh `gh-pages` (nguồn của GitHub Pages, chủ repo bật một lần trong Settings → Pages) -> chờ trang thật phát
  đúng bản, so từng file, dùng thử trên ba trình duyệt -> nhánh `ci/pages` (`summary.md`; dòng commit
  `pages run=… sha=… status=…`, `chua-bat-pages` = chưa bật Pages). `-f check_only=true`: chỉ kiểm trang đang chạy.
- Kết quả (APK/IPA, ảnh màn hình, logcat, summary.md) được đẩy đè lên các nhánh `ci/android-build`, `ci/android-24`,
  `ci/android-29`, `ci/android-34`, `ci/ios`, `ci/ios-algo`, `ci/pwa`, `ci/pwa-chromium`, `ci/pwa-firefox`, `ci/pwa-webkit`.
  Xem bằng `git fetch origin '+refs/heads/ci/*:refs/remotes/origin/ci/*' && git show origin/ci/android-34:summary.md`
  (log job trên GitHub có thể không tải được qua proxy — đọc kết quả từ các nhánh này).

## Quy ước
- Chuỗi giao diện tiếng Việt, đặt trực tiếp trong mã (UI dựng bằng code, không dùng XML layout).
- Android: cú pháp Java 8 nhưng KHÔNG dùng lambda/method reference (để `build_apk.sh` với `dx` vẫn chạy).
- Không thêm thư viện ngoài nếu không thật cần (hiện chỉ có ML Kit Text Recognition ở bản Android dựng bằng Gradle và
  Tesseract.js ở bản web — cả hai là bộ nhận dạng chữ của tính năng chuyển sang Word).
- Bản web: tính năng / lời nhắn / thứ tự xử lý theo bản Android (sửa giao diện Android thì xem có phải sửa `web/app`
  tương ứng); lõi thì không sửa riêng cho web. Phát hành bản web: bốn nhánh `ci/pwa`, `ci/pwa-chromium`, `ci/pwa-firefox`,
  `ci/pwa-webkit` đều `status=success` trên đúng commit, không "partial"; lấy file zip từ `ci/pwa` hoặc dựng lại (cùng
  mã nguồn cho cùng bản dựng) — `make_release.sh` chưa xuất bản web. Đưa bản mới lên
  trang công khai (`pages.yml`) chỉ làm khi chủ dự án yêu cầu (bản 1.7 đầu tiên: chủ dự án đồng ý, 30/12/2026).
- File Word: hàng bảng ghi `hRule="atLeast"` với `trHeight` = khoảng trống GIỮA hai viền (Word và LibreOffice >= 25 cộng
  bề dày viền vào hàng atLeast; LibreOffice 24.2 trở về trước thì không — `check_docx.py` tự dò trình dựng và bù). Kết quả
  dàn trang phải được kiểm bằng dữ liệu của bộ nhận dạng thật (ML Kit / Vision), không chỉ "nhận dạng lý tưởng" tổng hợp:
  khung từ của ML Kit có thể lệch nửa chữ, độ tin cậy theo thang riêng (lớp nối quy đổi về thang của lõi).
- Không đưa ảnh/tài liệu thật của người dùng lên repo (repo công khai) — chỉ dùng ảnh tổng hợp.
- Khoá ký `android/keystore/` không nằm trong repo; bản release từ CI là APK chưa ký. Xuất bộ cài:
  `tests/tools/make_release.sh <phiên-bản> <thư-mục-ra> [keystore]` — chỉ chạy khi sáu nhánh `ci/*` đều đạt trên đúng commit
  HEAD bằng lượt chạy ĐỦ bước (lượt dispatch có `only` ghi "partial" và bị từ chối; mọi commit, kể cả tài liệu, phải nằm
  trước lượt CI cuối), ký APK bằng khoá gốc (kiểm SHA-256 chứng thư; `build_apk.sh` tự sinh khoá MỚI khi thiếu file — không dùng khoá đó
  để phát hành) và lấy IPA từ `ci/ios`.
- Giấy phép dữ liệu: `vispell.txt` lấy tần suất từ wordfreq nên mang giấy phép **CC BY-SA 4.0** — chủ dự án đã chấp nhận
  phát hành kèm giấy phép này (16/11/2026), không cần hỏi lại. Giấy phép đòi mọi bản phân phối ghi nguồn, nêu phần đã
  sửa, kèm đường dẫn giấy phép: ghi chú đầy đủ nằm ở đầu chính file dữ liệu (đi theo APK / IPA; cả nguồn Apache-2.0 / MIT
  của hai danh sách từ) và ở mục "Dữ liệu bên thứ ba" của README.md; `make_release.sh` từ chối xuất khi file trong
  hai gói khác file của commit hoặc ghi chú thiếu đường dẫn giấy phép, và xuất `QuetTaiLieu-<bản>-GIAY-PHEP.txt` — GỬI
  KÈM bộ cài. Đổi / thêm nguồn dữ liệu: sửa `NOTICE` trong `gen_viet_spell.py` + README, sinh lại cả hai bản sao.
  Ứng dụng chưa có màn hình "Giới thiệu / Giấy phép"; đưa lên chợ ứng dụng thì ghi nguồn + giấy phép ở trang mô tả.
