import Compression
import UIKit
import Vision

/// Chuyển tài liệu đã quét sang Word (.docx) giữ nguyên bố cục: với từng trang (ảnh kết quả đã nắn phẳng + lọc) Vision
/// nhận dạng chữ ngay trên máy rồi DocLayout dàn lại — chữ thành chữ Word đúng vị trí và cỡ, bảng kẻ thành bảng Word, con
/// dấu / chữ ký / logo giữ lại dưới dạng hình đúng chỗ; DocxWriter ghi file. Phần mực chữ mà lượt nhận dạng đầu bỏ sót
/// (chữ viết tay đè lên đường kẻ ô bảng...) được nhận dạng lại trên ảnh chỉ còn phần mực đó (lượt 2) rồi điền vào đúng ô /
/// dòng — ô bảng không bao giờ chứa hình. Chữ của bộ nhận dạng được sửa chính tả tiếng Việt (VietSpell) trước khi dàn trang.
/// Trang không nhận dạng được chữ được đưa vào nguyên dạng ảnh. Bản Android: WordExport.java (ML Kit).
enum WordExport {
    /// Cạnh dài tối đa của ảnh trang đem nhận dạng + phân tích (khoảng 200 dpi với trang A4).
    static let maxLong: CGFloat = 2400
    /// Trang độ phân giải thấp (ảnh nhập từ nguồn khác, cạnh dài dưới mức này): chữ chỉ cao 7-10 điểm ảnh, bộ nhận dạng đọc
    /// sai dấu và đặt khung lệch -> phóng ảnh lên (tối đa 3 lần, tới cạnh dài maxLong) riêng cho bước nhận dạng; việc dàn
    /// trang vẫn dùng ảnh gốc.
    static let ocrMinLong: CGFloat = 1600
    /// Trang lớn hơn ảnh phân tích (ảnh kết quả đầy đủ dài tới ImageOps.maxOut = 3508, A4 ở 300 dpi): thu về maxLong thì chữ
    /// thường cỡ 9-10 pt chỉ còn cao ~14 điểm ảnh, dấu chồng "ấ / ố / ệ" còn 2-3 điểm ảnh — bộ nhận dạng đọc sai dấu (một
    /// nguyên nhân sai chính tả của file Word). Bước nhận dạng chạy trên ảnh trang đầy đủ (cạnh dài tới mức này); khung các
    /// từ là toạ độ chuẩn hoá nên quy thẳng về ảnh phân tích; việc dàn trang vẫn dùng ảnh maxLong.
    static let ocrFullLong: CGFloat = 3600
    /// Chỉ để tự kiểm thử: cạnh dài lớn nhất của các ảnh đã đem nhận dạng (SelfTest đặt lại 0 trước khi đo).
    static var testOcrLong = 0
    static let confScale: Float = 2
    /// Chỉ để tự kiểm thử: số lần nhận dạng kế tiếp báo lỗi (như khi GPU bị từ chối lúc ứng dụng ở nền).
    static var testFailures = 0
    /// Chỉ dùng khi tự kiểm thử (SelfTest, nil khi chạy thật): các từ của lượt nhận dạng đầu bị bỏ như bộ nhận dạng đọc sót
    /// -> chạy được lượt nhận dạng lại (Vision thường đọc hết chữ viết tay của trang thử ngay lượt đầu).
    static var testDropFirstPass: ((DocLayout.Word) -> Bool)?
    static let jpegQuality: CGFloat = 0.9

    struct Cancelled: Error {}

    /// Cờ huỷ dùng chung giữa luồng chính (nút Huỷ) và luồng chuyển đổi.
    final class CancelFlag {
        private let lock = NSLock()
        private var flag = false

        func cancel() {
            lock.lock()
            flag = true
            lock.unlock()
        }

        var isCancelled: Bool {
            lock.lock()
            defer { lock.unlock() }
            return flag
        }
    }

    /// Số liệu của một lần chuyển (để báo cho người dùng và kiểm thử).
    struct Stats {
        var pages = 0
        var textPages = 0
        var words = 0
        var lines = 0
        var tables = 0
        var pictures = 0
        /// Số từ đọc được ở lượt nhận dạng lại (chữ viết tay trong ô bảng...).
        var reread = 0
        /// Bộ nhận dạng của máy đọc được tiếng Việt (iOS 16 trở lên).
        var vietnamese = true

