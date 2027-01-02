# Quét Tài Liệu — bản web (PWA)

Bản chạy trên trình duyệt của ứng dụng Quét Tài Liệu: mở bằng một địa chỉ web, **cài được lên màn hình chính** như một
ứng dụng (Android, iPhone / iPad, máy tính) và **dùng được khi không có mạng**. Tính năng và giao diện theo bản Android:
chụp / nhập ảnh → tự tìm mép trang → kéo tay cầm chỉnh 4 góc → nắn phẳng theo khổ giấy → bộ lọc (có Làm phẳng, kết hợp
nhiều bộ lọc) → Xóa thông minh, Đánh dấu, tiêu đề trang, cắt dán → lưu / chia sẻ PDF, JPG, chuyển sang Word (.docx).

Ảnh và tài liệu **không rời khỏi máy**: mọi xử lý ảnh, nhận dạng chữ chạy ngay trong trình duyệt; tài liệu nằm trong bộ
nhớ của trình duyệt (IndexedDB); trang không gọi tới máy chủ nào khác ngoài nơi phát chính nó (chính sách nội dung CSP
chặn, bộ kiểm thử kiểm lại ở mọi bước).

## Cách làm

- **Lõi thuật toán là đúng mã Java của bản Android** (`android/app/src/main/java/vn/quettailieu/scanner/core/`), biên
  dịch sang JavaScript bằng [TeaVM](https://teavm.org) — không có bản port tay thứ ba. Phần bổ trợ biên dịch
  `FloatPlugin` làm tròn mọi phép tính `float` về độ chính xác đơn (`Math.fround`), nên bản JavaScript cho **đúng kết
  quả của JVM**: ảnh trùng từng điểm ảnh, PDF trùng từng byte, `document.xml` trùng từng ký tự (CI đối chiếu).
- Giao diện viết bằng mô-đun JavaScript thuần (không khung, không bộ đóng gói), chuỗi tiếng Việt đặt trong mã như bản
  Android. Lõi chạy trong Web Worker (xem trước / dựng ảnh kết quả / xuất file là ba worker riêng).
- Thư viện ngoài duy nhất: bộ nhận dạng chữ **Tesseract.js** (mô hình tiếng Việt đóng kèm, chạy trên máy) cho tính năng
  chuyển sang Word — vai trò của ML Kit ở bản Android và Vision ở bản iOS.

## Cấu trúc

| Đường dẫn | Nội dung |
|---|---|
| `src/main/java/…/web/WebCore.java` | Lớp nối: các hàm của lõi xuất cho JavaScript (mảng điểm ảnh đi qua ranh giới không sao chép). `F32.java` + `src/plugin/…/FloatPlugin.java`: phép tính float đúng như JVM. |
| `app/` | Ứng dụng: `index.html`, `css/app.css`, `manifest.webmanifest`, `sw.js` (lưu sẵn để dùng ngoại tuyến, cập nhật, nhận ảnh chia sẻ), `js/` — `main.js` (khởi động), `ui.js` (màn hình / hộp thoại / chồng "Quay lại" / chặn chạm đúp), `store.js` (tài liệu trong IndexedDB), `processor.js` (dựng ảnh kết quả không phá huỷ), `exporter.js` + `wordexport.js` + `ocr.js` (PDF / JPG / Word), `deskew.js` (nắn nghiêng trước khi nhận dạng chữ), `screens/` (trang chủ, cắt 4 góc, chỉnh sửa, Xóa thông minh, Đánh dấu, tài liệu). `js/icons.js` sinh bằng `tools/gen_icons.py` từ biểu tượng của bản Android. |
| `tools/` | `build_dist.py` gom bản phát hành + file bộ cài, `HUONG-DAN.txt` (hướng dẫn đi kèm bộ cài), bộ sinh biểu tượng. |
| `licenses/` | Ghi chú nguồn + nguyên văn giấy phép của các thành phần đi kèm; bước dựng ghép thành `licenses.txt` (trong ứng dụng: ⋮ → Giới thiệu & giấy phép) và `GIAY-PHEP.txt` của bộ cài. |
| `tests/` | `coretests.sh` (kiểm thử lõi, không cần trình duyệt), `core/` (đối chiếu JVM ↔ JavaScript, nắn nghiêng, tách từ dính, chuyển sang Word bằng bộ nhận dạng thật trong Node), `e2e/` (kiểm thử giao diện bằng Playwright), `serve.mjs` (máy chủ trang tĩnh để thử). |

## Dựng

Cần JDK 17+, Gradle (hoặc dùng `android/gradlew`), Node 18+, Python 3.

```bash
web/build.sh
```

Kết quả: thư mục `web/dist/` (trang tĩnh tự chứa đủ mọi thứ) và file bộ cài `web/build/QuetTaiLieu-<phiên-bản>-pwa.zip`
(thư mục `app/` = `dist/`, kèm `HUONG-DAN.txt` và `GIAY-PHEP.txt`). Cùng mã nguồn cho cùng kết quả từng byte; mã bản dựng
(băm nội dung) hiện trong Giới thiệu. `SKIP_CORE=1 web/build.sh --no-zip` dựng lại nhanh khi chỉ sửa giao diện.

Chạy thử trên máy:

```bash
node web/tests/serve.mjs web/dist 8080
```

rồi mở `http://localhost:8080` (`PAGES=/quet-tl/` đặt trước lệnh: phát ở thư mục con theo cách của GitHub Pages).

## Đưa lên mạng, cài lên máy

Chép nguyên thư mục `dist/` (thư mục `app/` trong file bộ cài) lên một nơi phát trang tĩnh qua **HTTPS** — GitHub Pages,
Cloudflare Pages, Netlify, máy chủ riêng; đặt ở thư mục con cũng được. Cách cài trên từng loại máy, cách cập nhật và các
lưu ý cho người dùng: `tools/HUONG-DAN.txt`.

Trang chính thức: <https://lupin2498.github.io/quet-tl/> (GitHub Pages, phát từ nhánh `gh-pages`). Đưa bản mới lên — chỉ
gọi tay, sau khi `web.yml` đạt đủ trên commit đó:

```bash
gh workflow run pages.yml --ref <nhánh>
```

`pages.yml` không dựng lại: lấy file bộ cài đã kiểm thử ở `ci/pwa`, dừng nếu bốn nhánh `ci/pwa*` chưa đều success đủ bước
trên đúng commit, đẩy lên `gh-pages`, chờ trang thật phát đúng bản rồi so từng file (`tests/live.mjs`) và dùng thử trên ba
trình duyệt (`run.mjs --url`). Kết quả ở nhánh `ci/pages`; `-f check_only=true` chỉ kiểm trang đang chạy.

GitHub Pages đệm mọi file 10 phút: ngay sau khi đưa bản mới lên, `sw.js` có thể đã mới mà file khác còn cũ. Service worker
đối chiếu từng file tải về với mã băm trong danh sách; còn lệch thì bản mới không được cài, bản đang dùng giữ nguyên và lần
mở sau tự thử lại — không bao giờ trộn hai bản.

## Kiểm thử

```bash
web/tests/coretests.sh <thư-mục-tạm>
```

Lõi JavaScript so với JVM trên ảnh tổng hợp (từng điểm ảnh / byte), lõi Word + sửa chính tả (từng ký tự), ước lượng góc
nghiêng, tách các từ bị đọc dính, file giấy phép, chuyển sang Word bằng Tesseract thật trên các trang có đáp án.

```bash
node web/tests/e2e/run.mjs --browser chromium --out <thư-mục-kết-quả>
```

Kiểm thử giao diện trên trình duyệt thật (71 bước, WebKit 70: từ nhập ảnh, cắt, lọc, xoá, đánh dấu tới xuất PDF / JPG / Word, ngoại
tuyến, cập nhật phiên bản, khôi phục bản đang quét dở, hết chỗ lưu, hai thẻ cùng lúc, xoay màn hình, bàn phím…). Cần
Playwright cài riêng (`npm i --no-save playwright && npx playwright install chromium`); `--only <biểu-thức>` chạy vài
bước. `steps.mjs` là luồng chính, `steps_edge.mjs` là các tình huống ngoài luồng chính (worker chết giữa
chừng, kho từ chối ghi, file trong kho hỏng, đóng ứng dụng giữa lúc nhập ảnh, thẻ bị che, tài liệu 150 trang,
trợ năng…); bước cuối bấm ngẫu nhiên khắp ứng dụng theo hạt giống cố định, chạy dài hơn bằng
`MONKEY_SEED=<số> MONKEY_ACTIONS=<số>`.
File PDF / Word xuất ra kiểm tiếp bằng `tests/tools/check_pdfs.py`, `check_docx_zip.py`. `summary.md` được ghi
lại sau từng bước (lượt chạy bị dừng giữa chừng vẫn để lại kết quả, dòng đầu ghi "LƯỢT CHẠY CHƯA XONG"); bước chạy quá
`STEP_TIMEOUT_S` giây (mặc định 360) bị coi là treo và tính là lỗi. Phông chữ của máy chạy thử đổi bề rộng chữ (máy CI
dùng DejaVu Sans, rộng hơn Roboto / Inter ~12 %): bố cục không được dựa vào bề rộng chữ. Riêng WebKit của Playwright:
`setOffline` chặn cả yêu cầu mà service worker trả lời từ bộ lưu sẵn (bước thử ngoại tuyến tắt hẳn máy chủ), thuộc tính
gán thẳng vào `navigator.storage` mất khi bộ dọn rác chạy, và lớp phủ vẽ trong `requestAnimationFrame` có thể chưa vẽ
xong khi lệnh kế tiếp của bộ kiểm thử tới.

```bash
xvfb-run -a -s "-screen 0 1280x900x24" node web/tests/realback/run.mjs --browser chromium --out <thư-mục-kết-quả>
```

Nút Quay lại THẬT của trình duyệt (cần thêm `xdotool`): mở trình duyệt có giao diện trong màn hình ảo, bấm nút Quay lại
trên thanh công cụ như người dùng bấm, qua các kịch bản hay gặp (Sửa → Quay lại → Quay lại, bản quét mới hỏi "Bỏ tài
liệu này?", hộp thoại, bảng bộ lọc, đang chuyển sang Word, chọn ảnh chậm; WebKit thêm trường hợp ứng dụng là trang đầu
tiên của thẻ). Bộ e2e không thay được phép thử này: `page.goBack()` của Playwright lùi đúng một mục lịch sử, còn nút của
trình duyệt bỏ qua các mục mà trang tạo ra khi người dùng không thao tác (xem "Nút Quay lại" ở dưới). Kịch bản không
được chạy lệnh nào vào trang giữa hai lần bấm — lệnh `evaluate` của Playwright kèm một "thao tác giả" làm trình duyệt
gỡ dấu bỏ qua, lỗi biến mất — nên trang tự báo trạng thái qua console. Không tìm ra nút Quay lại (giao diện trình duyệt
khác đi) thì ghi "không chạy được" và thoát mã 0, trừ khi có `--strict` (CI chạy với `--strict`). Riêng trường hợp "chọn ảnh chậm" trên WebKit
không thử được đúng như thật dưới Playwright (lệnh trao file kèm thao tác giả, hộp thoại chọn file thật không mở): đã
thử tay bằng cách chạy thẳng `minibrowser-gtk/MiniBrowser <trang-khác>` của Playwright trong Xvfb, gõ địa chỉ ứng dụng
vào thanh địa chỉ (để trước ứng dụng còn một trang), chọn ảnh qua hộp thoại thật để mở hơn 10 giây rồi bấm nút Quay lại
— bản 1.7 đầu tiên văng về trang trước, bản này về trang chủ; xem ghi chú ở `slowImport` trong `run.mjs`.

```bash
cd web && npx eslint@10 app tests tools
```

CI: `.github/workflows/web.yml` chạy tất cả các bước trên với Chromium, Firefox và WebKit; kết quả đẩy lên nhánh `ci/pwa`
(bản dựng, file bộ cài, kiểm thử lõi) và `ci/pwa-chromium`, `ci/pwa-firefox`, `ci/pwa-webkit` (`summary.md`, ảnh màn hình).

## Khác với bản Android / iOS

- **Chụp ảnh** dùng máy ảnh của hệ thống (trình duyệt mở ứng dụng máy ảnh rồi nhận ảnh về), không có khung ngắm riêng
  với đường viền trang trực tiếp như bản Android.
- **Chuyển sang Word**: Tesseract đọc chữ in rõ tốt nhưng kém ML Kit / Vision ở chữ viết tay và ảnh mờ, và chậm hơn (vài
  giây mỗi trang). Bộ nhận dạng (~4,5 MB) được lưu sẵn cùng ứng dụng nên dùng được ngoại tuyến. Trang nghiêng từ 3 độ
  được nắn thẳng trước khi nhận dạng (riêng bản web: Tesseract không đọc được trang nghiêng quá ~8 độ). Hai ba từ đứng
  sát nhau trong ô bảng hay bị Tesseract đọc dính ("Sốlượng", "Bàn7"): `unglue.js` tách lại ở khe trắng thật trên ảnh, chỉ
  tại chỗ mà chính tả cho biết là hai từ; chữ số dính nhau và hai từ đều không dấu thì để nguyên. Máy không chạy
  được bộ nhận dạng thì trang vào Word dạng ảnh, có báo.
- **Lưu trữ** nằm trong bộ nhớ của trình duyệt: xoá dữ liệu trình duyệt là mất tài liệu; trình duyệt có thể tự dọn khi
  máy đầy (Giới thiệu → "Giữ dữ liệu lâu dài" xin trình duyệt đừng dọn). Hết chỗ thì ứng dụng báo "hết dung lượng lưu trữ
  — hãy xoá bớt tài liệu cũ" và không làm hỏng tài liệu đã có.
- **Một thẻ một lúc**: mở ứng dụng ở thẻ thứ hai thì thẻ đó chờ (hoặc bấm "Dùng ở đây" để thẻ kia nhường) — hai thẻ cùng
  sửa một tài liệu sẽ ghi đè nhau.
- **Lưu file** qua trình duyệt (thư mục Tải về); trên iPhone / iPad qua bảng chia sẻ. Chia sẻ dùng bảng chia sẻ của hệ
  thống khi trình duyệt hỗ trợ.
- Ảnh không có mép giấy (trang phẳng không viền, ảnh chụp màn hình): bộ tìm mép dùng chung có thể chọn khung của bảng
  trong trang làm vùng cắt — kéo lại 4 góc hoặc tắt "Tự động cắt" (hành vi của lõi dùng chung, không riêng bản web).

## Trình duyệt

Đã kiểm thử tự động trên Chromium, Firefox và WebKit (bản đi kèm Playwright ghim trong `web.yml`). Ứng dụng cần mô-đun
JavaScript trong Web Worker, WebAssembly, IndexedDB — theo tài liệu của các trình duyệt là Chrome / Edge 80+, Safari 15+,
Firefox 114+ (các bản cũ chưa được thử); cài lên màn hình chính trên iPhone / iPad nên dùng iOS 16.4 trở lên. Trình duyệt
quá cũ nhận được lời báo thay vì màn hình trắng. Chưa được thử trên điện thoại thật.

Phiên WebKit của bộ kiểm thử là phiên tạm, như chế độ duyệt riêng tư của Safari: ở đó IndexedDB từ chối mọi Blob / File,
nên dữ liệu ảnh được lưu dạng ArrayBuffer (`store.js`) — ứng dụng dùng được cả khi duyệt riêng tư (tài liệu mất khi đóng
cửa sổ riêng tư, theo cách trình duyệt làm).

Nút Quay lại: mỗi màn hình / hộp thoại ứng với một mục lịch sử của trình duyệt, nên nút Quay lại (hoặc cử chỉ vuốt)
đóng từng lớp và không thoát khỏi ứng dụng giữa chừng. Các trình duyệt xử lý lệnh lùi lịch sử khác nhau — WebKit gộp hai
lệnh `history.back()` gọi liền nhau làm một và bỏ lệnh lùi đang chờ khi một lượt tải file về bắt đầu, Firefox huỷ lệnh lùi
khi `pushState` tới trước — nên `ui.js` không đếm từng lệnh mà đánh số từng mục lịch sử rồi đồng bộ theo vị trí: thừa
thì lùi một lần, thiếu thì đẩy thêm, lệnh lùi không có kết quả thì gọi lại. Trang được tải lại khi đang ở sâu trong ứng
dụng (nút "Tải lại" của bản cập nhật) thì các mục lịch sử cũ được lùi qua, nút Quay lại ở trang chủ rời ứng dụng ngay.

Nút Quay lại của trình duyệt còn **bỏ qua** các mục lịch sử mà trang tạo ra khi người dùng không thao tác (cách các hãng
chống trang web giữ chân người dùng), mỗi hãng một kiểu — đo bằng `web/tests/realback/`:

- Chrome / Edge: sau một lần người dùng bấm Quay lại, `pushState` gọi khi chưa có thao tác mới làm MỌI mục lịch sử của
  trang bị bỏ qua — lần bấm kế tiếp rời hẳn ứng dụng. Bản trước mắc đúng chỗ này: màn hình chỉnh sửa tự xử lý Quay lại
  (lưu rồi mới đóng), ứng dụng đẩy lại mục lịch sử của nó, bấm Quay lại lần nữa là văng ra ngoài.
- Firefox: mục mà người dùng chưa thao tác lúc nó đang hiện bị bỏ qua.
- Safari (WebKit): mục tạo quá ~10 giây sau thao tác cuối bị đánh dấu vĩnh viễn, và chọn ảnh trong bộ chọn file của hệ
  điều hành không tính là thao tác; bấm Quay lại ở mục như thế thì lùi qua cả mục gốc của ứng dụng, trừ khi trước ứng
  dụng không còn trang nào.

Vì vậy: một lần bấm Quay lại đóng đúng một lớp dù trình duyệt đã lùi qua mấy mục; lớp từ chối đóng (đang lưu, cần hỏi
lại) thì ứng dụng TIẾN lại mục cũ bằng `history.go(+n)` chứ không đẩy mục mới; sau lần bấm Quay lại, chưa có thao tác
mới thì không đẩy mục nào (Safari: chỉ đẩy trong 5 giây sau thao tác, trừ khi ứng dụng là trang đầu tiên của thẻ — mở từ
biểu tượng trên màn hình chính) — lớp mở ra lúc đó dùng chung mục lịch sử của lớp dưới cho tới lần chạm kế tiếp. Chụp /
chọn ảnh bằng bộ chọn của hệ thống thường lâu hơn thế, nên trên Safari ứng dụng giữ sẵn một mục lịch sử ngay lúc người
dùng chạm nút mở bộ chọn (`reserveBack`), màn hình cắt trang mở ra sau đó tiến tới đúng mục ấy: bấm Quay lại ở đó đóng
màn hình cắt chứ không rời ứng dụng (bản trước rời ứng dụng — đã thử bằng hộp thoại chọn file thật).
Còn lại, không sửa được từ phía trang web: khi người dùng chưa chạm gì vào trang (vừa mở ứng dụng, kể cả khi ứng dụng
được mở để nhận ảnh chia sẻ từ ứng dụng khác) thì nút Quay lại rời ứng dụng — bản đang quét dở vẫn được giữ và khôi
phục khi mở lại.

## Giấy phép các thành phần đi kèm

`licenses/00-GHI-CHU.txt` liệt kê: TeaVM và phần thư viện chạy của nó trong `core.js` (Apache 2.0; JZlib, số liệu
Unicode CLDR), Tesseract.js / tesseract.js-core / mô hình tiếng Việt (Apache 2.0) cùng các thư viện biên dịch trong lõi
nhận dạng (Leptonica, zlib, libpng, libjpeg, LibTIFF, libwebp, GIFLIB, OpenLibm, phần thư viện chạy của Emscripten) và
các gói JavaScript gói trong file dựng sẵn của Tesseract.js, dữ liệu sửa chính tả `vispell.txt` (**CC BY-SA 4.0** — xem
README ở thư mục gốc), biểu tượng Material Design. Bước dựng **dừng** khi giấy phép của gói npm đang cài không còn khớp
nguyên văn đã ghi, khi file dựng sẵn của Tesseract.js gói thêm / bớt gói so với danh sách đã ghi giấy phép, hoặc khi ghi
chú của `vispell.txt` thiếu đường dẫn giấy phép. Nâng phiên bản Tesseract.js / TeaVM thì rà lại thư mục này.