        /// Ghi chú kèm thông báo kết quả khi có trang không chuyển được thành chữ.
        var note: String {
            if textPages == 0 { return " — không nhận dạng được chữ nên các trang được đưa vào dưới dạng ảnh" }
            var s = ""
            if textPages < pages { s = " — \(pages - textPages) trang không nhận dạng được chữ, giữ dạng ảnh" }
            if !vietnamese { s += " — iOS 15 chưa nhận dạng được dấu tiếng Việt, nên cập nhật iOS 16 trở lên" }
            return s
        }
    }

    // MARK: nhận dạng chữ

    /// Ngôn ngữ nhận dạng: tiếng Việt (Vision hỗ trợ từ iOS 16) rồi tiếng Anh.
    static func languages(_ req: VNRecognizeTextRequest) -> [String] {
        let supported = (try? req.supportedRecognitionLanguages()) ?? []
        var out = [String]()
        for want in ["vi-VT", "vi-VN", "vi", "en-US"] where supported.contains(want) {
            if want.hasPrefix("vi"), out.contains(where: { $0.hasPrefix("vi") }) { continue }
            out.append(want)
        }
        return out
    }

    /// Ảnh phóng to cho bước nhận dạng (nil nếu ảnh đã đủ lớn hoặc không tạo được).
    private static func upscaled(_ cg: CGImage) -> CGImage? {
        let l = CGFloat(max(cg.width, cg.height))
        guard l > 0, l < ocrMinLong else { return nil }
        let k = min(3, maxLong / l)
        let tw = max(1, Int((CGFloat(cg.width) * k).rounded())), th = max(1, Int((CGFloat(cg.height) * k).rounded()))
        guard let ctx = CGContext(data: nil, width: tw, height: th, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
        ctx.interpolationQuality = .high
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: tw, height: th))
        return ctx.makeImage()
    }

    /// Nhận dạng chữ trong ảnh trang: mỗi từ kèm khung theo điểm ảnh của `cg` (gốc trên-trái), chỉ số dòng, độ tin cậy.
    /// Ảnh độ phân giải thấp được phóng lên trước khi nhận dạng; `full` (ảnh trang đầy đủ mà `cg` được thu nhỏ từ đó) lớn
    /// hơn hẳn `cg` thì nhận dạng trên `full` (khung trả về chuẩn hoá nên vẫn quy về `cg`).
    static func recognize(_ cg: CGImage, full: CGImage? = nil) throws -> (words: [DocLayout.Word], vietnamese: Bool) {
        let req = VNRecognizeTextRequest()
        req.recognitionLevel = .accurate
        req.usesLanguageCorrection = true
        let langs = languages(req)
        if !langs.isEmpty { req.recognitionLanguages = langs }
        var img = cg
        let l = max(cg.width, cg.height)
        if let f = full, max(f.width, f.height) >= l + l / 8 {
            img = ImageOps.scaledCG(f, maxDim: ocrFullLong)
        } else if let up = upscaled(cg) {
            img = up
        }
        testOcrLong = max(testOcrLong, max(img.width, img.height))
        if testFailures > 0 {
            testFailures -= 1
            throw ImageOps.OpError(message: "lỗi giả lập")
        }
        let handler = VNImageRequestHandler(cgImage: img, options: [:])
        try handler.perform([req])
        let W = Float(cg.width), H = Float(cg.height)
        var out = [DocLayout.Word]()
        var line = 0
        for obs in req.results ?? [] {
            guard let cand = obs.topCandidates(1).first else { continue }
            line += 1
            let s = cand.string
            var i = s.startIndex
            while i < s.endIndex {
                // từng từ (ngăn bởi khoảng trắng) với khung riêng của nó
                while i < s.endIndex, s[i].isWhitespace { i = s.index(after: i) }
                var j = i
                while j < s.endIndex, !s[j].isWhitespace { j = s.index(after: j) }
                if j > i {
                    let range = i..<j
                    // dấu tiếng Việt về dạng dựng sẵn (một ký tự) để đo bề rộng chữ và ghi ra Word nhất quán
                    let text = String(s[range]).precomposedStringWithCanonicalMapping
                    if let box = try? cand.boundingBox(for: range), !text.isEmpty {
                        let r = box.boundingBox
                        let x0 = Float(r.minX) * W, x1 = Float(r.maxX) * W
                        let y0 = (1 - Float(r.maxY)) * H, y1 = (1 - Float(r.minY)) * H
                        if x0.isFinite, x1.isFinite, y0.isFinite, y1.isFinite, x1 > x0, y1 > y0 {
                            let w = DocLayout.Word(text: text, x0: x0, y0: y0, x1: x1, y1: y1, line: line)
                            // Vision chỉ báo ba mức 0,3 / 0,5 / 1,0 và mức 0,3 vẫn thường đọc đúng; lõi coi dưới 0,5 là
                            // không đọc được -> nhân đôi (rác do đọc hình thành chữ đã có các phép lọc hình học của lõi)
                            w.conf = min(1, cand.confidence * confScale)
                            out.append(w)
                        }
                    }
                }
                i = j
            }
        }
        return (out, langs.contains(where: { $0.hasPrefix("vi") }))
    }

    /// Nhận dạng chữ lúc ứng dụng ở phía trước (người dùng chuyển qua ứng dụng khác thì đợi họ quay lại — ở nền Vision báo lỗi
    /// và trang sẽ vào Word thành ảnh); lỗi nhất thời thì thử lại một lần. nil: không nhận dạng được. Bấm Huỷ: ném Cancelled.
    private static func read(_ cg: CGImage, full: CGImage? = nil, cancel: CancelFlag?) throws -> (words: [DocLayout.Word], vietnamese: Bool)? {
        for _ in 0..<2 {
            let r = try? Foreground.shared.run(redo: false, stop: { cancel?.isCancelled == true }) { try recognize(cg, full: full) }
            if cancel?.isCancelled == true { throw Cancelled() }
            if let r = r { return r }
        }
        return nil
    }

    // MARK: từng trang

    private static func jpeg(_ cg: CGImage) -> [UInt8]? {
        guard let d = UIImage(cgImage: cg).jpegData(compressionQuality: jpegQuality) else { return nil }
        return [UInt8](d)
    }

    /// Trang chỉ gồm ảnh trang.
    static func picturePage(_ cg: CGImage, sizeMode: Int) throws -> WordDoc.Page {
        let page = DocLayout.picturePage(cg.width, cg.height, sizeMode)
        guard let data = jpeg(cg) else { throw ImageOps.OpError(message: "Không nén được ảnh trang") }
        for pic in page.pics {
            pic.data = data
            pic.ext = "jpeg"
        }
        return page
    }

    /// Một trang: nhận dạng chữ -> dàn trang; không đọc được chữ thì trang đó vào Word dưới dạng ảnh.
    /// cancel (có thể nil): hỏi lại nút Huỷ trước lượt nhận dạng lại (thêm một lượt Vision mất vài giây) -> ném Cancelled.
    static func convertPage(_ url: URL, sizeMode: Int, stats: inout Stats, cancel: CancelFlag? = nil) throws -> WordDoc.Page {
        guard let full = ImageOps.loadCG(url) else { throw ImageOps.OpError(message: "Không đọc được ảnh trang") }
        let cg = ImageOps.scaledCG(full, maxDim: maxLong)
        var words = [DocLayout.Word]()
        if cg.width >= 32, cg.height >= 32 {
            if let r = try read(cg, full: full, cancel: cancel) {
                words = r.words
                if !r.vietnamese { stats.vietnamese = false }
            }
            // chỉ để tự kiểm thử (SelfTest): bỏ một số từ của lượt đầu như khi bộ nhận dạng bỏ sót, để chạy lượt nhận dạng lại
            if let drop = testDropFirstPass { words.removeAll(where: drop) }
        }
        var page: WordDoc.Page?
        if !words.isEmpty, let px = ImageOps.rgbaPixels(cg, maxDim: CGFloat(max(cg.width, cg.height))) {
            var r = DocLayout.analyze(px.data, px.w, px.h, words, sizeMode)
            // người dùng đã bấm Huỷ trong lúc nhận dạng lượt đầu: dừng ngay, không chạy thêm lượt nhận dạng lại
            if r.rereadN > 0 && cancel?.isCancelled == true { throw Cancelled() }
            // lượt 2: nhận dạng lại phần mực chữ chưa đọc được (chữ viết tay trong ô bảng...) trên ảnh chỉ còn phần mực đó,
            // đường kẻ đã xoá; các từ đọc được điền vào đúng ô / dòng khi phân tích lại (lỗi thì giữ kết quả lượt đầu)
            if r.rereadN > 0, let img = r.rereadImage(), let cg2 = ImageOps.cgImage(rgba: img, w: px.w, h: px.h),
               let again = try read(cg2, cancel: cancel), !again.words.isEmpty {
                for wd in again.words { wd.pass = 1 }
                r.release()
                r = DocLayout.analyze(px.data, px.w, px.h, words + again.words, sizeMode)
                stats.reread += again.words.count
            }
            var ok = r.lines > 0
            if ok {
                for pic in r.page.pics {
                    let pw = max(1, pic.px1 - pic.px0), ph = max(1, pic.py1 - pic.py0)
                    guard let crop = ImageOps.cgImage(rgba: r.picture(pic), w: pw, h: ph), let data = jpeg(crop) else {
                        ok = false
                        break
                    }
                    pic.data = data
                    pic.ext = "jpeg"
                }
            }
            r.release()
            if ok {
                page = r.page
                stats.textPages += 1
                stats.lines += r.lines
                stats.tables += r.tables
                stats.pictures += r.page.pics.count
            }
        }
        stats.pages += 1
        stats.words += words.count
        if let p = page { return p }
        return try picturePage(cg, sizeMode: sizeMode)
    }

    // MARK: cả tài liệu

    /// Nén DEFLATE thô (RFC 1951) cho các phần XML của file .docx; nil -> DocxWriter ghi không nén.
    static func deflate(_ data: Data) -> Data? {
        if data.isEmpty { return nil }
        let cap = data.count + data.count / 8 + 256
        var out = Data(count: cap)
        let n: Int = out.withUnsafeMutableBytes { (dst: UnsafeMutableRawBufferPointer) -> Int in
            data.withUnsafeBytes { (src: UnsafeRawBufferPointer) -> Int in
                guard let d = dst.bindMemory(to: UInt8.self).baseAddress, let s = src.bindMemory(to: UInt8.self).baseAddress else { return 0 }
                return compression_encode_buffer(d, cap, s, data.count, nil, COMPRESSION_ZLIB)
            }
        }
        guard n > 0, n < data.count else { return nil }
        out.count = n
        return out
    }

    // MARK: sửa chính tả

    private static let spellLock = NSLock()
    private static var spellTried = false
    private static var spellCache: VietSpell?

    /// Bộ sửa chính tả chữ nhận dạng (dữ liệu vispell.txt trong gói ứng dụng, ~300 KB), nạp một lần rồi giữ lại; nil nếu thiếu
    /// dữ liệu / đọc lỗi (chữ vào Word đúng như Vision trả về). Gọi trên luồng nền.
    static func speller() -> VietSpell? {
        spellLock.lock()
        defer { spellLock.unlock() }
        if !spellTried {
            spellTried = true
            if let url = Bundle.main.url(forResource: "vispell", withExtension: "txt"), let d = try? Data(contentsOf: url) {
                spellCache = try? VietSpell.parse([UInt8](d))
            }
        }
        return spellCache
    }

    /// Chuyển các trang rồi dựng file DOCX trong bộ nhớ. Gọi trên luồng nền.
    /// progress(index, total): bắt đầu trang thứ index (từ 0); index == total: đang ghi file.
    static func make(job: ImageOps.ExportJob, cancel: CancelFlag? = nil, progress: ((Int, Int) -> Void)? = nil) throws -> (data: Data, stats: Stats) {
        // chữ Vision trả về được sửa chính tả trong DocLayout.analyze (trước khi đo / dàn trang)
        DocLayout.setSpeller(speller())
        var stats = Stats()
        var pages = [WordDoc.Page]()
        let total = job.files.count
        for (i, url) in job.files.enumerated() {
            if cancel?.isCancelled == true { throw Cancelled() }
            progress?(i, total)
            // ảnh trang + mảng điểm ảnh của từng trang được giải phóng ngay sau khi xong trang đó
            let page: WordDoc.Page = try autoreleasepool {
                try convertPage(url, sizeMode: job.pdfSize, stats: &stats, cancel: cancel)
            }
            pages.append(page)
        }
        if cancel?.isCancelled == true { throw Cancelled() }
        progress?(total, total)
        let iso = ISO8601DateFormatter().string(from: Date())
        let data = DocxWriter.write(pages: pages, title: job.title, isoTime: iso, deflate: { WordExport.deflate($0) })
        return (data, stats)
    }

    /// Tạo file .docx tạm để chia sẻ / lưu.
    static func export(job: ImageOps.ExportJob, cancel: CancelFlag? = nil, progress: ((Int, Int) -> Void)? = nil) throws -> (url: URL, stats: Stats) {
        let r = try make(job: job, cancel: cancel, progress: progress)
        let url = ImageOps.shareDir().appendingPathComponent(ImageOps.safeName(job.title) + ".docx")
        try r.data.write(to: url, options: .atomic)
        return (url, r.stats)
    }
}
