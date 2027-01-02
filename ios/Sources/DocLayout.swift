import Foundation

/// Phân tích bố cục một trang quét (ảnh đã nắn phẳng + các từ do bộ nhận dạng chữ trả về) thành mô hình trang cho Word
/// (WordDoc.Page), giữ nguyên bố cục:
///  1. độ sáng chuẩn hoá theo nền giấy -> mặt nạ mực; ảnh phân tích thu nhỏ (cạnh dài ~1000) để dò đường kẻ;
///  2. đường kẻ ngang / dọc dài, mảnh (Flatten.findRules) rồi kiểm lại ở độ phân giải đầy đủ (phủ kín, mảnh, thẳng);
///  3. khử nghiêng toạ độ theo độ dốc đường kẻ / dòng chữ (không lấy mẫu lại ảnh);
///  4. lưới bảng từ đường kẻ (phương pháp "lattice": gộp đường thẳng hàng, nhóm các đường chạm nhau, ô lưới không bị
///     đường kẻ ngăn thì gộp -> ô gộp ngang / dọc, viền từng cạnh);
///  5. từ -> ô bảng hoặc chữ tự do; gom thành dòng; đo đường chân chữ, cỡ chữ (theo bề rộng với số đo Times New Roman,
///     theo chiều cao thân chữ khi dòng ngắn), nét đậm (bề dày nét so với cả trang), màu mực;
///  6. mỗi dòng thành một đoạn đặt đúng chỗ (giãn chữ / giãn dấu cách để từng từ nằm đúng vị trí, tab cho khoảng trống
///     lớn); dòng đứng cạnh bảng hoặc chồng lên dòng khác thành hộp chữ;
///  7. mực còn lại không thuộc chữ đã nhận dạng hay đường kẻ (con dấu, chữ ký, hình, chữ viết tay không đọc được) thành
///     hình cắt từ ảnh trang; đường kẻ rời thành đường vẽ (hoặc gạch chân nếu nằm sát dưới chữ).
///
/// Port 1-1 của core/DocLayout.java (chỉ dùng Foundation; CI đối chiếu từng bit với bản Java): mọi phép tính giữ đúng kiểu
/// (Float = float, Double = double) và đúng thứ tự như bản Java; ép số thực -> số nguyên, Math.min / max / round, sắp xếp
/// ổn định, atan / sin / cos theo quy tắc Java (JavaNum); chuỗi duyệt theo mã Unicode (unicodeScalars) như codePointAt.
/// Điểm ảnh RGBX 8 bit, 4 byte mỗi điểm (R ở byte 0, byte thứ tư bỏ qua), không đệm hàng.
enum DocLayout {
    /// Một từ do bộ nhận dạng chữ trả về: nội dung + khung trên ảnh trang (điểm ảnh, gốc trên-trái).
    final class Word {
        var text: String
        var x0: Float, y0: Float, x1: Float, y1: Float
        /// Chỉ số dòng theo bộ nhận dạng (-1: không biết).
        var line: Int
        /// Độ tin cậy 0..1 do bộ nhận dạng báo (1 nếu không biết); từ dưới minConf bị bỏ (thành hình nếu có mực).
        var conf: Float = 1
        /// Lượt nhận dạng: 0 = cả trang; 1 = nhận dạng lại trên Result.rereadImage() (chỉ còn phần mực chữ chưa đọc được, đã
        /// xoá đường kẻ) — chủ yếu là chữ viết tay trong ô bảng.
        var pass = 0
        /// Phần của một từ đã bị tách tại đường kẻ dọc của bảng (splitAcrossRules): không gọt ký tự đầu / cuối nữa — chữ của từ
        /// gốc đã được xét ở lượt phân tích trước; chữ số viết tay "1" sát đường kẻ ô không phải đường kẻ đọc thành chữ.
        var keepEnds = false

        init(text: String, x0: Float, y0: Float, x1: Float, y1: Float, line: Int = -1) {
            self.text = text
            self.x0 = x0
            self.y0 = y0
            self.x1 = x1
            self.y1 = y1
            self.line = line
        }
    }

    /// Khổ trang Word và cách đặt ảnh trang lên đó (giống PdfWriter): điểm ảnh (x, y) -> (ox + x*scale, oy + y*scale) pt.
    struct Geometry {
        var pageW = 0.0, pageH = 0.0, scale = 0.0, ox = 0.0, oy = 0.0
    }

    static func geometry(_ w: Int, _ h: Int, _ sizeMode: Int) -> Geometry {
        var g = Geometry()
        let iw = Double(max(1, w)), ih = Double(max(1, h))
        if sizeMode == PdfWriter.sizeFit {
            let k = 842.0 / JavaNum.max(iw, ih)
            g.pageW = JavaNum.max(72.0, iw * k)
            g.pageH = JavaNum.max(72.0, ih * k)
        } else {
            let a = sizeMode == PdfWriter.sizeLetter ? 612.0 : 595.276
            let b = sizeMode == PdfWriter.sizeLetter ? 792.0 : 841.89
            if iw > ih {
                g.pageW = b
                g.pageH = a
            } else {
                g.pageW = a
                g.pageH = b
            }
        }
        g.scale = JavaNum.min(g.pageW / iw, g.pageH / ih)
        g.ox = (g.pageW - iw * g.scale) / 2.0
        g.oy = (g.pageH - ih * g.scale) / 2.0
        return g
    }

    // MARK: hằng số

    /// Cạnh dài của ảnh phân tích (dò đường kẻ, hình).
    static let analysisLong = 1000
    /// Ngưỡng mực của đường kẻ trên ảnh phân tích: tối hơn 0,80 nền giấy.
    static let ruleQ = 204
    /// Dung sai lưới theo cỡ chữ (điểm ảnh đầy đủ): gộp vị trí, nối đoạn đứt, coi là chạm nhau.
    static let snapK = 0.40, joinK = 1.0, touchK = 0.65
    /// Một cạnh ô lưới được coi là có kẻ khi đường kẻ phủ >= 72% cạnh.
    static let edgeCover = 0.72
    /// Hộp dòng cao 1,125 cỡ chữ: đường chân chữ ở 80% hộp trong cả Word lẫn LibreOffice (Times New Roman).
    static let lineK = (WordFont.ascent - WordFont.descent) / 0.6
    /// Lề trong tối đa của ô bảng (pt).
    static let maxCellMargin = 5.4
    /// Hạ cỡ chữ của dòng quá sát dòng bên cạnh để bước dòng bằng ít nhất fitPitchK lần cỡ chữ.
    static let fitPitchK = 1.03
    /// Phông gốc rộng hơn Times New Roman: cỡ chữ theo bề rộng / cỡ chữ theo chiều cao lớn hơn mức này.
    static let wideFont = 1.03
    /// Từ in đậm: bề dày nét / cỡ chữ gấp ngần này lần trung vị của trang (từ toàn chữ hoa: nét vốn dày hơn chữ thường).
    static let boldCut = 1.20, boldCutCaps = 1.26
    static let maxPictures = 160
    /// Từ có độ tin cậy thấp hơn mức này coi như không đọc được.
    static let minConf: Float = 0.5
    /// Từ đọc được ở lượt nhận dạng lại (trên ảnh chỉ còn mực chữ chưa đọc được, thường là chữ viết tay): chấp nhận độ tin
    /// cậy thấp hơn — vùng đó chắc chắn có chữ, chữ đọc chưa chắc (sửa được) vẫn hơn ô trống / hình.
    static let minConfCell: Float = 0.3
    /// Số dòng của bộ nhận dạng lớn hơn mức này (dữ liệu hỏng) giữ nguyên, không dời theo lượt (không tràn số).
    static let lineLimit = 1 << 20

    @inline(__always) static func rnd(_ v: Double) -> Int {
        return JavaNum.toLong((v + 0.5).rounded(.down))
    }

    static func r20(_ v: Double) -> Double {
        return Double(rnd(v * 20.0)) / 20.0
    }

    /// Giãn chữ dưới độ phân giải hữu ích của Word coi như 0.
    static func quant(_ v: Double) -> Double {
        let q = r20(v)
        return abs(q) < 0.075 ? 0.0 : q
    }

    @inline(__always) static func clampD(_ v: Double, _ lo: Double, _ hi: Double) -> Double {
        return v < lo ? lo : (v > hi ? hi : v)
    }

    // MARK: cấu trúc làm việc

    /// Từ đang xử lý: khung mực đo trên ảnh + các số đo.
    final class W {
        var text = ""
        var glyphs = 0, idx = 0, line = 0, pass = 0
        /// Từ của bộ nhận dạng sinh ra từ này (splitAcrossRules tách từ đó rồi phân tích lại).
        var src: Word?
        /// Không gọt ký tự đầu / cuối (phần của từ đã tách tại đường kẻ dọc của bảng).
        var keepEnds = false
        var conf: Float = 1
        /// Khung của bộ nhận dạng (ảnh gốc).
        var ox0 = 0.0, oy0 = 0.0, ox1 = 0.0, oy1 = 0.0
        /// Khung mực (toạ độ đã khử nghiêng).
        var x0 = 0.0, y0 = 0.0, x1 = 0.0, y1 = 0.0
        /// Đường chân chữ (đã khử nghiêng); NaN nếu không đo được.
        var base = Double.nan
        /// Cỡ chữ (em, điểm ảnh) đo theo chiều cao thân chữ; 0 nếu không đo được.
        var emH = 0.0
        /// Bề dày nét (điểm ảnh); 0 nếu không đo được.
        var stroke = 0.0
        /// Độ "sắc" của hình chiếu mực theo cột khi để nguyên (sh0) và khi nắn nghiêng 0,14 / 0,27 (chữ nghiêng).
        var sh0 = 0.0, sh1 = 0.0, sh2 = 0.0
        var colored = false, bold = false, italic = false, underline = false, drop = false
        /// Hàng dưới cùng của nét gạch chân tìm thấy khi đo từ (underlineRows); 0: không có.
        var ulBot = 0.0
        /// "Từ" dòng chấm do findLeaders thêm (không đo kiểu chữ: đậm / nghiêng theo chữ bên cạnh).
        var leader = false
        var color = 0
        /// Số điểm mực trong khung mực (không tính đường kẻ); -1: chưa đo.
        var inkN = -1
        var table = -1, cell = -1
        /// Số đo Times New Roman của từ (1/2048 em) theo kiểu đang chọn.
        var adv = 0, lsb = 0, rsb = 0
    }

    /// Đường kẻ (điểm ảnh đầy đủ): ngang thì pos = y, a..b = x.
    final class Seg {
        var h = false
        var pos = 0.0, a = 0.0, b = 0.0, t = 0.0, slope = 0.0
        var drop = false
        var longest = 0.0
        /// Màu mực của nét (tỷ phần đỏ / lục của tâm nét, độ sáng trung bình 0..255); kr < 0: không đo.
        var kr = -1.0, kg = 0.0, kl = 0.0
        /// Chỉ số (1..) của các đường kẻ trên ảnh phân tích tạo nên đoạn này (hKeep / vKeep).
        var ids: [Int]? = nil
        /// Tâm nét lệch nhiều khỏi đường thẳng / đường cong trơn (chữ viết tay vắt qua, cung con dấu...).
        var crooked = false
        /// Khúc nối của một đường kẻ dài (nhận nhờ thẳng hàng với đường đó): không xét như nét chữ.
        var joined = false
    }

    final class TCell {
        var c0 = 0, c1 = 0, r0 = 0, r1 = 0
        var x0 = 0.0, y0 = 0.0, x1 = 0.0, y1 = 0.0
        var bTop = 0.0, bLeft = 0.0, bBottom = 0.0, bRight = 0.0
        var words = [W]()
        var rows = [Row]()
    }

    final class Tbl {
        var xs = [Double](), ys = [Double](), hT = [Double](), vT = [Double]()
        var cols = 0, rows = 0
        var owner = [Int]()
        var cells = [TCell]()
        var extra = [Seg]()
        var x0 = 0.0, y0 = 0.0, x1 = 0.0, y1 = 0.0
    }

    /// Một khúc của dòng chữ (các từ liền nhau, không cách nhau bằng khoảng trống lớn): có kiểu chữ riêng.
    final class Part {
        var ws = [W]()
        var x0 = 0.0, x1 = 0.0
        /// Em theo bề rộng / chiều cao (điểm ảnh), cỡ chữ đã chọn (pt).
        var emW = 0.0, emH = 0.0, size = 0.0
        var glyphs = 0
        var bold = false, italic = false
        /// Mọi từ đều từ lượt nhận dạng lại (chữ viết tay): chữ thường, cỡ không quá cỡ chữ chính của trang.
        var reread = false
        /// Cỡ chữ đã hạ xuống vừa bước dòng (fitPitch): bù bề rộng bằng giãn chữ nhiều hơn mức thường.
        var fit = false
        /// Số ký tự của các từ dùng để đo cỡ chữ (bỏ chữ viết tay cạnh chữ in, dòng chấm cạnh chữ khác: xem sized).
        var sg = 0
        /// Không đo được cỡ chữ (chỉ có dấu gạch / dòng điền): lấy cỡ của khúc bên cạnh hoặc cỡ chính của trang.
        var sizeless = false
        var color = 0
    }

    /// Một dòng chữ (các từ cùng hàng trong một vùng chứa), chia thành các khúc cách nhau bằng tab.
    final class Row {
        var ws = [W]()
        var parts = [Part]()
        var x0 = 0.0, x1 = 0.0, y0 = 0.0, y1 = 0.0
        /// Đường chân chữ (điểm ảnh); cỡ chữ lớn nhất của các khúc (pt); khoảng cách tới dòng gần nhất (pt, 0: không có).
        var base = 0.0, size = 0.0, pitch = 0.0
        var glyphs = 0
    }

    /// Kết quả phân tích một trang; giữ dữ liệu ảnh để cắt hình cho tới khi gọi release().
    final class Result {
        var page = WordDoc.Page()
        /// Góc nghiêng đã khử (radian) và số bảng / dòng tìm được (để kiểm thử).
        var skew = 0.0
        var tables = 0, lines = 0
        fileprivate var px: [UInt8]?
        fileprivate var w = 0, h = 0, tq = 0
        fileprivate var lq: [UInt8]?, cls: [UInt8]?
        fileprivate var bg: Enhancer.Bg?
        fileprivate var words: [W]?
        /// Ảnh phân tích (k điểm ảnh gốc mỗi chiều): cụm mực chữ cần nhận dạng lại, đường kẻ đã nhận (nới 1 điểm).
        fileprivate var k = 1, aw = 0, ah = 0
        fileprivate var reread: [UInt8]?, rule: [UInt8]?
        /// Số cụm mực chữ chưa đọc được (cần nhận dạng lại).
        var rereadN = 0

        /// Ảnh để nhận dạng lại (lượt 2, các từ trả về đặt Word.pass = 1 rồi phân tích lại cùng các từ lượt đầu): nền trắng,
        /// chỉ còn các cụm mực chữ chưa đọc được — đường kẻ đã nhận và nét các từ đã đọc được xoá trắng (chữ viết tay đè lên
        /// đường kẻ ô bảng làm bộ nhận dạng bỏ sót cả dòng), nền chuẩn hoá về trắng. Cùng kích thước ảnh trang (RGBX, byte
        /// thứ tư = 255); nil nếu không có cụm nào.
        func rereadImage() -> [UInt8]? {
            guard let reread = reread, let rule = rule, let px = px, let lq = lq, let cls = cls, let bg = bg, rereadN > 0 else {
                return nil
            }
            let w = self.w, h = self.h, k = self.k, aw = self.aw, ah = self.ah
            var out = [UInt8](repeating: 255, count: w * h * 4)
            var rowR = [Float](repeating: 0, count: w), rowG = [Float](repeating: 0, count: w)
            var rowB = [Float](repeating: 0, count: w)
            var any = false
            out.withUnsafeMutableBufferPointer { o in
                px.withUnsafeBufferPointer { p in
                    for y in 0..<h {
                        let ay = y / k
                        if ay >= ah { break }
                        var rowAny = false
                        var ax = 0
                        while ax < aw && !rowAny {
                            rowAny = reread[ay * aw + ax] != 0
                            ax += 1
                        }
                        if !rowAny { continue }
                        bg.row(y, &rowR, &rowG, &rowB)
                        for x in 0..<w {
                            let ax = x / k
                            if ax >= aw { break }
                            let ai = ay * aw + ax
                            if reread[ai] == 0 || rule[ai] != 0 { continue }
                            let i = (y * w + x) * 4
                            var r = JavaNum.toInt(Float(p[i]) * 255 / JavaNum.max(Float(1), rowR[x]) + 0.5)
                            var g = JavaNum.toInt(Float(p[i + 1]) * 255 / JavaNum.max(Float(1), rowG[x]) + 0.5)
                            var b = JavaNum.toInt(Float(p[i + 2]) * 255 / JavaNum.max(Float(1), rowB[x]) + 0.5)
                            if r > 255 { r = 255 }
                            if g > 255 { g = 255 }
                            if b > 255 { b = 255 }
                            o[i] = UInt8(truncatingIfNeeded: r)
                            o[i + 1] = UInt8(truncatingIfNeeded: g)
                            o[i + 2] = UInt8(truncatingIfNeeded: b)
                            o[i + 3] = 255
                            any = true
                        }
                    }
                }
                if !any { return }
                guard let words = words else { return }
                for wd in words {
                    if wd.drop { continue }
                    let ax0 = max(0, JavaNum.toInt(wd.ox0.rounded(.down)) - 2)
                    let ay0 = max(0, JavaNum.toInt(wd.oy0.rounded(.down)) - 2)
                    let ax1 = min(w, JavaNum.toInt(wd.ox1.rounded(.up)) + 2)
                    let ay1 = min(h, JavaNum.toInt(JavaNum.max(wd.oy1, wd.ulBot).rounded(.up)) + 2)
                    var y = ay0
                    while y < ay1 {
                        var x = ax0
                        while x < ax1 {
                            let i = y * w + x
                            if Int(lq[i]) < 235 && (wd.colored || (cls[i] & 1) == 0) {
                                o[i * 4] = 255
                                o[i * 4 + 1] = 255
                                o[i * 4 + 2] = 255
                                o[i * 4 + 3] = 255
                            }
                            x += 1
                        }
                        y += 1
                    }
                }
            }
            return any ? out : nil
        }

        /// Điểm ảnh RGBX của hình `pic` (kích thước (px1-px0) x (py1-py0), byte thứ tư = 255): cắt từ ảnh trang, chuẩn
        /// hoá nền về trắng, xoá nét chữ đen của các từ đã nhận dạng nằm trong vùng (chữ đó đã thành chữ Word — không
        /// để bóng chữ phía sau). Vùng cắt phải nằm trong ảnh trang (phần ngoài ảnh, nếu có, để trống).
        func picture(_ pic: WordDoc.Pic) -> [UInt8] {
            let x0 = pic.px0, y0 = pic.py0, x1 = pic.px1, y1 = pic.py1
            let pw = max(1, x1 &- x0), ph = max(1, y1 &- y0)
            // vùng cắt vô lý (lớn hơn mọi ảnh trang): bản Java ném lỗi; ở đây trả về một điểm trắng
            if pw > 1 << 20 || ph > 1 << 20 { return [255, 255, 255, 255] }
            guard let px = px, let lq = lq, let cls = cls, let bg = bg else {
                return [UInt8](repeating: 255, count: pw * ph * 4)
            }
            var out = [UInt8](repeating: 0, count: pw * ph * 4)
            let w = self.w, h = self.h
            // phần của vùng cắt nằm trong ảnh
            let cx0 = max(0, x0), cy0 = max(0, y0), cx1 = min(w, x1), cy1 = min(h, y1)
            var rowR = [Float](repeating: 0, count: w), rowG = [Float](repeating: 0, count: w)
            var rowB = [Float](repeating: 0, count: w)
            out.withUnsafeMutableBufferPointer { o in
                px.withUnsafeBufferPointer { p in
                    var y = cy0
                    while y < cy1 {
                        bg.row(y, &rowR, &rowG, &rowB)
                        var x = cx0
                        while x < cx1 {
                            let i = (y * w + x) * 4
                            var r = JavaNum.toInt(Float(p[i]) * 255 / JavaNum.max(Float(1), rowR[x]) + 0.5)
                            var g = JavaNum.toInt(Float(p[i + 1]) * 255 / JavaNum.max(Float(1), rowG[x]) + 0.5)
                            var b = JavaNum.toInt(Float(p[i + 2]) * 255 / JavaNum.max(Float(1), rowB[x]) + 0.5)
                            if r > 255 { r = 255 }
                            if g > 255 { g = 255 }
                            if b > 255 { b = 255 }
                            let k = ((y - y0) * pw + (x - x0)) * 4
                            o[k] = UInt8(truncatingIfNeeded: r)
                            o[k + 1] = UInt8(truncatingIfNeeded: g)
                            o[k + 2] = UInt8(truncatingIfNeeded: b)
                            o[k + 3] = 255
                            x += 1
                        }
                        y += 1
                    }
                }
                guard let words = words else { return }
                lq.withUnsafeBufferPointer { lqP in
                    cls.withUnsafeBufferPointer { clsP in
                        for wd in words {
                            if wd.drop { continue }
                            let ax0 = max(cx0, JavaNum.toInt(wd.ox0.rounded(.down)) - 2)
                            let ay0 = max(cy0, JavaNum.toInt(wd.oy0.rounded(.down)) - 2)
                            let ax1 = min(cx1, JavaNum.toInt(wd.ox1.rounded(.up)) + 2)
                            let ay1 = min(cy1, JavaNum.toInt(JavaNum.max(wd.oy1, wd.ulBot).rounded(.up)) + 2)
                            var y = ay0
                            while y < ay1 {
                                var x = ax0
                                while x < ax1 {
                                    let i = y * w + x
                                    // nét của từ đã thành chữ Word -> trắng: từ mực đen thì chỉ xoá nét đen (giữ mực màu của
                                    // con dấu / chữ ký vắt qua), từ mực màu thì xoá mọi nét trong khung
                                    if Int(lqP[i]) < 235 && (wd.colored || (clsP[i] & 1) == 0) {
                                        let k = ((y - y0) * pw + (x - x0)) * 4
                                        o[k] = 255
                                        o[k + 1] = 255
                                        o[k + 2] = 255
                                        o[k + 3] = 255
                                    }
                                    x += 1
                                }
                                y += 1
                            }
                        }
                    }
                }
            }
            return out
        }

        func release() {
            px = nil
            lq = nil
            cls = nil
            bg = nil
            words = nil
            reread = nil
            rule = nil
        }
    }

    /// Trang chỉ gồm ảnh trang (khi không nhận dạng được chữ / phân tích lỗi): một hình phủ kín vùng ảnh.
    static func picturePage(_ w: Int, _ h: Int, _ sizeMode: Int) -> WordDoc.Page {
        let g = geometry(w, h, sizeMode)
        let page = WordDoc.Page()
        page.width = g.pageW
        page.height = g.pageH
        let p = WordDoc.Pic()
        p.x = g.ox
        p.y = g.oy
        p.w = Double(w) * g.scale
        p.h = Double(h) * g.scale
        p.px0 = 0
        p.py0 = 0
        p.px1 = w
        p.py1 = h
        page.pics.append(p)
        return page
    }

    // MARK: phân tích

    /// Các mảng của Scan dưới dạng con trỏ, dùng trong các vòng lặp theo điểm ảnh (chỉ hợp lệ bên trong Scan.withInk).
    struct Ink {
        let px: UnsafeBufferPointer<UInt8>
        let lq: UnsafeBufferPointer<UInt8>, cls: UnsafeBufferPointer<UInt8>
        let hId: UnsafeBufferPointer<Int>, vId: UnsafeBufferPointer<Int>
        let hKeep: UnsafeBufferPointer<Bool>, vKeep: UnsafeBufferPointer<Bool>
        let w: Int, tq: Int, k: Int, aw: Int, ah: Int

        @inline(__always) func ink(_ x: Int, _ y: Int) -> Bool {
            return Int(lq[y * w + x]) < tq
        }

        /// Mực của chữ tại (x, y): không tính đường kẻ đã nhận; noColor: không tính mực màu (nét bút / con dấu vắt qua chữ đen).
        @inline(__always) func textInk(_ x: Int, _ y: Int, _ noColor: Bool) -> Bool {
            let i = y * w + x
            if Int(lq[i]) >= tq { return false }
            if noColor && (cls[i] & 1) != 0 { return false }
            return !onRule(x, y)
        }

        /// Mực để đo KHUNG của từ: như textInk, thêm lõi mực màu nhạt (chữ in đỏ / viết bút xanh nét mảnh, ảnh nhỏ bị mờ:
        /// chân chữ "1", nét chéo "7" nhạt hơn ngưỡng mực nhưng vẫn rõ màu) khi không loại mực màu.
        @inline(__always) func boxInk(_ x: Int, _ y: Int, _ noColor: Bool) -> Bool {
            if textInk(x, y, noColor) { return true }
            if noColor { return false }
            let i = y * w + x
            return (cls[i] & 1) != 0 && !onRule(x, y)
        }

        /// Điểm (x, y) thuộc một đường kẻ đã nhận (theo ảnh phân tích).
        @inline(__always) func onRule(_ x: Int, _ y: Int) -> Bool {
            let ax = x / k, ay = y / k
            if ax >= aw || ay >= ah { return false }
            let i = ay * aw + ax
            let a = hId[i], b = vId[i]
            return (a > 0 && hKeep[a]) || (b > 0 && vKeep[b])
        }
    }

    /// Trạng thái dùng chung trong một lần phân tích.
    final class Scan {
        var px = [UInt8]()
        var w = 0, h = 0, tq = 0
        var lq = [UInt8](), cls = [UInt8]()
        /// Ảnh phân tích: k điểm ảnh gốc mỗi chiều cho một điểm; amin = độ sáng nhỏ nhất của khối.
        var k = 1, aw = 0, ah = 0
        var amin = [UInt8]()
        /// Chỉ số (1..) đường kẻ ngang / dọc đã nhận tại từng điểm ảnh phân tích (0: không).
        var hId = [Int](), vId = [Int]()
        var hKeep = [Bool](), vKeep = [Bool]()
        /// Cỡ chữ điển hình (điểm ảnh đầy đủ).
        var hc = 0.0
        /// Khử nghiêng: quay quanh tâm trang góc -skew.
        var cs = 1.0, sn = 0.0, cx = 0.0, cy = 0.0

        func rx(_ x: Double, _ y: Double) -> Double {
            return cx + (x - cx) * cs + (y - cy) * sn
        }

        func ry(_ x: Double, _ y: Double) -> Double {
            return cy - (x - cx) * sn + (y - cy) * cs
        }

        func withInk<R>(_ body: (Ink) -> R) -> R {
            return px.withUnsafeBufferPointer { pxP in
                lq.withUnsafeBufferPointer { lqP in
                    cls.withUnsafeBufferPointer { clsP in
                        hId.withUnsafeBufferPointer { hP in
                            vId.withUnsafeBufferPointer { vP in
                                hKeep.withUnsafeBufferPointer { hkP in
                                    vKeep.withUnsafeBufferPointer { vkP in
                                        body(Ink(px: pxP, lq: lqP, cls: clsP, hId: hP, vId: vP, hKeep: hkP, vKeep: vkP,
                                                 w: w, tq: tq, k: k, aw: aw, ah: ah))
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // MARK: sửa chính tả

    private static let spellerLock = NSLock()
    private static var spellerValue: VietSpell?

    /// Đặt bộ sửa chính tả áp cho chữ của bộ nhận dạng ở các lần phân tích sau (nil: không sửa).
    static func setSpeller(_ s: VietSpell?) {
        spellerLock.lock()
        spellerValue = s
        spellerLock.unlock()
    }

    static func getSpeller() -> VietSpell? {
        spellerLock.lock()
        defer { spellerLock.unlock() }
        return spellerValue
    }

    /// Float.compare của Java: -0.0 < 0.0, NaN lớn hơn mọi số và bằng NaN.
    static func floatCompare(_ a: Float, _ b: Float) -> Int {
        if a < b { return -1 }
        if a > b { return 1 }
        let x = a.isNaN ? Int32(0x7fc00000) : Int32(bitPattern: a.bitPattern)
        let y = b.isNaN ? Int32(0x7fc00000) : Int32(bitPattern: b.bitPattern)
        return x == y ? 0 : (x < y ? -1 : 1)
    }

    /// Sửa chính tả chữ của các từ: gom theo dòng của bộ nhận dạng (cùng lượt, cùng số dòng; không biết dòng thì mỗi từ một
    /// dòng), mỗi dòng theo thứ tự trái sang phải; trả về danh sách mới cùng thứ tự, từ được sửa thay bằng bản sao.
    static func spell(_ sp: VietSpell, _ words: [Word]) -> [Word] {
        var groups = [[Int]]()
        var byLine = [Int: Int]()
        for i in 0..<words.count {
            let o = words[i]
            let g: Int
            if o.line >= 0 && o.line < lineLimit {
                let key = (o.pass << 32) | o.line
                if let old = byLine[key] {
                    g = old
                } else {
                    g = groups.count
                    byLine[key] = g
                    groups.append([])
                }
            } else {
                g = groups.count
                groups.append([])
            }
            groups[g].append(i)
        }
        var lines = [[String]]()
        var idx = [[Int]]()
        for gi in groups {
            // thứ tự trái sang phải; bằng nhau giữ thứ tự của bộ nhận dạng
            var order = Array(0..<gi.count)
            order.sort { a, b in
                let wa = words[gi[a]], wb = words[gi[b]]
                let c = floatCompare(JavaNum.min(wa.x0, wa.x1), JavaNum.min(wb.x0, wb.x1))
                return c != 0 ? c < 0 : a < b
            }
            idx.append(order.map { gi[$0] })
            lines.append(order.map { words[gi[$0]].text })
        }
        let fixed = sp.correctLines(lines)
        var out = words
        for g in 0..<lines.count {
            for k in 0..<lines[g].count {
                let t = fixed[g][k]
                if t.unicodeScalars.elementsEqual(lines[g][k].unicodeScalars) { continue }
                let o = words[idx[g][k]]
                let c = Word(text: t, x0: o.x0, y0: o.y0, x1: o.x1, y1: o.y1, line: o.line)
                c.conf = o.conf
                c.pass = o.pass
                c.keepEnds = o.keepEnds
                out[idx[g][k]] = c
            }
        }
        return out
    }

    /// Phân tích trang. px: ảnh trang RGBX w x h (ảnh kết quả đã nắn phẳng / lọc), 4 byte mỗi điểm, không đệm hàng;
    /// words: các từ đã nhận dạng; sizeMode: khổ giấy (PdfWriter.size*). Không dừng chương trình do dữ liệu xấu: tệ
    /// nhất trả về trang chỉ có ảnh.
    /// Có bộ sửa chính tả (setSpeller) thì chữ của các từ được sửa MỘT lần ở lượt đầu (depth 0), trước mọi bước đo / dàn
    /// trang: từ được sửa là bản sao, các đối tượng Word của người gọi giữ nguyên.
    /// depth 1: lượt phân tích lại sau khi đã tách các từ vắt qua đường kẻ dọc của bảng (không tách thêm, không sửa lại).
    static func analyze(_ px: [UInt8], _ w: Int, _ h: Int, _ words: [Word], _ sizeMode: Int, _ depth: Int = 0) -> Result {
        var words = words
        if depth == 0, let sp = getSpeller() { words = spell(sp, words) }
        let res = Result()
        let g = geometry(w, h, sizeMode)
        res.page.width = g.pageW
        res.page.height = g.pageH
        if w < 32 || h < 32 || w > px.count / 4 / h { return res }
        let s = Scan()
        s.px = px
        s.w = w
        s.h = h
        s.cx = Double(w) / 2.0
        s.cy = Double(h) / 2.0
        let n = w * h
        var lq = [UInt8](repeating: 0, count: n)
        var cls = [UInt8](repeating: 0, count: n)
        let bg: Enhancer.Bg = px.withUnsafeBufferPointer { buf -> Enhancer.Bg in
            // các hàm dưới đây chỉ đọc điểm ảnh
            let p = UnsafeMutablePointer<UInt8>(mutating: buf.baseAddress!)
            let b = Enhancer.backgroundFine(p, w, h, w * 4, nil)
            Flatten.normalize(p, w, h, w * 4, b, &lq, &cls)
            return b
        }
        let mode = Flatten.inkMode(lq, w, h)
        s.tq = Flatten.seedQ
        if mode >= 0 { s.tq = max(Flatten.seedQ, min(Flatten.seedMaxQ, mode + Flatten.seedOffsetQ)) }
        let inkLevel = mode >= 0 ? mode : 60
        s.lq = lq
        s.cls = cls
        res.px = px
        res.w = w
        res.h = h
        res.tq = s.tq
        res.lq = lq
        res.cls = cls
        res.bg = bg

        // ---- các từ: bỏ từ rỗng / khung hỏng
        var ws = [W]()
        // số dòng của bộ nhận dạng chỉ có nghĩa trong MỘT lượt (lượt nhận dạng lại đếm dòng lại từ 1): dời số dòng của lượt 2
        // ra sau mọi dòng của lượt đầu, không thì estimateSkew gộp dòng chữ viết tay với dòng chữ in cùng số (khớp đường
        // thẳng qua hai dòng cách xa nhau -> trang nghiêng không được khử nghiêng)
        var lineBase = 0
        for o in words where o.pass == 0 && o.line >= lineBase && o.line < lineLimit { lineBase = o.line + 1 }
        var idx = 0
        for o in words {
            let t = JavaNum.trim(o.text)
            if t.unicodeScalars.isEmpty { continue }
            let x0 = Double(JavaNum.min(o.x0, o.x1)), x1 = Double(JavaNum.max(o.x0, o.x1))
            let y0 = Double(JavaNum.min(o.y0, o.y1)), y1 = Double(JavaNum.max(o.y0, o.y1))
            if !(x1 - x0 >= 1.0) || !(y1 - y0 >= 2.0) { continue }
            if x1 <= 0 || y1 <= 0 || x0 >= Double(w) || y0 >= Double(h) { continue }
            if o.conf < (o.pass > 0 ? minConfCell : minConf) { continue }
            let wd = W()
            wd.text = t
            wd.glyphs = max(1, WordFont.glyphCount(t))
            wd.ox0 = JavaNum.max(0.0, x0)
            wd.oy0 = JavaNum.max(0.0, y0)
            wd.ox1 = JavaNum.min(Double(w), x1)
            wd.oy1 = JavaNum.min(Double(h), y1)
            wd.line = o.pass > 0 && o.line >= 0 && o.line < lineLimit ? o.line + lineBase : o.line
            wd.conf = o.conf
            wd.pass = o.pass
            wd.src = o
            wd.keepEnds = o.keepEnds
            wd.idx = idx
            idx += 1
            ws.append(wd)
        }
        dedupeWords(&ws)
        res.words = ws
        if ws.isEmpty {
            // không nhận dạng được chữ nào: giữ nguyên trang dưới dạng một hình
            let pp = picturePage(w, h, sizeMode)
            res.page.pics.append(contentsOf: pp.pics)
            return res
        }

        // ---- ảnh phân tích + đường kẻ
        var segs = findSegs(s, ws, inkLevel)

        // ---- đo từng từ trên ảnh gốc
        s.withInk { v in
            for wd in ws { measureWord(s, v, wd, inkLevel) }
        }
        dropRuleJunk(s, ws, &segs, inkLevel)
        findLeaders(s, &ws, inkLevel)
        // (Java: res.words là cùng một danh sách với ws — mảng Swift là giá trị nên gán lại sau khi thêm dòng chấm)
        res.words = ws

        // ---- khử nghiêng
        let skew = estimateSkew(s, ws, segs)
        res.skew = skew
        s.cs = JavaNum.cos(skew)
        s.sn = JavaNum.sin(skew)
        for sg in segs { deskewSeg(s, sg) }
        for wd in ws { deskewWord(s, wd) }

        // ---- bảng
        var loose = [Seg]()
        var tables = detectTables(s, segs, &loose)
        // từ vắt qua đường kẻ dọc giữa hai ô (chữ viết tay hai cột liền nhau đọc thành một từ): tách rồi phân tích lại
        if depth == 0 && !tables.isEmpty, let split = splitAcrossRules(s, ws, tables, words) {
            return analyze(px, w, h, split, sizeMode, 1)
        }
        // từ -> ô bảng
        for wd in ws {
            if wd.drop { continue }
            let mx = (wd.x0 + wd.x1) / 2.0, my = (wd.y0 + wd.y1) / 2.0
            var ti = 0
            while ti < tables.count && wd.table < 0 {
                let t = tables[ti]
                let ci = cellOfPoint(t, mx, my)
                if ci >= 0 {
                    wd.table = ti
                    wd.cell = ci
                    t.cells[ci].words.append(wd)
                }
                ti += 1
            }
        }
        // từ của lượt nhận dạng lại có khung mực cao quá 2,6 lần cỡ chữ của trang: bộ nhận dạng đọc bừa một nét lớn (chữ ký,
        // nét gạch) -> bỏ
        let emPage = typicalEm(ws)
        for wd in ws {
            if wd.drop || wd.pass == 0 { continue }
            if emPage > 0 && wd.y1 - wd.y0 > 2.6 * emPage { wd.drop = true }
            if wd.drop && wd.table >= 0 {
                let c = tables[wd.table].cells[wd.cell]
                if let at = c.words.firstIndex(where: { $0 === wd }) { c.words.remove(at: at) }
                wd.table = -1
                wd.cell = -1
            }
        }
        // khung không có chữ (quanh một hình...) là hình vẽ, không phải bảng
        var ti = tables.count - 1
        while ti >= 0 {
            let t = tables[ti]
            if t.cells.count != 1 || !t.cells[0].words.isEmpty {
                ti -= 1
                continue
            }
            let c = t.cells[0]
            if c.bTop > 0 { loose.append(seg(true, c.y0, c.x0, c.x1, c.bTop)) }
            if c.bBottom > 0 { loose.append(seg(true, c.y1, c.x0, c.x1, c.bBottom)) }
            if c.bLeft > 0 { loose.append(seg(false, c.x0, c.y0, c.y1, c.bLeft)) }
            if c.bRight > 0 { loose.append(seg(false, c.x1, c.y0, c.y1, c.bRight)) }
            tables.remove(at: ti)
            for wd in ws where wd.table > ti { wd.table -= 1 }
            ti -= 1
        }
        for t in tables { loose.append(contentsOf: t.extra) }
        res.tables = tables.count

        // ---- dòng chữ
        var free = [W]()
        for wd in ws where !wd.drop && wd.table < 0 { free.append(wd) }
        let freeRows = chainRows(free, tables)
        var allRows = freeRows
        for t in tables {
            for c in t.cells {
                c.rows.append(contentsOf: chainRows(c.words, nil))
                allRows.append(contentsOf: c.rows)
            }
        }
        res.lines = allRows.count
        styleRows(allRows, g)
        fitPitch(freeRows, tables, allRows, g)
        loose = applyUnderlines(s, freeRows, loose, g)

        // ---- dựng trang
        let page = res.page
        var tableBlocks = [WordDoc.Block]()
        for t in tables { tableBlocks.append(tableBlock(t, g)) }
        layoutFree(page, freeRows, tableBlocks, g)
        for sg in loose {
            if sg.drop { continue }
            let len = sg.b - sg.a
            if len < (sg.h ? 3.0 : 4.0) * s.hc { continue }
            let r = WordDoc.Rule()
            r.horiz = sg.h
            r.pos = (sg.h ? g.oy : g.ox) + sg.pos * g.scale
            r.a = (sg.h ? g.ox : g.oy) + sg.a * g.scale
            r.b = (sg.h ? g.ox : g.oy) + sg.b * g.scale
            r.t = JavaNum.max(0.25, sg.t * g.scale)
            page.rules.append(r)
        }
        if s.aw >= 16 && s.ah >= 16 {
            // đường kẻ đã nhận (nới 1 điểm ảnh phân tích): xoá khỏi ảnh nhận dạng lại
            let aw = s.aw, ah = s.ah
            var rm = [UInt8](repeating: 0, count: aw * ah)
            for y in 0..<ah {
                for x in 0..<aw {
                    let i = y * aw + x, a = s.hId[i], b = s.vId[i]
                    if !((a > 0 && s.hKeep[a]) || (b > 0 && s.vKeep[b])) { continue }
                    for yy in max(0, y - 1)...min(ah - 1, y + 1) {
                        for xx in max(0, x - 1)...min(aw - 1, x + 1) { rm[yy * aw + xx] = 1 }
                    }
                }
            }
            res.k = s.k
            res.aw = aw
            res.ah = ah
            res.rule = rm
        }
        findPictures(s, ws, tables, page, g, res)
        return res
    }

    /// Dọn các khung từ chồng nhau do bộ nhận dạng trả về: hai khung gần trùng nhau (IoU >= 0,5) là một từ bị trả hai lần
    /// -> giữ từ tin cậy hơn; một khung quá rộng trùm lên khung của từ bên cạnh thì cắt bớt về phía mà nội dung của nó
    /// (theo bề rộng tự nhiên) không với tới; chồng nhau thật sự thì giữ từ tin cậy hơn.
    static func dedupeWords(_ ws: inout [W]) {
        let n = ws.count
        if n > 6000 { return }
        var dead = [Bool](repeating: false, count: n)
        for i in 0..<n {
            var j = i + 1
            while j < n && !dead[i] {
                defer { j += 1 }
                if dead[j] { continue }
                let a = ws[i], b = ws[j]
                let ox = JavaNum.min(a.ox1, b.ox1) - JavaNum.max(a.ox0, b.ox0)
                if ox <= 0 { continue }
                let oy = JavaNum.min(a.oy1, b.oy1) - JavaNum.max(a.oy0, b.oy0)
                let ha = a.oy1 - a.oy0, hb = b.oy1 - b.oy0
                if oy < 0.5 * JavaNum.min(ha, hb) { continue }
                let wa = a.ox1 - a.ox0, wb = b.ox1 - b.ox0
                let inter = ox * oy, uni = wa * ha + wb * hb - inter
                let aBetter = a.conf > b.conf || (a.conf == b.conf && a.glyphs >= b.glyphs)
                if inter >= 0.5 * uni {
                    if aBetter {
                        dead[j] = true
                    } else {
                        dead[i] = true
                    }
                    continue
                }
                if ox < 0.5 * JavaNum.min(wa, wb) { continue }
                // khung rộng hơn (big) trùm lên khung kia (small)
                let big = wa >= wb ? a : b, small = wa >= wb ? b : a
                let em = (big.oy1 - big.oy0) / 0.95
                let nat = Double(advUnits(big.text, WordFont.regular)) / WordFont.upm * em
                let sc = (small.ox0 + small.ox1) / 2.0
                if sc > big.ox0 + 0.9 * nat && small.ox0 - 1.0 > big.ox0 + 2.0 {
                    big.ox1 = JavaNum.min(big.ox1, small.ox0 - 1.0)
                } else if sc < big.ox1 - 0.9 * nat && small.ox1 + 1.0 < big.ox1 - 2.0 {
                    big.ox0 = JavaNum.max(big.ox0, small.ox1 + 1.0)
                } else if aBetter {
                    dead[j] = true
                } else {
                    dead[i] = true
                }
            }
        }
        var kept = [W]()
        kept.reserveCapacity(n)
        for i in 0..<n where !dead[i] { kept.append(ws[i]) }
        ws = kept
    }

    static func seg(_ h: Bool, _ pos: Double, _ a: Double, _ b: Double, _ t: Double) -> Seg {
        let sg = Seg()
        sg.h = h
        sg.pos = pos
        sg.a = a
        sg.b = b
        sg.t = t
        sg.longest = b - a
        return sg
    }

    /// WordFont.advanceUnits với kết quả quay vòng 32 bit như int của Java (chuỗi dài bất thường).
    @inline(__always) static func advUnits(_ t: String, _ style: Int) -> Int {
        return JavaNum.wrap32(WordFont.advanceUnits(t, style))
    }

    // MARK: đường kẻ

    /// Ảnh phân tích, cỡ chữ, đường kẻ ngang / dọc đã kiểm ở độ phân giải đầy đủ (toạ độ ảnh gốc).
    static func findSegs(_ s: Scan, _ ws: [W], _ inkLevel: Int) -> [Seg] {
        let w = s.w, h = s.h
        let L = max(w, h)
        let k = max(1, JavaNum.round(Float(L) / Float(analysisLong)))
        let aw = w / k, ah = h / k
        s.k = k
        s.aw = aw
        s.ah = ah
        let nA = aw * ah
        var amin = [UInt8](repeating: 0, count: nA), strict = [UInt8](repeating: 0, count: nA)
        var rule = [UInt8](repeating: 0, count: nA)
        let tq = s.tq
        s.lq.withUnsafeBufferPointer { lq in
            for y in 0..<ah {
                for x in 0..<aw {
                    var mn = 255
                    for dy in 0..<k {
                        let o = (y * k + dy) * w + x * k
                        for dx in 0..<k {
                            let q = Int(lq[o + dx])
                            if q < mn { mn = q }
                        }
                    }
                    amin[y * aw + x] = UInt8(truncatingIfNeeded: mn)
                    if mn < tq { strict[y * aw + x] = 1 }
                    if mn < ruleQ { rule[y * aw + x] = 1 }
                }
            }
        }
        s.amin = amin
        var hId = [Int](repeating: 0, count: nA), vId = [Int](repeating: 0, count: nA)
        var out = [Seg]()
        if aw < 16 || ah < 16 {
            s.hId = hId
            s.vId = vId
            s.hKeep = [false]
            s.vKeep = [false]
            s.hc = wordHeight(ws, 12.0)
            return out
        }
        var lab = [Int](repeating: 0, count: nA), queue = [Int](repeating: 0, count: nA)
        var wOut: Float = 0
        let hcA = Flatten.textHeight(strict, aw, ah, &lab, &queue, &wOut)
        // cỡ chữ: theo thành phần liên thông; trang quá ít chữ thì theo khung của bộ nhận dạng
        let hc: Double = hcA > 0 ? Double(hcA * Float(k)) : wordHeight(ws, 12.0 * Double(k))
        s.hc = JavaNum.max(4.0, hc)
        let hcU = Float(s.hc / Double(k))
        let tmax = max(2, JavaNum.round(hcU * 0.35))
        var th = [UInt8](repeating: 0, count: nA), tv = [UInt8](repeating: 0, count: nA)
        do {
            var hrn = [Int](repeating: 0, count: nA), vrn = [Int](repeating: 0, count: nA)
            Flatten.runLengths(rule, aw, ah, &hrn, &vrn)
            for i in 0..<nA {
                if rule[i] == 0 { continue }
                if vrn[i] <= tmax || hrn[i] >= 3 * tmax { th[i] = 1 }
                if hrn[i] <= tmax || vrn[i] >= 3 * tmax { tv[i] = 1 }
            }
        }
        let hs = Flatten.Rules(), vs = Flatten.Rules()
        Flatten.findRules(th, amin, aw, ah, true, max(6, JavaNum.round(2.5 * hcU)), tmax, &lab, &queue, &hId, hs)
        Flatten.findRules(tv, amin, aw, ah, false, max(6, JavaNum.round(2.0 * hcU)), tmax, &lab, &queue, &vId, vs)
        s.hId = hId
        s.vId = vId
        s.hKeep = [Bool](repeating: false, count: hs.n + 1)
        s.vKeep = [Bool](repeating: false, count: vs.n + 1)
        let maxThick = (tmax + 2) * k
        var crooked = [Seg]()
        for r in 0..<hs.n {
            if let sg = refine(s, hs, r, true, maxThick, inkLevel) {
                sg.ids = [r + 1]
                if sg.crooked {
                    crooked.append(sg)
                } else {
                    s.hKeep[r + 1] = true
                    out.append(sg)
                }
            }
        }
        for r in 0..<vs.n {
            if let sg = refine(s, vs, r, false, maxThick, inkLevel) {
                sg.ids = [r + 1]
                if sg.crooked {
                    crooked.append(sg)
                } else {
                    s.vKeep[r + 1] = true
                    out.append(sg)
                }
            }
        }
        // khúc đường kẻ bị chữ viết tay vắt qua nhiều chỗ (tâm nét lệch theo nét chữ) hoặc bị gãy ở nếp gấp: nhận khi gần
        // thẳng hàng (trong dung sai lưới) với một đường kẻ dài đã nhận và nối tiếp nó (cùng một đường kẻ của bảng)
        let nStraight = out.count
        for c in crooked {
            let mid = (c.a + c.b) / 2.0
            for i in 0..<nStraight {
                let l = out[i]
                if l.h != c.h || l.b - l.a < 8.0 * s.hc { continue }
                let gap = JavaNum.max(l.a - c.b, c.a - l.b)
                if gap > 6.0 * s.hc || abs(posAt(l, mid) - c.pos) > snapK * s.hc { continue }
                c.crooked = false
                c.joined = true
                c.slope = l.slope
                if c.h {
                    s.hKeep[c.ids![0]] = true
                } else {
                    s.vKeep[c.ids![0]] = true
                }
                out.append(c)
                break
            }
        }
        // vệt tối sát mép ảnh (mép giấy / bóng mép máy quét) không phải đường kẻ
        let edge = 0.012 * Double(L)
        out.removeAll { sg in
            let lim = Double(sg.h ? h : w)
            return sg.pos < edge || sg.pos > lim - edge
        }
        dropStrokes(s, &out)
        return out
    }

    /// Đoạn dọc sg nối hai đường kẻ ngang dài (khác đường skip mà nó vắt qua): đầu trên chạm một đường, đầu dưới chạm một
    /// đường khác (dung sai tol) — đường kẻ dọc của bảng, không phải nét chữ viết tay vắt qua đường kẻ.
    static func bridges(_ longs: [Seg], _ skip: Seg, _ sg: Seg, _ tol: Double) -> Bool {
        var top = false, bottom = false
        for l in longs {
            if l === skip || !l.h || sg.pos < l.a - tol || sg.pos > l.b + tol { continue }
            let y = posAt(l, sg.pos)
            if abs(y - sg.a) <= tol { top = true }
            if abs(y - sg.b) <= tol { bottom = true }
        }
        return top && bottom
    }

    /// Nét chữ viết tay / chữ số thẳng và mảnh (nét sổ của "l", "H", "1", nét gạch "—") trông như một đoạn kẻ ngắn. Đoạn ngắn
    /// (< 4 cỡ chữ) là nét chữ chứ không phải đường kẻ khi: màu mực khác hẳn mọi đường kẻ dài (>= 8 cỡ chữ) ở gần nó (bảng
    /// in đỏ, chữ viết bút xanh / đen; không có đường dài nào gần thì so với mọi đường dài của trang), hoặc (đoạn dọc) vắt
    /// ngang qua một đường kẻ ngang dài (đường kẻ thật dừng ở chỗ giao). Bỏ đoạn đó và trả mực của nó về cho chữ (không còn
    /// tính là đường kẻ khi đo chữ, cắt hình, nhận dạng lại).
    static func dropStrokes(_ s: Scan, _ segs: inout [Seg]) {
        let hc = s.hc
        var longs = [Seg]()
        for sg in segs where sg.b - sg.a >= 8.0 * hc && sg.kr >= 0 { longs.append(sg) }
        if longs.isEmpty { return }
        var near = [Seg]()
        var i = segs.count - 1
        while i >= 0 {
            let sg = segs[i]
            if sg.b - sg.a >= 4.0 * hc || sg.joined {
                i -= 1
                continue
            }
            var stroke = false
            if sg.kr >= 0 {
                // các đường dài cách đoạn này không quá 3 cỡ chữ (khung ô bảng quanh nó)
                let mx = sg.h ? (sg.a + sg.b) / 2.0 : sg.pos, my = sg.h ? sg.pos : (sg.a + sg.b) / 2.0
                near.removeAll()
                for l in longs {
                    let along = l.h ? mx : my, across = l.h ? my : mx
                    let d = JavaNum.max(JavaNum.max(l.a - along, along - l.b), abs(across - posAt(l, along)))
                    if d <= 3.0 * hc { near.append(l) }
                }
                if near.isEmpty { near.append(contentsOf: longs) }
                stroke = true
                for l in near where abs(l.kr - sg.kr) + abs(l.kg - sg.kg) <= 0.12 {
                    stroke = false
                    break
                }
            }
            if !stroke && !sg.h {
                for l in longs {
                    if !l.h || sg.pos < l.a + hc || sg.pos > l.b - hc { continue }
                    let y = posAt(l, sg.pos), over = JavaNum.max(2.0, 0.25 * hc) + l.t
                    // đường dọc của bảng thấp (2 hàng cao < 2 cỡ chữ) cũng vắt qua đường ngang giữa nhưng hai đầu nằm đúng
                    // trên hai đường kẻ ngang dài khác (đỉnh / đáy bảng): vẫn là đường kẻ
                    if sg.a < y - over && sg.b > y + over && !bridges(longs, l, sg, touchK * hc) {
                        stroke = true
                        break
                    }
                }
            }
            if stroke {
                if let ids = sg.ids {
                    for id in ids {
                        if sg.h {
                            s.hKeep[id] = false
                        } else {
                            s.vKeep[id] = false
                        }
                    }
                }
                segs.remove(at: i)
            }
            i -= 1
        }
    }

    /// Chiều cao điển hình của khung từ (trung vị) * 0,6; def nếu không có từ.
    static func wordHeight(_ ws: [W], _ def: Double) -> Double {
        let n = ws.count
        if n == 0 { return def }
        var hs = [Double](repeating: 0, count: n)
        for i in 0..<n { hs[i] = ws[i].oy1 - ws[i].oy0 }
        JavaNum.sort(&hs)
        return JavaNum.max(4.0, hs[n / 2] * 0.6)
    }

    /// Kiểm một đường kẻ của ảnh phân tích ở độ phân giải đầy đủ: dọc theo đường, tại mỗi vị trí tìm nét mực mảnh cắt
    /// ngang qua tâm dự đoán. Đường kẻ thật phủ kín gần hết chiều dài bằng nét mảnh (chỗ giao với đường vuông góc là nét
    /// dày — vẫn tính là phủ); chuỗi chân chữ dính nhau thì đứt quãng. Trả về nil nếu không đạt.
    static func refine(_ s: Scan, _ rs: Flatten.Rules, _ r: Int, _ horiz: Bool, _ maxThick: Int, _ inkLevel: Int) -> Seg? {
        let k = s.k, w = s.w, h = s.h
        let a0 = rs.a0[r], a1 = rs.a1[r]
        let cen = rs.cen[r]
        let cov = rs.cov[r]
        let len = a1 - a0 + 1
        let pStart = a0 * k, pEnd = min(horiz ? w : h, (a1 + 1) * k)
        let lim = horiz ? h : w
        let total = pEnd - pStart
        if total < 4 { return nil }
        var centers = [Double](repeating: 0, count: total)
        var at = [Double](repeating: 0, count: total)
        var thicks = [Double](repeating: 0, count: total)
        let denom = JavaNum.max(40.0, 255.0 - Double(inkLevel))
        var thin = 0, thick = 0, first = -1, last = -1
        var lastCov = -1
        var sumR = 0, sumG = 0, sumB = 0
        let px = s.px
        s.lq.withUnsafeBufferPointer { lq in
            for p in pStart..<pEnd {
                let i = min(len - 1, p / k - a0)
                // chỗ đường kẻ đứt trên ảnh phân tích: lấy tâm của vị trí có mực gần nhất phía trước
                if cov[i] > 0 { lastCov = i }
                let ci = lastCov >= 0 ? lastCov : i
                if cov[ci] == 0 { continue }
                let c = JavaNum.toInt((cen[ci] + 0.5) * Float(k))
                let lo = max(0, c - k - 1), hi = min(lim - 1, c + k + 1)
                var best = 256, bq = -1
                var q = lo
                while q <= hi {
                    let v = Int(lq[horiz ? q * w + p : p * w + q])
                    if v < best {
                        best = v
                        bq = q
                    }
                    q += 1
                }
                if best >= ruleQ { continue }
                var q0 = bq, q1 = bq
                while q0 > 0 && q1 - q0 <= maxThick && Int(lq[horiz ? (q0 - 1) * w + p : p * w + q0 - 1]) < ruleQ { q0 -= 1 }
                while q1 < lim - 1 && q1 - q0 <= maxThick && Int(lq[horiz ? (q1 + 1) * w + p : p * w + q1 + 1]) < ruleQ { q1 += 1 }
                if first < 0 { first = p }
                last = p
                if q1 - q0 + 1 > maxThick {
                    thick += 1
                } else {
                    centers[thin] = Double(q0 + q1 + 1) / 2.0
                    at[thin] = Double(p)
                    // độ dày dưới điểm ảnh: tổng độ tối cắt ngang nét (kể cả hai mép nhoè) chia cho độ tối của mực đặc
                    var sum = 0
                    q = max(0, q0 - 1)
                    let qe = min(lim - 1, q1 + 1)
                    while q <= qe {
                        sum += 255 - Int(lq[horiz ? q * w + p : p * w + q])
                        q += 1
                    }
                    thicks[thin] = Double(sum) / denom
                    // màu mực tại điểm tối nhất của nét
                    let ci4 = (horiz ? bq * w + p : p * w + bq) * 4
                    sumR += Int(px[ci4])
                    sumG += Int(px[ci4 + 1])
                    sumB += Int(px[ci4 + 2])
                    thin += 1
                }
            }
        }
        if first < 0 { return nil }
        let span = last - first + 1
        if (thin + thick) * 100 < span * 80 || thin * 100 < span * 45 || thin < 4 { return nil }
        // vị trí = trung vị tâm nét sau khi trừ độ dốc (bình phương tối thiểu)
        var sx = 0.0, sy = 0.0, sxx = 0.0, sxy = 0.0
        for i in 0..<thin {
            sx += at[i]
            sy += centers[i]
            sxx += at[i] * at[i]
            sxy += at[i] * centers[i]
        }
        let den = Double(thin) * sxx - sx * sx
        let slope = abs(den) > 1e-9 ? (Double(thin) * sxy - sx * sy) / den : 0.0
        if abs(slope) > 0.12 { return nil }
        let mid = Double(first + last + 1) / 2.0
        var res = [Double](repeating: 0, count: thin)
        for i in 0..<thin { res[i] = centers[i] - slope * (at[i] - mid) }
        let resAt = res
        JavaNum.sort(&res)
        // đường kẻ thật thì thẳng: 80% tâm nét nằm trong dải hẹp quanh đường khớp (cung tròn của con dấu, nét chữ ký
        // lượn thì lệch nhiều điểm ảnh)
        let spreadLim = JavaNum.max(2.0, 0.6 * Double(k) + 1.0)
        let spread = res[min(thin - 1, JavaNum.toInt(Double(thin) * 0.9))] - res[JavaNum.toInt(Double(thin) * 0.1)]
        var tk = Array(thicks[0..<thin])
        JavaNum.sort(&tk)
        let sg = Seg()
        // không đủ thẳng: chỉ nhận nếu là khúc nối dài của một đường kẻ dài đã nhận (findSegs)
        sg.crooked = spread > spreadLim && !gentleCurve(at, resAt, thin, first, last, s.hc, spreadLim)
        sg.h = horiz
        sg.pos = res[thin / 2]
        sg.a = Double(first)
        sg.b = Double(last + 1)
        sg.t = JavaNum.max(0.6, tk[thin / 2])
        sg.slope = slope
        sg.longest = sg.b - sg.a
        let tot = sumR + sumG + sumB
        if tot > 0 {
            sg.kr = Double(sumR) / Double(tot)
            sg.kg = Double(sumG) / Double(tot)
            sg.kl = Double(tot) / (3.0 * Double(thin))
        }
        return sg
    }

    /// Đường kẻ dài trên giấy cong / gợn nhẹ (trang chưa phẳng hẳn, mép giấy quăn): tâm nét lệch khỏi đường thẳng khớp vài
    /// điểm ảnh nhưng vẫn bám sát một đường cong TRƠN, thoải. Chia đường thành các khúc dài ~3 cỡ chữ, trung vị độ lệch (so
    /// với đường thẳng khớp) của mỗi khúc là một nút; đường trơn nội suy tuyến tính giữa các nút. Đạt khi 80% tâm nét nằm
    /// trong dải hẹp quanh đường trơn (dải như của đường thẳng), độ võng của đường trơn không quá 1,5% chiều dài và các nút
    /// kề nhau không gãy khúc (cung con dấu, nét chữ ký lượn cong gắt hơn nhiều); đường dài (>= 8 cỡ chữ) bị chữ viết tay
    /// vắt qua nhiều chỗ chỉ cần 80% tâm nét nằm trong dải +-lim quanh đường trơn. at: vị trí dọc đường (tăng dần), r: độ lệch.
    static func gentleCurve(_ at: [Double], _ r: [Double], _ n: Int, _ first: Int, _ last: Int, _ hc: Double, _ lim: Double) -> Bool {
        let span = Double(last - first + 1)
        let chunk = JavaNum.max(24.0, 3.0 * hc)
        let m = JavaNum.toInt((span / chunk).rounded(.down))
        if m < 3 || n < 8 { return false }
        let step = span / Double(m)
        var kx = [Double](repeating: 0, count: m), kv = [Double](repeating: 0, count: m)
        var nk = 0
        var i = 0
        for c in 0..<m {
            let lo = Double(first) + Double(c) * step, hi = Double(first) + Double(c + 1) * step
            var buf = [Double]()
            while i < n && at[i] < hi {
                if at[i] >= lo { buf.append(r[i]) }
                i += 1
            }
            let cnt = buf.count
            if Double(cnt) < JavaNum.max(3.0, 0.3 * step) { continue }
            JavaNum.sort(&buf)
            kx[nk] = (lo + hi) / 2.0
            kv[nk] = buf[cnt / 2]
            nk += 1
        }
        if nk < 3 || nk * 10 < m * 7 { return false }
        var vmin = kv[0], vmax = kv[0]
        for c in 1..<nk {
            vmin = JavaNum.min(vmin, kv[c])
            vmax = JavaNum.max(vmax, kv[c])
        }
        if vmax - vmin > JavaNum.max(lim, 0.015 * span) { return false }
        // gãy khúc: độ lệch của một nút so với trung điểm hai nút kề
        var c = 1
        while c + 1 < nk {
            let t = (kx[c] - kx[c - 1]) / (kx[c + 1] - kx[c - 1])
            let mid = kv[c - 1] + (kv[c + 1] - kv[c - 1]) * t
            if abs(kv[c] - mid) > JavaNum.max(lim, 0.04 * (kx[c + 1] - kx[c - 1])) { return false }
            c += 1
        }
        var d = [Double](repeating: 0, count: n)
        var seg = 0, inl = 0
        for q in 0..<n {
            let x = at[q]
            var sv: Double
            if x <= kx[0] {
                sv = kv[0]
            } else if x >= kx[nk - 1] {
                sv = kv[nk - 1]
            } else {
                while seg + 1 < nk - 1 && x > kx[seg + 1] { seg += 1 }
                let t = (x - kx[seg]) / (kx[seg + 1] - kx[seg])
                sv = kv[seg] + (kv[seg + 1] - kv[seg]) * t
            }
            d[q] = r[q] - sv
            if abs(d[q]) <= lim { inl += 1 }
        }
        JavaNum.sort(&d)
        let spread = d[min(n - 1, JavaNum.toInt(Double(n) * 0.9))] - d[JavaNum.toInt(Double(n) * 0.1)]
        if spread <= lim { return true }
        return span >= 8.0 * hc && inl * 10 >= n * 8
    }

    // MARK: đo từ

    private static func cps(_ s: String) -> [UInt32] {
        return s.unicodeScalars.map { $0.value }
    }

    /// String.indexOf(cp) >= 0 của Java trên một tập ký tự nhỏ.
    @inline(__always) private static func has(_ set: [UInt32], _ cp: Int) -> Bool {
        if cp < 0 || cp > 0x10FFFF { return false }
        let v = UInt32(cp)
        for c in set where c == v { return true }
        return false
    }

    // các tập ký tự (ký tự ngoài ASCII viết bằng mã để không phụ thuộc cách lưu file): ơ ư | ỵ | chữ có dấu nặng dựng
    // sẵn + ç Ç | – | — – ¦ | ¬ ¯ ‾ | ‘ ’ “ ” ´
    private static let xOnlySet = cps("aceimnorsuvwxz\u{01A1}\u{01B0}")
    private static let belowSet = cps("gjpqyQ,;()[]{}/|_\u{1EF5}")
    private static let dotBelowSet = cps("\u{1EA1}\u{1EB7}\u{1EAD}\u{1EB9}\u{1EC7}\u{1ECB}\u{1ECD}\u{1ED9}\u{1EE3}\u{1EE5}\u{1EF1}\u{1EF5}"
        + "\u{1EA0}\u{1EB6}\u{1EAC}\u{1EB8}\u{1EC6}\u{1ECA}\u{1ECC}\u{1ED8}\u{1EE2}\u{1EE4}\u{1EF0}\u{1EF4}\u{00E7}\u{00C7}")
    private static let lowPunctSet = cps(".,-:\u{2013}")
    private static let ruleLikeSet = cps("|lI1!_-\u{2014}\u{2013}[]()/\\.,':;\u{00A6}=~Li")
    private static let strokeSet = cps("|_-\u{2014}\u{2013}\u{00A6}=~\u{00AC}\u{00AF}\u{203E}")
    private static let vRuleSet = cps("|lI1!![]()/\\\u{00A6}'\"\u{2018}\u{2019}\u{201C}\u{201D}`\u{00B4}ijtf:;.,")
    private static let hRuleSet = cps("_-\u{2014}\u{2013}=~.,")
    private static let strongSet = cps("|_\u{00A6}")
    private static let numberPunct = cps(".,-:")
    private static let leanSet = cps("27/\\,;AVWYZvwyz&")

    /// Character.isLowerCase của Java (Ll hoặc Other_Lowercase).
    static func isLower(_ cp: Int) -> Bool {
        guard cp >= 0, let u = Unicode.Scalar(UInt32(truncatingIfNeeded: cp)) else { return false }
        return u.properties.isLowercase
    }

    /// Character.isLetter của Java: Lu, Ll, Lt, Lm, Lo.
    @inline(__always) private static func isLetter(_ u: Unicode.Scalar) -> Bool {
        switch u.properties.generalCategory {
        case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter: return true
        default: return false
        }
    }

    /// Character.isDigit của Java: Nd.
    @inline(__always) private static func isDigit(_ u: Unicode.Scalar) -> Bool {
        return u.properties.generalCategory == .decimalNumber
    }

    /// Chữ thường chỉ cao bằng thân chữ (không có nét vươn lên / thả xuống), kể cả khi mang dấu tiếng Việt.
    static func xOnly(_ base: Int) -> Bool {
        return has(xOnlySet, base)
    }

    /// Chữ gốc của một chữ có dấu (theo bảng WordFont): 'ấ' -> 'a'; ký tự ngoài bảng trả về chính nó.
    static func baseOf(_ cp: Int) -> Int {
        if cp < 0x80 { return cp }
        let k = WordFont.index(cp)
        if k >= 0 && k < WordFont.nAscii { return k + 0x20 }
        if k >= WordFont.nAscii {
            // các ký tự riêng: ơ ư Ơ Ư đ Đ đứng đầu bảng phụ
            let j = k - WordFont.nAscii
            if j == 0 { return 0x01A1 }
            if j == 1 { return 0x01B0 }
            if j == 2 { return 0x4F }
            if j == 3 { return 0x55 }
            if j == 4 { return 0x64 }
            if j == 5 { return 0x44 }
        }
        return cp
    }

    /// Dấu nằm dưới đường chân chữ (dấu nặng) hoặc chữ có đuôi thả xuống.
    static func hasBelow(_ t: String) -> Bool {
        for u in t.unicodeScalars {
            let cp = Int(u.value)
            if has(belowSet, cp) { return true }
            if cp == 0x0323 { return true }
            // chữ có dấu nặng dựng sẵn
            if has(dotBelowSet, cp) { return true }
            let b = baseOf(cp)
            if b == 0x67 || b == 0x6A || b == 0x70 || b == 0x71 || b == 0x79 { return true }
        }
        return false
    }

    /// 1: mọi chữ cái là chữ thường chỉ cao bằng thân chữ; 2: toàn chữ hoa / chữ số; 0: khác (không đo cỡ theo chiều cao).
    static func heightKind(_ t: String) -> Int {
        var letters = 0, xs = 0, caps = 0
        for u in t.unicodeScalars {
            let cp = Int(u.value)
            if cp >= 0x300 && cp <= 0x36F { continue }
            if isDigit(u) {
                letters += 1
                caps += 1
                continue
            }
            if !isLetter(u) {
                // dấu câu thấp (. , - :) không ảnh hưởng dải thân chữ; ký hiệu cao thì bỏ từ này
                if has(lowPunctSet, cp) { continue }
                return 0
            }
            letters += 1
            let b = baseOf(cp)
            if u.properties.isUppercase {
                caps += 1
            } else if xOnly(b) {
                xs += 1
            }
        }
        if letters < 2 { return 0 }
        if xs == letters { return 1 }
        if caps == letters { return 2 }
        return 0
    }

    /// Đo một từ trên ảnh gốc: khung mực (co / nới khung của bộ nhận dạng theo mực thật), dải thân chữ -> đường chân chữ
    /// và cỡ chữ theo chiều cao, bề dày nét (dưới điểm ảnh: tổng độ tối của nét chia cho độ tối của mực đặc), màu mực.
    static func measureWord(_ s: Scan, _ wd: W, _ inkLevel: Int) {
        s.withInk { v in measureWord(s, v, wd, inkLevel) }
    }

    static func measureWord(_ s: Scan, _ v: Ink, _ wd: W, _ inkLevel: Int) {
        let w = s.w, h = s.h
        let bx0 = JavaNum.toInt(wd.ox0.rounded(.down)), by0 = JavaNum.toInt(wd.oy0.rounded(.down))
        let bx1 = min(w, JavaNum.toInt(wd.ox1.rounded(.up))), by1 = min(h, JavaNum.toInt(wd.oy1.rounded(.up)))
        wd.x0 = wd.ox0
        wd.y0 = wd.oy0
        wd.x1 = wd.ox1
        wd.y1 = wd.oy1
        wd.base = Double.nan
        wd.emH = 0
        wd.stroke = 0
        wd.sh0 = 0
        wd.sh1 = 0
        wd.sh2 = 0
        wd.colored = false
        wd.color = 0
        wd.inkN = 0
        wd.ulBot = 0
        if bx1 - bx0 < 1 || by1 - by0 < 2 { return }
        let bh = by1 - by0
        // từ chủ yếu là mực đen mà có lẫn mực màu (nét bút, con dấu vắt qua): chỉ đo trên mực đen
        var allN = 0, colorN = 0
        for y in by0..<by1 {
            for x in bx0..<bx1 {
                let i = y * w + x
                if Int(v.lq[i]) >= v.tq { continue }
                allN += 1
                if (v.cls[i] & 1) != 0 { colorN += 1 }
            }
        }
        let nc = colorN > 0 && (allN - colorN) * 10 >= allN * 4
        let mx = max(2, JavaNum.wrap32(JavaNum.round(0.30 * Double(bh)))), my = max(1, JavaNum.wrap32(JavaNum.round(0.18 * Double(bh))))
        // cx: phạm vi dời mép trái / phải; cột mực lấy rộng hơn thế (để đo được bề rộng khe trắng bên ngoài mép ứng viên)
        let cx = max(2, JavaNum.wrap32(JavaNum.round(0.45 * Double(bh))))
        let rx0 = max(0, bx0 - cx - mx), rx1 = min(w, bx1 + cx + mx)
        let ry0 = max(0, by0 - my), ry1 = min(h, by1 + my)
        // mực theo cột (trong các hàng của khung nhận dạng)
        var col = [Int](repeating: 0, count: rx1 - rx0)
        for y in by0..<by1 {
            for x in rx0..<rx1 where v.boxInk(x, y, nc) { col[x - rx0] += 1 }
        }
        // Mép trái / phải của khung mực = chỗ bắt đầu / kết thúc một nét mực gần mép khung nhận dạng (trong phạm vi 0,45
        // chiều cao khung): khung của bộ nhận dạng có thể hụt mất một phần chữ đầu / cuối, lấn sang chữ của từ bên cạnh
        // hoặc lệch hẳn đi nửa chữ (ML Kit trên ảnh nhỏ), còn khe trắng giữa các chữ thì luôn có thật trên ảnh. Trong các
        // chỗ bắt đầu / kết thúc nét ở gần, ưu tiên chỗ có khe trắng RỘNG phía ngoài (khe giữa hai từ) hơn chỗ gần nhất
        // nhưng chỉ cách nét kế một khe hẹp (khe giữa hai chữ trong một từ): điểm = khoảng cách - 1,5 x bề rộng khe (khe
        // tính tối đa mx = 0,3 chiều cao khung).
        var tx0 = -1, tx1 = -1
        var best0 = Double.greatestFiniteMagnitude, best1 = Double.greatestFiniteMagnitude
        var x = max(rx0, bx0 - cx)
        while x <= bx0 + cx && x < rx1 && x < bx1 {
            defer { x += 1 }
            if col[x - rx0] == 0 { continue }
            if x > 0 && (x == rx0 || col[x - 1 - rx0] != 0) { continue }
            var gap = 0
            while gap < mx && x - 1 - gap >= rx0 && col[x - 1 - gap - rx0] == 0 { gap += 1 }
            if x - 1 - gap < 0 { gap = mx }
            let cost = Double(abs(x - bx0)) - 1.5 * Double(gap)
            if cost < best0 {
                best0 = cost
                tx0 = x
            }
        }
        x = min(rx1, bx1 + cx)
        while x >= bx1 - cx && x > rx0 && x > bx0 {
            defer { x -= 1 }
            if col[x - 1 - rx0] == 0 { continue }
            if x < w && (x == rx1 || col[x - rx0] != 0) { continue }
            var gap = 0
            while gap < mx && x + gap < rx1 && col[x + gap - rx0] == 0 { gap += 1 }
            if x + gap >= w { gap = mx }
            let cost = Double(abs(x - bx1)) - 1.5 * Double(gap)
            if cost < best1 {
                best1 = cost
                tx1 = x
            }
        }
        if tx0 < 0 {
            tx0 = bx0
            while tx0 < bx1 && col[tx0 - rx0] == 0 { tx0 += 1 }
        }
        if tx1 < 0 {
            tx1 = bx1
            while tx1 > tx0 && col[tx1 - 1 - rx0] == 0 { tx1 -= 1 }
        }
        if tx1 <= tx0 { return }
        // mực theo hàng (trong các cột của khung mực)
        var row = [Int](repeating: 0, count: ry1 - ry0)
        for y in ry0..<ry1 {
            var c = 0
            for x in tx0..<tx1 where v.boxInk(x, y, nc) { c += 1 }
            row[y - ry0] = c
        }
        if let ul = underlineRows(s, v, wd, tx0, tx1, nc) {
            // gạch chân ngắn (không dò ra thành đường kẻ): không tính vào khung chữ — cỡ chữ đo theo chiều cao khung
            wd.ulBot = Double(ul.bot + 1)
            var y = max(ry0, ul.top)
            while y <= ul.bot && y < ry1 {
                row[y - ry0] = min(row[y - ry0], ul.ink)
                y += 1
            }
        }
        var ty0 = by0, ty1 = by1
        while ty0 < ty1 && row[ty0 - ry0] == 0 { ty0 += 1 }
        while ty1 > ty0 && row[ty1 - 1 - ry0] == 0 { ty1 -= 1 }
        if ty1 <= ty0 { return }
        while ty0 > ry0 && row[ty0 - 1 - ry0] > 0 { ty0 -= 1 }
        while ty1 < ry1 && row[ty1 - ry0] > 0 { ty1 += 1 }
        var ve = WordFont.verticalUnits(wd.text)
        if ve.count > 0 && ve.bot > -100 && hasAlnum(wd.text) {
            // chữ không có phần dưới chân mà cuối khung còn mực rời (dấu của chữ dòng dưới khi dòng sát nhau): không phải của từ
            // (khe trắng một hai hàng thì là chỗ nét mảnh bị đứt ở ảnh mờ: "2")
            var end = ty1 - 1
            let lo = ty0 + JavaNum.toInt(0.6 * Double(ty1 - ty0))
            while end > lo && row[end - ry0] > 0 { end -= 1 }
            var y = end
            while y > ty0 && row[y - ry0] == 0 { y -= 1 }
            if end > lo && end - y >= max(3, JavaNum.toInt(0.1 * Double(ty1 - ty0) + 0.5)) { ty1 = y + 1 }
        }
        wd.x0 = Double(tx0)
        wd.x1 = Double(tx1)
        wd.y0 = Double(ty0)
        wd.y1 = Double(ty1)
        // màu mực
        var sr = 0, sg = 0, sb = 0
        var inkN = 0, colN = 0
        for y in ty0..<ty1 {
            for x in tx0..<tx1 {
                let i = y * w + x
                if !v.textInk(x, y, nc) { continue }
                inkN += 1
                if (v.cls[i] & 1) != 0 {
                    colN += 1
                    sr += Int(v.px[4 * i])
                    sg += Int(v.px[4 * i + 1])
                    sb += Int(v.px[4 * i + 2])
                }
            }
        }
        wd.inkN = inkN
        if inkN > 0 && colN * 10 >= inkN * 6 {
            wd.colored = true
            // đậm hơn một chút so với trung bình (mép nét bị nhoè làm nhạt màu)
            let r = JavaNum.toInt(Double(sr / colN) * 0.85), g = JavaNum.toInt(Double(sg / colN) * 0.85)
            let b = JavaNum.toInt(Double(sb / colN) * 0.85)
            wd.color = (r << 16) | (g << 8) | b
        }
        // dải thân chữ: đoạn hàng liên tục dài nhất có lượng mực >= nửa TRUNG VỊ của các hàng có mực (cho hở một hàng).
        // Không so với hàng nhiều mực nhất: nét ngang của T, E, B, chữ số... làm vài hàng vọt lên, thân chữ thì không.
        var srt = [Int](repeating: 0, count: ty1 - ty0)
        var ns = 0
        for y in ty0..<ty1 where row[y - ry0] > 0 {
            srt[ns] = row[y - ry0]
            ns += 1
        }
        if ns == 0 { return }
        srt[0..<ns].sort()
        let thr = max(1, JavaNum.toInt((0.5 * Double(srt[ns / 2])).rounded(.up)))
        var bestTop = -1, bestBot = -1, curTop = -1, gap = 0
        for y in ty0...ty1 {
            let on = y < ty1 && row[y - ry0] >= thr
            if on {
                if curTop < 0 { curTop = y }
                gap = 0
            } else if curTop >= 0 {
                gap += 1
                if gap > 1 || y >= ty1 {
                    let bot = y - gap
                    if bestTop < 0 || bot - curTop > bestBot - bestTop {
                        bestTop = curTop
                        bestBot = bot
                    }
                    curTop = -1
                    gap = 0
                }
            }
        }
        if bestTop < 0 { return }
        var band = bestBot - bestTop + 1
        let kind = heightKind(wd.text)
        // cỡ chữ + đường chân chữ theo nội dung: chiều cao khung mực chia cho phạm vi dọc của các ký tự đã nhận dạng
        if ve.count > 0 { ve.top = frameTop(v, wd, ve.top, ve.bot, tx0, tx1, ty0, ty1, nc) }
        let expH = Double(ve.top - ve.bot) / WordFont.upm
        let emT = ve.count > 0 && expH >= 0.4 ? Double(ty1 - ty0) / expH : 0.0
        let emB = kind == 1 ? Double(band) / WordFont.xHeight : (kind == 2 ? Double(band) / WordFont.capHeight : 0.0)
        if emT > 0 {
            wd.emH = emT
            wd.base = Double(ty1) + Double(ve.bot) / WordFont.upm * emT
        }
        if emB > emT && frameFits(wd.text, kind, tx1 - tx0, emT, emB) {
            // dải thân chữ nuốt cả dấu: bỏ phần dấu, không thì đo nhầm bề dày nét của dấu
            bestTop = max(bestTop, bestBot + 1 - JavaNum.toInt(emT * (kind == 1 ? WordFont.xHeight : WordFont.capHeight) + 0.5))
            band = bestBot - bestTop + 1
        } else if emB > 0 && !(emT > 1.12 * emB && (brokenBand(v, wd, nc) || frameFits(wd.text, kind, tx1 - tx0, emT, emB))) {
            // từ chỉ gồm chữ thường thấp / chữ hoa: dải thân chữ không phụ thuộc việc đọc đúng dấu
            wd.emH = emT > 0 && abs(emT - emB) <= 0.12 * emB ? (emT + emB) / 2.0 : emB
            wd.base = Double(bestBot + 1)
        }
        // bề dày nét: các đoạn mực ngang trong dải thân chữ; đoạn dài (nét ngang, bụng chữ) không tính
        let maxRun = max(3, JavaNum.toInt(0.45 * Double(band)))
        let denom = JavaNum.max(40.0, 255.0 - Double(inkLevel))
        var hist = [Int](repeating: 0, count: 64)
        var cnt = 0
        var yy = bestTop
        while yy <= bestBot {
            var x = tx0
            while x < tx1 {
                if !v.textInk(x, yy, nc) {
                    x += 1
                    continue
                }
                let st = x
                while x < tx1 && v.textInk(x, yy, nc) { x += 1 }
                let rl = x - st
                if rl > maxRun { continue }
                // tổng độ tối của nét, kể cả hai mép nhoè
                let a = max(0, st - 2), b = min(w, x + 2)
                var sum = 0
                var q = a
                while q < b {
                    sum += 255 - Int(v.lq[yy * w + q])
                    q += 1
                }
                var vv = JavaNum.toInt(Double(sum) * 4.0 / denom + 0.5)
                if vv > 63 { vv = 63 }
                hist[vv] += 1
                cnt += 1
            }
            yy += 1
        }
        if cnt >= 4 {
            var acc = 0
            for q in 0..<64 {
                acc += hist[q]
                if acc * 2 >= cnt {
                    wd.stroke = Double(q) / 4.0
                    break
                }
            }
        }
        // chữ nghiêng: nét sổ của chữ đứng xếp thẳng cột nên hình chiếu theo cột "sắc" (tổng bình phương lớn); chữ
        // nghiêng thì phải nắn nghiêng lại (dời hàng trên sang trái) mới sắc. Đo ở ba độ nghiêng 0 / 0,14 / 0,27, bỏ các
        // ký tự có nét chéo sẵn (leans).
        let tw = tx1 - tx0, thh = ty1 - ty0
        if tw >= 6 && thh >= 8 {
            let lean = leanColumns(wd, tx0, tx1)
            let pad = JavaNum.toInt(0.27 * Double(thh)) + 2
            var c0 = [Int](repeating: 0, count: tw + pad), c1 = [Int](repeating: 0, count: tw + pad)
            var c2 = [Int](repeating: 0, count: tw + pad)
            for y in ty0..<ty1 {
                let up = ty1 - 1 - y
                let d1 = JavaNum.toInt(Double(up) * 0.14 + 0.5), d2 = JavaNum.toInt(Double(up) * 0.27 + 0.5)
                for x in tx0..<tx1 {
                    let q = x - tx0
                    if (!lean.isEmpty && lean[q]) || !v.textInk(x, y, nc) { continue }
                    c0[q] += 1
                    c1[q + pad - d1] += 1
                    c2[q + pad - d2] += 1
                }
            }
            var a0 = 0.0, a1 = 0.0, a2 = 0.0
            for i in 0..<(tw + pad) {
                a0 += Double(c0[i]) * Double(c0[i])
                a1 += Double(c1[i]) * Double(c1[i])
                a2 += Double(c2[i]) * Double(c2[i])
            }
            wd.sh0 = a0
            wd.sh1 = a1
            wd.sh2 = a2
        }
    }

    /// Ký tự có nét chéo sẵn: "7", "2", dấu phẩy in đứng trông như chữ nghiêng; A, V, W, Y... có hai nét chéo về hai phía nên
    /// in đứng thì sắc lên khi nắn nghiêng, in nghiêng thì ngược lại. Không dùng để xét chữ nghiêng: số "7.272", chữ "VAY"
    /// trong ô bảng từng thành chữ nghiêng.
    static func leans(_ cp: Int) -> Bool {
        return has(leanSet, baseOf(cp))
    }

    /// Các cột của [x0, x1) thuộc ký tự có nét chéo sẵn (theo vị trí tự nhiên của nó trong từ); rỗng: từ không có ký tự nào.
    static func leanColumns(_ wd: W, _ x0: Int, _ x1: Int) -> [Bool] {
        let t = wd.text
        var any = false
        for u in t.unicodeScalars where leans(Int(u.value)) {
            any = true
            break
        }
        let nat = Double(natInkUnits(t))
        if !any || !(nat > 0) { return [] }
        var m = [Bool](repeating: false, count: x1 - x0)
        let k = Double(x1 - x0) / nat
        var pen = -Double(WordFont.lsbUnits(t, WordFont.regular))
        for u in t.unicodeScalars {
            let adv = Double(WordFont.advanceUnits(String(u), WordFont.regular))
            if leans(Int(u.value)) {
                let b = JavaNum.toInt(JavaNum.min(Double(x1 - x0), ((pen + adv) * k).rounded(.up)))
                var q = JavaNum.toInt(JavaNum.max(0.0, (pen * k).rounded(.down)))
                while q < b {
                    m[q] = true
                    q += 1
                }
            }
            pen += adv
        }
        return m
    }

    /// Nét gạch chân của riêng một từ trong các cột [x0, x1): dải hàng mảnh ở nửa dưới từ, LIỀN một nét gần hết bề rộng (chân
    /// các chữ thì đứt ở khe giữa hai chữ), hàng ngay phía trên trống ở mọi chữ không có đuôi. Đường kẻ ngắn dưới 2,5 cỡ chữ
    /// không được dò như đường kẻ (findSegs) nên tính lẫn vào chữ: "Kính" gạch chân ra cỡ 16 thay vì 13. Trả về (hàng đầu,
    /// hàng cuối, lượng mực của hàng trống phía trên); nil: không có.
    static func underlineRows(_ s: Scan, _ v: Ink, _ wd: W, _ x0: Int, _ x1: Int, _ nc: Bool) -> (top: Int, bot: Int, ink: Int)? {
        let wid = x1 - x0
        let hgt = wd.oy1 - wd.oy0
        if wd.glyphs < 2 || wid < 8 || hgt < 8 || hasFill(wd.text) { return nil }
        let thick = JavaNum.toInt(JavaNum.max(2.0, 0.12 * hgt)), need = JavaNum.toInt((0.85 * Double(wid)).rounded(.up))
        let lo = JavaNum.toInt(wd.oy0 + 0.55 * hgt), hi = JavaNum.toInt(JavaNum.min(Double(s.h - 1), wd.oy1 + 0.3 * hgt))
        var end = -1
        var y = hi
        while y >= lo - 2 && y >= 1 {
            var run = 0, best = 0
            for x in x0..<x1 {
                run = v.boxInk(x, y, nc) ? run + 1 : 0
                best = max(best, run)
            }
            if best >= need {
                if end < 0 { end = y }
                if end - y + 1 > thick { return nil }
                y -= 1
                continue
            }
            if end < 0 {
                y -= 1
                continue
            }
            // hàng ngay trên nét: trống (cho phép một hàng nhoè)
            var c = gapInk(v, wd, x0, x1, y, nc, false)
            if c >= 0 { return y + 1 >= lo ? (y + 1, end, c) : nil }
            c = gapInk(v, wd, x0, x1, y - 1, nc, false)
            return c >= 0 && y >= lo && end - y + 1 <= thick + 1 ? (y, end, c) : nil
        }
        return nil
    }

    /// Hàng y có trống ở mọi chữ không có đuôi của từ không (g, y, p, q, j, dấu nặng, dấu phẩy thì được cắt qua): số điểm mực
    /// của hàng; -1 nếu không trống hoặc từ không có chữ cái / chữ số nào không đuôi. rule: tính cả mực đang bị coi là đường
    /// kẻ (nét chữ dính liền với "đường kẻ" cũng mang cờ đường kẻ).
    static func gapInk(_ v: Ink, _ wd: W, _ x0: Int, _ x1: Int, _ y: Int, _ nc: Bool, _ rule: Bool) -> Int {
        let t = wd.text
        let total = Double(advUnits(t, WordFont.regular))
        if !(total > 0) { return -1 }
        var all = 0, bad = 0, seen = 0
        var pen = 0.0
        for u in t.unicodeScalars {
            let g = String(u)
            let adv = Double(advUnits(g, WordFont.regular))
            if adv <= 0 { continue }
            let a = Double(x0) + Double(x1 - x0) * pen / total, b = Double(x0) + Double(x1 - x0) * (pen + adv) / total
            pen += adv
            let ve = WordFont.verticalUnits(g)
            if !(isLetter(u) || isDigit(u)) || Double(ve.bot) < -0.08 * WordFont.upm { continue }
            // (bỏ 15% hai bên: bề rộng chữ của phông khác lệch đi một ít)
            var x = JavaNum.toInt((a + 0.15 * (b - a)).rounded(.up))
            while Double(x) < b - 0.15 * (b - a) {
                seen += 1
                if v.boxInk(x, y, nc) || (rule && v.ink(x, y)) { bad += 1 }
                x += 1
            }
        }
        if seen == 0 || bad * 10 > seen { return -1 }
        for x in x0..<x1 where v.boxInk(x, y, nc) { all += 1 }
        return all
    }

    /// Số ("29", "2022", "1.200") có dải thân chữ thấp hơn hẳn khung mực: dải đứt ở chỗ nét mảnh giữa chữ số, hay khung mực
    /// lẫn vết khác / chữ số viết tay cao thấp không đều? Chữ số in cao bằng nhau: cụm cột mực nào (trừ dấu chấm, dấu phẩy)
    /// cũng chạy suốt từ đỉnh tới chân khung -> khung đúng, dải bị đứt.
    static func brokenBand(_ v: Ink, _ wd: W, _ nc: Bool) -> Bool {
        for u in wd.text.unicodeScalars where !(u.value <= 0xFFFF && isDigit(u)) && !has(numberPunct, Int(u.value)) { return false }
        let x0 = JavaNum.toInt(wd.x0), x1 = JavaNum.toInt(wd.x1), y0 = JavaNum.toInt(wd.y0), y1 = JavaNum.toInt(wd.y1)
        let h = Double(y1 - y0), tol = JavaNum.max(1.0, 0.06 * h)
        var any = false
        var x = x0
        while x < x1 {
            let st = x
            let (lo, hi) = inkColumns(v, &x, x1, y0, y1, nc)
            if x == st {
                x += 1
                continue
            }
            if Double(hi - lo + 1) < 0.4 * h { continue }
            if Double(lo - y0) > tol || Double(y1 - 1 - hi) > tol { return false }
            any = true
        }
        return any
    }

    /// Cụm cột có mực liền nhau bắt đầu tại x (trong các hàng [y0, y1)): dời x tới cột trống đầu tiên sau cụm, trả về hàng có
    /// mực cao nhất / thấp nhất của cụm. Cột x trống thì x giữ nguyên.
    @inline(__always) private static func inkColumns(_ v: Ink, _ x: inout Int, _ x1: Int, _ y0: Int, _ y1: Int, _ nc: Bool) -> (Int, Int) {
        var lo = y1, hi = y0 - 1
        while x < x1 {
            var ink = false
            var y = y0
            while y < y1 {
                if v.boxInk(x, y, nc) {
                    ink = true
                    lo = min(lo, y)
                    hi = max(hi, y)
                }
                y += 1
            }
            if !ink { break }
            x += 1
        }
        return (lo, hi)
    }

    /// Cỡ đo theo khung mực (emT) và theo dải thân chữ (emB) chênh hẳn nhau: tin khung mực (true) hay dải thân chữ? Dải thấp
    /// hơn: dải đứt giữa chữ (hàng giữa của "CCCD", "các" còn ít mực) hoặc khung lẫn vết khác. Dải cao hơn: dải nuốt cả dấu
    /// ("LỄ", "sĩ") hoặc dấu đọc sai (dấu nằm ngoài khung: frameTop). Cỡ suy từ bề rộng của từ phân xử. (Số: xem brokenBand
    /// — chữ số của phông khác rộng hơn hẳn Times New Roman.)
    static func frameFits(_ t: String, _ kind: Int, _ inkW: Int, _ emT: Double, _ emB: Double) -> Bool {
        let nat = Double(natInkUnits(t)) / WordFont.upm
        if !(emT > 0) || !(nat > 0) { return false }
        var letter = false
        for u in t.unicodeScalars where isLetter(u) {
            letter = true
            break
        }
        if !letter { return false }
        let emW = Double(inkW) / nat, far = kind == 1 ? 1.28 : 1.2
        if emB > emT { return emB > far * emT && emW < 0.87 * emB }
        return emT > far * emB && emW * emW > emT * emB
    }

    /// Đỉnh (1/2048 cỡ chữ, tính từ đường chân chữ) của phần chữ nằm TRONG khung mực: khung của bộ nhận dạng hay cắt ngang dưới
    /// dấu của chữ hoa ("XÃ", "TÌM", "Áo") — khi đó là đỉnh chữ không dấu, không phải đỉnh dấu (top). Chữ không dấu cao hết cỡ
    /// (X; T, M) có mực sát đỉnh khung thì đỉnh khung là đỉnh chữ; không có chữ như thế: phía trên khung là khe trắng rồi lại
    /// có mực (cách dưới 0,16 cỡ chữ — có khi là đuôi chữ của dòng trên), mà trong khung không có khe trắng giữa dấu với chữ.
    static func frameTop(_ v: Ink, _ wd: W, _ top: Int, _ bot: Int, _ x0: Int, _ x1: Int, _ y0: Int, _ y1: Int, _ nc: Bool) -> Int {
        let t = wd.text
        var low = -100000, caps = false
        for u in t.unicodeScalars {
            let b = bareTop(u)
            low = max(low, b)
            if u.properties.isUppercase {
                let own = WordFont.verticalUnits(String(u))
                if own.count > 0 && own.top >= b + 200 { caps = true }
            }
        }
        let nat = Double(natInkUnits(t))
        if !caps || top - low < 200 || low <= bot || !(nat > 0) { return top }
        let em = Double(y1 - y0) * WordFont.upm / Double(low - bot), k = Double(x1 - x0) / nat
        var pen = -Double(WordFont.lsbUnits(t, WordFont.regular))
        let deep = max(1, JavaNum.toInt(0.4 * Double(top - low) / WordFont.upm * em + 0.5))
        var plain = 0, hit = 0, apart = false
        var ink = 0
        let far = max(0, y0 - max(3, JavaNum.toInt(0.16 * em + 0.5)))
        for u in t.unicodeScalars {
            let g = String(u)
            let adv = Double(WordFont.advanceUnits(g, WordFont.regular)), left = pen
            pen += adv
            let own = WordFont.verticalUnits(g)
            if own.count == 0 || own.top < low - 100 { continue }
            let marked = own.top > low + 100
            let a = x0 + JavaNum.toInt(JavaNum.max(0.0, (left + (marked ? 0.05 : 0.15) * adv) * k))
            let b = x0 + JavaNum.toInt(JavaNum.min(Double(x1 - x0), ((left + (marked ? 0.7 : 0.85) * adv) * k).rounded(.up)))
            if marked {
                // chữ có dấu: từ đỉnh khung xuống có khe trắng giữa dấu và chữ không (bỏ phần bên phải: móc của Ơ, Ư lấp khe)
                var y = y0
                let end = y0 + (y1 - y0) / 2
                while y < end && countInk(v, a, b, y, y + 1, nc) == 0 { y += 1 }
                while y < end && countInk(v, a, b, y, y + 1, nc) > 0 { y += 1 }
                if y < end { apart = true }
                ink += countInk(v, a, b, far, y0, nc)
                continue
            }
            plain += 1
            if countInk(v, a, b, y0, min(y1, y0 + deep), nc) > 0 { hit += 1 }
        }
        if plain > 0 { return hit * 2 > plain ? low : top }
        return !apart && ink >= 2 && countInk(v, x0, x1, y0 - 1, y0, nc) == 0 ? low : top
    }

    static func hasAlnum(_ t: String) -> Bool {
        for u in t.unicodeScalars where isLetter(u) || isDigit(u) { return true }
        return false
    }

    /// Đỉnh của ký tự khi bỏ dấu (1/2048 cỡ chữ); không có trong bảng số đo: -100000.
    static func bareTop(_ u: Unicode.Scalar) -> Int {
        let cp = Int(u.value), b = baseOf(cp)
        var g = String(u)
        if b != cp, let bu = Unicode.Scalar(UInt32(b)) { g = String(bu) }
        let ve = WordFont.verticalUnits(g)
        return ve.count > 0 ? ve.top : -100000
    }

    /// Số điểm mực của chữ trong [x0, x1) x [y0, y1).
    static func countInk(_ v: Ink, _ x0: Int, _ x1: Int, _ y0: Int, _ y1: Int, _ nc: Bool) -> Int {
        var n = 0, y = y0
        while y < y1 {
            var x = x0
            while x < x1 {
                if v.boxInk(x, y, nc) { n += 1 }
                x += 1
            }
            y += 1
        }
        return n
    }

    static func ruleLike(_ t: String) -> Bool {
        if t.unicodeScalars.isEmpty { return false }
        for u in t.unicodeScalars where !has(ruleLikeSet, Int(u.value)) { return false }
        return true
    }

    /// Chuỗi chỉ gồm ký hiệu kẻ vạch (không chữ, không số): "—¬", "|_", "═"...
    static func onlyStrokes(_ t: String) -> Bool {
        if t.unicodeScalars.isEmpty { return false }
        for u in t.unicodeScalars {
            let cp = Int(u.value)
            if !has(strokeSet, cp) && !(cp >= 0x2500 && cp <= 0x257F) { return false }
        }
        return true
    }

    /// Ký tự mà bộ nhận dạng hay đọc ra từ một đường kẻ dọc / ngang.
    static func vRuleChar(_ cp: Int) -> Bool {
        return has(vRuleSet, cp)
    }

    static func hRuleChar(_ cp: Int) -> Bool {
        return has(hRuleSet, cp)
    }

    /// Bề rộng mực tự nhiên (1/2048 em, kiểu thường) của chuỗi t.
    static func natInkUnits(_ t: String) -> Int {
        return JavaNum.wrap32(advUnits(t, WordFont.regular) - WordFont.lsbUnits(t, WordFont.regular) - WordFont.rsbUnits(t, WordFont.regular))
    }

    /// Độ lệch (theo em) giữa bề rộng mực đo được và bề rộng tự nhiên của chuỗi t, với em suy từ chiều cao khung mực và
    /// phạm vi dọc của chính chuỗi đó (mỗi giả thuyết về nội dung tự suy ra cỡ chữ của nó).
    static func widthMisfit(_ t: String, _ inkW: Double, _ inkH: Double, _ wf: Double) -> Double {
        let ve = WordFont.verticalUnits(t)
        let expH = Double(ve.top - ve.bot) / WordFont.upm
        let em = ve.count > 0 && expH >= 0.25 ? inkH / expH : inkH / 0.9
        if !(em > 0) { return 99.0 }
        return abs(inkW / em - Double(natInkUnits(t)) / WordFont.upm * wf)
    }

    /// Phông của trang rộng / hẹp hơn Times New Roman bao nhiêu lần: trung vị (theo số ký tự) của tỷ số giữa bề rộng mực
    /// đo được và bề rộng tự nhiên, với em suy từ chiều cao khung mực. 1 nếu trang quá ít chữ.
    static func widthFactor(_ ws: [W]) -> Double {
        var items = [(Double, Double)]()
        for wd in ws {
            // (chữ viết tay của lượt nhận dạng lại: rộng hẹp tuỳ tay, không tính)
            if wd.drop || wd.glyphs < 3 || wd.inkN <= 0 || wd.pass > 0 { continue }
            let ve = WordFont.verticalUnits(wd.text)
            let expH = Double(ve.top - ve.bot) / WordFont.upm
            let nat = natInkUnits(wd.text)
            if ve.count == 0 || expH < 0.4 || nat <= 0 { continue }
            let em = (wd.y1 - wd.y0) / expH
            if !(em > 0) { continue }
            items.append((((wd.x1 - wd.x0) / em) / (Double(nat) / WordFont.upm), Double(wd.glyphs)))
        }
        return items.count >= 8 ? clampD(wmedian(items), 0.75, 1.4) : 1.0
    }

    /// Cỡ chữ điển hình của trang (em, điểm ảnh): trung vị theo số ký tự của em suy từ chiều cao khung mực; 0 nếu ít chữ.
    static func typicalEm(_ ws: [W]) -> Double {
        var items = [(Double, Double)]()
        for wd in ws {
            // (chữ viết tay của lượt nhận dạng lại: to nhỏ tuỳ tay, không tính)
            if wd.drop || wd.glyphs < 3 || wd.inkN <= 0 || wd.pass > 0 { continue }
            let ve = WordFont.verticalUnits(wd.text)
            let expH = Double(ve.top - ve.bot) / WordFont.upm
            if ve.count == 0 || expH < 0.4 { continue }
            let em = (wd.y1 - wd.y0) / expH
            if em > 0 { items.append((em, Double(wd.glyphs))) }
        }
        return items.count >= 8 ? wmedian(items) : 0.0
    }

    /// Loại ký tự của dòng điền: 1 dấu chấm, 2 gạch dưới, 3 gạch ngang; 0: không phải.
    static func fillKind(_ cp: Int) -> Int {
        if cp == 0x2E || cp == 0x2026 || cp == 0xB7 { return 1 }
        if cp == 0x5F { return 2 }
        if cp == 0x2D || cp == 0x2013 || cp == 0x2014 { return 3 }
        return 0
    }

    static func codes(_ t: String) -> [Int] {
        return t.unicodeScalars.map { Int($0.value) }
    }

    static func text(_ c: [Int]) -> String {
        var v = String.UnicodeScalarView()
        for cp in c { if let u = Unicode.Scalar(UInt32(truncatingIfNeeded: cp)) { v.append(u) } }
        return String(v)
    }

    /// Chỗ kết thúc của đoạn dòng điền dài nhất bắt đầu tại i (>= 3 chấm / gạch dưới, >= 4 gạch ngang); -1: không có.
    static func fillEnd(_ t: [Int], _ i: Int) -> Int {
        let n = t.count, kind = fillKind(t[i])
        var j = i, units = 0
        if kind == 0 { return -1 }
        while j < n && fillKind(t[j]) == kind {
            units += t[j] == 0x2026 ? 3 : 1
            j += 1
        }
        return units >= (kind == 3 ? 4 : 3) ? j : -1
    }

    /// Chuỗi có dòng điền ("......", "Họ tên:____", "....../QĐ") không.
    static func hasFill(_ t: String) -> Bool {
        let c = codes(t)
        for i in 0..<c.count where fillEnd(c, i) > 0 { return true }
        return false
    }

    /// Dòng điền do chính bộ nhận dạng đọc ra ("......", "______", "Họ tên:......", "....../QĐ"). Số ký tự đọc được không tin
    /// được (40 dấu chấm thành 10) mà cỡ chữ lại suy từ bề rộng của nội dung: lệch nhiều thì tính lại số ký tự theo bề rộng
    /// mực. Từ chỉ gồm dòng điền (hoặc phần điền chiếm quá nửa) không dùng để đo cỡ / kiểu chữ (leader), khung cao như chữ
    /// thường để nối dòng với nhãn đứng trước — như "từ" dòng chấm của findLeaders. Trả về true nếu từ có dòng điền.
    static func fitFill(_ s: Scan, _ wd: W, _ em0: Double, _ wf: Double) -> Bool {
        let t = wd.text
        if !hasFill(t) { return false }
        let c = codes(t), n = c.count
        let ve = WordFont.verticalUnits(t)
        let expH = Double(ve.top - ve.bot) / WordFont.upm
        var em = em0 > 0 ? em0 : 1.4 * s.hc
        var rest = [Int]()
        var fillU = 0.0
        var i = 0
        while i < n {
            let j = fillEnd(c, i)
            if j > 0 {
                fillU += Double(advUnits(text(Array(c[i..<j])), WordFont.regular))
                i = j
            } else {
                rest.append(c[i])
                i += 1
            }
        }
        let pure = rest.isEmpty
        if !pure && ve.count > 0 && expH >= 0.4 {
            // có nhãn: cỡ chữ theo chiều cao của chính nó
            let e = (wd.y1 - wd.y0) / expH
            if e > 0.6 * em && e < 1.7 * em { em = e }
        }
        let restU = Double(advUnits(text(rest), WordFont.regular)) * wf
        let want = (wd.x1 - wd.x0) / em * WordFont.upm + Double(WordFont.lsbUnits(t, WordFont.regular))
            + Double(WordFont.rsbUnits(t, WordFont.regular)) - restU
        let redo = want > 0 && abs(want - fillU) > JavaNum.max(0.2 * fillU, 600.0)
        if redo {
            var sb = [Int]()
            i = 0
            while i < n {
                let j = fillEnd(c, i)
                if j < 0 {
                    sb.append(c[i])
                    i += 1
                    continue
                }
                let kind = fillKind(c[i])
                let ch = kind == 1 ? 0x2E : (kind == 2 ? 0x5F : 0x2D)
                let share = want * Double(advUnits(text(Array(c[i..<j])), WordFont.regular)) / fillU
                let count = JavaNum.toInt(clampD(Double(rnd(share / Double(advUnits(text([ch]), WordFont.regular)))), 2, 400))
                for _ in 0..<count { sb.append(ch) }
                i = j
            }
            wd.text = text(sb)
            wd.glyphs = max(1, WordFont.glyphCount(wd.text))
        }
        wd.leader = pure || redo || fillU > restU
        if pure {
            wd.base = wd.y1 + Double(ve.bot) / WordFont.upm * em
            wd.y0 = JavaNum.min(wd.y0, wd.base - 0.75 * em)
            wd.y1 = JavaNum.max(wd.y1, wd.base)
            wd.emH = 0
        }
        return true
    }

    /// Chuỗi chỉ gồm dòng điền ("......", "______").
    static func onlyFill(_ t: String) -> Bool {
        let c = codes(t)
        var i = 0
        while i < c.count {
            let j = fillEnd(c, i)
            if j < 0 { return false }
            i = j
        }
        return i > 0
    }

    /// Khung của dòng điền chỉ gồm chấm / gạch hay lấn sang từ đứng sát nó ("20....", "ngày.....": khung của "...." bắt đầu từ
    /// giữa số 0, từ giữa chữ y; khung của "20" dừng ở đó). Cụm cột có mực cao quá lim là chữ: bỏ khỏi khung dòng điền, trả cho
    /// từ cùng dòng đứng sát phía đó rồi đo lại từ ấy. Không còn chấm nào thì bỏ dòng điền.
    static func shareFill(_ s: Scan, _ ws: [W], _ wd: W, _ lim: Double, _ inkLevel: Int) {
        let x0 = JavaNum.toInt(wd.x0), x1 = JavaNum.toInt(wd.x1), y0 = JavaNum.toInt(wd.y0), y1 = JavaNum.toInt(wd.y1)
        var a = -1, b = -1, top = y1, bot = y0
        var left = -1, right = -1   // mép phải của cụm chữ cuối trước chấm đầu / mép trái của cụm chữ đầu sau chấm cuối
        s.withInk { v in
            var x = x0
            while x < x1 {
                let st = x
                let (lo, hi) = inkColumns(v, &x, x1, y0, y1, false)
                if x == st {
                    x += 1
                    continue
                }
                if Double(hi - lo + 1) > lim {
                    if a < 0 {
                        left = x
                    } else if right < 0 {
                        right = st
                    }
                    continue
                }
                if a < 0 { a = st }
                b = x
                right = -1
                top = min(top, lo)
                bot = max(bot, hi + 1)
            }
        }
        if a < 0 {
            wd.drop = true
            return
        }
        var prev: W? = nil, next: W? = nil
        for o in ws {
            if o === wd || o.drop || o.line != wd.line || o.pass != wd.pass || onlyFill(o.text) { continue }
            if JavaNum.min(o.y1, Double(y1)) - JavaNum.max(o.y0, Double(y0)) < 0.5 * JavaNum.min(o.y1 - o.y0, Double(y1 - y0)) { continue }
            let c = (o.x0 + o.x1) / 2.0
            if c < Double(a) && (prev == nil || o.x1 > prev!.x1) { prev = o }
            if c > Double(b) && (next == nil || o.x0 < next!.x0) { next = o }
        }
        wd.x0 = Double(a)
        wd.x1 = Double(b)
        wd.y0 = Double(top)
        wd.y1 = Double(bot)
        if left > 0, let p = prev, p.ox1 < Double(left) && p.x1 > Double(x0) - lim {
            p.ox1 = Double(left)
            measureWord(s, p, inkLevel)
        }
        if right > 0, let q = next, q.ox0 > Double(right) && q.x0 < Double(x1) + lim {
            q.ox0 = Double(right)
            measureWord(s, q, inkLevel)
        }
    }

    /// Đường kẻ ngang trong khung một từ là GẠCH CHÂN của từ đó chứ không phải nét chữ: dài gần hết từ, nằm dưới đường chân
    /// chữ, hàng ngay phía trên trống ở mọi chữ không có đuôi (gapInk). Nét chữ (chân các chữ số "2022", chân có gờ) thì dính
    /// liền với chữ.
    static func isUnderline(_ s: Scan, _ wd: W, _ sg: Seg) -> Bool {
        if !sg.h || wd.base.isNaN || wd.inkN <= 0 || hasFill(wd.text) { return false }
        let top = sg.pos - 0.5 * sg.t
        if top - wd.base < JavaNum.max(1.0, 0.03 * (wd.y1 - wd.y0)) { return false }
        if JavaNum.min(sg.b, wd.x1) - JavaNum.max(sg.a, wd.x0) < 0.8 * (wd.x1 - wd.x0) { return false }
        let x0 = JavaNum.toInt(wd.x0), x1 = JavaNum.toInt(wd.x1), y = JavaNum.toInt(top.rounded(.down)) - 1
        return y >= 1 && s.withInk { v in
            gapInk(v, wd, x0, x1, y, false, true) >= 0 || gapInk(v, wd, x0, x1, y - 1, false, true) >= 0
        }
    }

    /// Khung mực cao gấp đôi chữ mà bề rộng vẫn đúng là chữ cỡ thường của trang: khung của bộ nhận dạng chờm sang dòng bên
    /// cạnh (dòng sát nhau, ảnh nhỏ / mờ) nên lấy cả dấu của dòng dưới hoặc chân chữ của dòng trên. Tìm các hàng của chính
    /// từ đó — phần mực tách khỏi phần còn lại bằng hàng trắng và cao đúng với cỡ chữ suy từ bề rộng — rồi thu khung (oy0,
    /// oy1) về đó; trả về false (khung giữ nguyên) khi không tìm được. Còn một phần khác cũng cao gần bằng thế thì là nhiều
    /// dòng chữ bị đọc gộp thành một từ (cột số của bảng thành "mm"): nội dung đọc được không của dòng nào cả.
    /// natW: bề rộng mực tự nhiên của từ (em, đã nhân hệ số phông của trang); expH: chiều cao mực của từ (em).
    static func ownRows(_ s: Scan, _ wd: W, _ natW: Double, _ expH: Double, _ em0: Double) -> Bool {
        let x0 = JavaNum.toInt(wd.x0), x1 = JavaNum.toInt(wd.x1), y0 = JavaNum.toInt(wd.y0), y1 = JavaNum.toInt(wd.y1)
        if !(em0 > 0) || !(natW > 0) || x1 <= x0 || y1 - y0 < 4 { return false }
        let em = Double(x1 - x0) / natW
        if em < 0.7 * em0 || em > 1.4 * em0 { return false }
        var a = [Int](), b = [Int]()
        s.withInk { v in
            var on = false
            for y in y0..<y1 {
                var ink = false
                var x = x0
                while x < x1 && !ink {
                    ink = v.boxInk(x, y, false)
                    x += 1
                }
                if ink && !on {
                    a.append(y)
                    b.append(y)
                }
                if ink { b[b.count - 1] = y + 1 }
                on = ink
            }
        }
        let n = a.count
        // (nét nhoè ở ảnh nhỏ làm chữ cao thêm chừng 2 điểm ảnh)
        let want = expH * em
        var best = 0.35 * want + 2.0
        var top = -1, bot = -1
        for i in 0..<n {
            for j in i..<n {
                let d = abs(Double(b[j] - a[i]) - want)
                if d < best {
                    best = d
                    top = i
                    bot = j
                }
            }
        }
        if top < 0 || (top == 0 && bot == n - 1) { return false }
        let hgt = b[bot] - a[top]
        for i in 0..<n where (i < top || i > bot) && Double(b[i] - a[i]) > 0.75 * Double(hgt) { return false }
        wd.oy0 = Double(a[top])
        wd.oy1 = Double(b[bot])
        return true
    }

    /// Có đường kẻ đã nhận chạy qua một đầu của khung từ không. side: 0 trái, 1 phải (đường dọc), 2 đáy (đường ngang).
    static func ruleAtEnd(_ segs: [Seg], _ wd: W, _ side: Int) -> Seg? {
        let hgt = wd.oy1 - wd.oy0, wid = wd.ox1 - wd.ox0
        for sg in segs {
            if sg.drop { continue }
            if side == 2 {
                if !sg.h { continue }
                if JavaNum.min(sg.b, wd.ox1) - JavaNum.max(sg.a, wd.ox0) < 0.5 * wid { continue }
                if sg.pos >= wd.oy1 - 0.35 * hgt && sg.pos <= wd.oy1 + 0.6 * hgt { return sg }
            } else {
                if sg.h { continue }
                if JavaNum.min(sg.b, wd.oy1) - JavaNum.max(sg.a, wd.oy0) < 0.5 * hgt { continue }
                // đường kẻ nằm trong đầu khung hoặc ngay sát ngoài (bộ nhận dạng đặt khung lệch khỏi đường kẻ)
                if side == 0 && sg.pos >= wd.ox0 - 0.6 * hgt && sg.pos <= wd.ox0 + 0.4 * hgt { return sg }
                if side == 1 && sg.pos >= wd.ox1 - 0.4 * hgt && sg.pos <= wd.ox1 + 0.6 * hgt { return sg }
            }
        }
        return nil
    }

    /// Số thành phần liên thông (>= 3 điểm) của mực trong khung mực của từ (toạ độ ảnh gốc).
    static func inkComponents(_ s: Scan, _ x0: Int, _ y0: Int, _ x1: Int, _ y1: Int) -> Int {
        let bw = x1 - x0, bh = y1 - y0
        if bw <= 0 || bh <= 0 || bw * bh > 4000000 { return 0 }
        // khung ngoài ảnh (không xảy ra với khung mực đã đo): bản Java ném lỗi; ở đây coi như không có mực
        if x0 < 0 || y0 < 0 || x1 > s.w || y1 > s.h { return 0 }
        var seen = [UInt8](repeating: 0, count: bw * bh)
        var stack = [Int](repeating: 0, count: bw * bh)
        var comps = 0
        s.withInk { v in
            for start in 0..<(bw * bh) {
                if seen[start] != 0 { continue }
                let sx = start % bw, sy = start / bw
                if !v.ink(x0 + sx, y0 + sy) { continue }
                var top = 0, size = 0
                stack[top] = start
                top += 1
                seen[start] = 1
                while top > 0 {
                    top -= 1
                    let i = stack[top]
                    size += 1
                    let x = i % bw, y = i / bw
                    for dy in -1...1 {
                        let yy = y + dy
                        if yy < 0 || yy >= bh { continue }
                        for dx in -1...1 {
                            let xx = x + dx
                            if xx < 0 || xx >= bw { continue }
                            let j = yy * bw + xx
                            if seen[j] == 0 && v.ink(x0 + xx, y0 + yy) {
                                seen[j] = 1
                                stack[top] = j
                                top += 1
                            }
                        }
                    }
                }
                if size >= 3 { comps += 1 }
            }
        }
        return comps
    }

    /// Lọc "rác" do bộ nhận dạng đọc nhầm:
    /// - đường kẻ nằm gọn trong khung một từ nhiều chữ là nét chữ (chân chữ dính nhau, gạch dưới "____") -> bỏ đường kẻ;
    /// - từ một ký tự kiểu "|", "l", "_" trùng với đường kẻ, từ không có điểm mực nào ngoài đường kẻ -> bỏ từ;
    /// - ký tự đầu / cuối từ do đường kẻ sát bên bị đọc thành chữ ("|Máy", "2_") -> gọt đi khi bề rộng mực khớp hơn;
    /// - nét mực màu liền một mạch bị đọc thành vài chữ (chữ ký, nét bút) -> bỏ từ, để phần mực thành hình.
    static func dropRuleJunk(_ s: Scan, _ ws: [W], _ segs: inout [Seg], _ inkLevel: Int) {
        for sg in segs {
            let len = sg.b - sg.a
            for wd in ws {
                if wd.drop { continue }
                let x0 = wd.ox0 - 2, y0 = wd.oy0 - 2, x1 = wd.ox1 + 2, y1 = wd.oy1 + 2
                var lo = 0.0, hi = 0.0, across0 = 0.0, across1 = 0.0
                if sg.h {
                    lo = x0
                    hi = x1
                    across0 = y0
                    across1 = y1
                } else {
                    lo = y0
                    hi = y1
                    across0 = x0
                    across1 = x1
                }
                if sg.pos < across0 || sg.pos > across1 { continue }
                let ol = JavaNum.min(sg.b, hi) - JavaNum.max(sg.a, lo)
                if ol <= 0 { continue }
                let thinLim = JavaNum.max(3.0 * sg.t, 0.6 * s.hc)
                let thinWord = (across1 - across0 - 4) <= thinLim
                if ol >= 0.8 * len {
                    // đường kẻ nằm trong khung từ
                    if isUnderline(s, wd, sg) { continue }
                    if wd.glyphs >= 2 || !thinWord || !ruleLike(wd.text) {
                        sg.drop = true
                    } else {
                        wd.drop = true
                    }
                } else if ruleLike(wd.text) && thinWord && ol >= 0.6 * (hi - lo - 4) {
                    // từ mảnh nằm dọc theo một đường kẻ dài hơn nó
                    wd.drop = true
                } else if onlyStrokes(wd.text) && ol >= 0.6 * (hi - lo - 4) && sg.pos >= across0 + 2 && sg.pos <= across1 - 2 {
                    // "từ" chỉ gồm ký hiệu kẻ vạch mà có đường kẻ dài chạy xuyên qua khung: đọc ra từ chỗ các đường kẻ giao nhau.
                    // Chỉ tính đường kẻ đi qua phần TRONG khung (không tính phần nới 2 điểm ảnh): ở ảnh nhỏ, đường gạch chân
                    // dưới tiêu ngữ chỉ cách chân chữ 2-3 điểm ảnh, không được làm mất dấu "-" thật trong dòng chữ phía trên.
                    wd.drop = true
                }
            }
        }
        // nét chữ nhận nhầm là đường kẻ: trả mực của nó về cho chữ rồi đo lại các từ nó đi qua (không thì chân các chữ số
        // "2022" bị trừ khỏi chữ -> khung thấp đi, cỡ chữ nhỏ hẳn; "______" thành từ không có mực -> bị bỏ)
        let strokes = segs.filter { $0.drop }
        for sg in strokes {
            for id in sg.ids ?? [] {
                if sg.h {
                    s.hKeep[id] = false
                } else {
                    s.vKeep[id] = false
                }
            }
        }
        segs.removeAll { $0.drop }
        if !strokes.isEmpty {
            for wd in ws {
                if wd.drop { continue }
                let pad = 0.5 * (wd.oy1 - wd.oy0)
                for sg in strokes {
                    let a0 = sg.h ? sg.a : sg.pos, a1 = sg.h ? sg.b : sg.pos
                    let b0 = sg.h ? sg.pos : sg.a, b1 = sg.h ? sg.pos : sg.b
                    if a1 < wd.ox0 - pad || a0 > wd.ox1 + pad || b1 < wd.oy0 - pad || b0 > wd.oy1 + pad { continue }
                    measureWord(s, wd, inkLevel)
                    break
                }
            }
        }
        let wf = widthFactor(ws), em0 = typicalEm(ws)
        for wd in ws where !wd.drop && wd.inkN > 0 && onlyFill(wd.text) {
            shareFill(s, ws, wd, 0.35 * (em0 > 0 ? em0 : 1.4 * s.hc), inkLevel)
        }
        for wd in ws {
            if wd.drop { continue }
            // không có điểm mực nào (ngoài đường kẻ) trong khung: bộ nhận dạng "đọc" ra từ đường kẻ / nền giấy
            if wd.inkN == 0 {
                wd.drop = true
                continue
            }
            // gọt ký tự rác ở hai đầu: ký tự kiểu đường kẻ ("|", "_"...) mà bỏ đi thì phần chữ còn lại khớp bề rộng mực
            // hơn hẳn; có đường kẻ chạy sát đầu đó thì xét cả các ký tự mảnh khác (', l, 1...) và chỉ cần khớp hơn một chút
            var changed = false
            let fill = fitFill(s, wd, em0, wf)
            var pass = 0
            while pass < 3 && wd.glyphs >= 2 && !wd.keepEnds && !fill {
                let t = wd.text
                let us = t.unicodeScalars
                guard let fu = us.first, let lu = us.last else { break }
                let ink = wd.x1 - wd.x0, hgt = wd.y1 - wd.y0
                let first = Int(fu.value), last = Int(lu.value)
                var cand: String? = nil
                var nearRule = false
                let strong1 = has(strongSet, first), strong2 = has(strongSet, last)
                let left: Seg? = vRuleChar(first) ? ruleAtEnd(segs, wd, 0) : nil
                let right: Seg? = left == nil && vRuleChar(last) ? ruleAtEnd(segs, wd, 1) : nil
                var sure = false
                if left != nil || (hRuleChar(first) && ruleAtEnd(segs, wd, 2) != nil) {
                    cand = JavaNum.trim(String(us.dropFirst()))
                    nearRule = true
                    // "|" / "¦" ngay tại một đường kẻ dọc: chắc chắn là đường kẻ bị đọc thành chữ
                    sure = left != nil && (first == 0x7C || first == 0xA6)
                } else if right != nil || (hRuleChar(last) && ruleAtEnd(segs, wd, 2) != nil) {
                    cand = JavaNum.trim(String(us.dropLast()))
                    nearRule = true
                    sure = right != nil && (last == 0x7C || last == 0xA6)
                } else if strong1 {
                    cand = JavaNum.trim(String(us.dropFirst()))
                } else if strong2 {
                    cand = JavaNum.trim(String(us.dropLast()))
                }
                guard let c = cand, !c.unicodeScalars.isEmpty else { break }
                if !sure {
                    let fitFull = widthMisfit(t, ink, hgt, wf), fitCand = widthMisfit(c, ink, hgt, wf)
                    // sai số đo bề rộng ~1,5 điểm ảnh (quy ra em): ở ảnh nhỏ (chữ cao ~15 điểm ảnh) chênh lệch dưới mức đó
                    // không đủ để gọt ký tự thật ("lượng" cạnh đường kẻ ô)
                    let noise = hgt > 0 ? 1.35 / hgt : 0.0
                    if fitCand + JavaNum.max(nearRule ? 0.02 : 0.15, noise) >= fitFull { break }
                } else {
                    // khung từ lùi khỏi đường kẻ (và viền nhoè của nó) để mực đường kẻ không tính vào chữ; khung vẫn phải nằm
                    // trong ảnh (từ hẹp hơn 1 điểm ảnh sát mép: ox1 - 1 < 0 làm measureWord đọc ngoài mảng)
                    if let l = left {
                        let pad = 0.5 * l.t + 1.0 + 0.12 * s.hc
                        wd.ox0 = JavaNum.max(0.0, JavaNum.min(JavaNum.max(wd.ox0, l.pos + pad), wd.ox1 - 1.0))
                    } else if let r = right {
                        let pad = 0.5 * r.t + 1.0 + 0.12 * s.hc
                        wd.ox1 = JavaNum.min(Double(s.w), JavaNum.max(JavaNum.min(wd.ox1, r.pos - pad), wd.ox0 + 1.0))
                    }
                }
                wd.text = c
                wd.glyphs = max(1, WordFont.glyphCount(c))
                changed = true
                if sure { measureWord(s, wd, inkLevel) }
                pass += 1
            }
            if changed { measureWord(s, wd, inkLevel) }
            // hình dạng mực trái hẳn với nội dung đọc được (bề rộng lệch quá 2 lần so với số ký tự ở cỡ chữ suy từ
            // chiều cao): bộ nhận dạng đọc bừa trên hình / nhiều dòng chồng nhau -> bỏ từ, phần mực sẽ thành hình
            if wd.glyphs >= 2 && wd.inkN > 0 {
                let ve = WordFont.verticalUnits(wd.text)
                let expH = Double(ve.top - ve.bot) / WordFont.upm
                let nat = natInkUnits(wd.text)
                if ve.count > 0 && expH >= 0.4 && nat > 0 {
                    let natW = Double(nat) / WordFont.upm * wf
                    var em = (wd.y1 - wd.y0) / expH
                    var ratio = ((wd.x1 - wd.x0) / em) / natW
                    if ratio < 0.5 && ownRows(s, wd, natW, expH, em0) {
                        measureWord(s, wd, inkLevel)
                        em = (wd.y1 - wd.y0) / expH
                        ratio = ((wd.x1 - wd.x0) / em) / natW
                    }
                    // (khung bé tí so với chữ của trang: bộ nhận dạng đặt khung sai chỗ)
                    if ratio < 0.5 || ratio > 2.0 || (em0 > 0 && em < 0.3 * em0) {
                        wd.drop = true
                        continue
                    }
                }
            }
            // một ký tự mà hình dạng mực khác hẳn ký tự đó (rộng / hẹp hơn 2,5 lần so với tỷ lệ rộng : cao của nó) hoặc to
            // gấp 2,5 lần chữ của trang: bộ nhận dạng đọc một hình thành chữ (vòng con dấu thành "(", nét ký thành "/"...)
            // -> bỏ từ, phần mực thành hình
            if wd.glyphs == 1 && wd.inkN > 0 {
                let ve = WordFont.verticalUnits(wd.text)
                let expH = Double(ve.top - ve.bot) / WordFont.upm
                let nat = natInkUnits(wd.text)
                if ve.count > 0 && expH >= 0.25 && nat > 0 && wd.y1 > wd.y0 {
                    let natW = Double(nat) / WordFont.upm * wf
                    var ratio = ((wd.x1 - wd.x0) / (wd.y1 - wd.y0)) / (natW / expH)
                    if ratio < 0.5 && ownRows(s, wd, natW, expH, em0) {
                        measureWord(s, wd, inkLevel)
                        ratio = ((wd.x1 - wd.x0) / (wd.y1 - wd.y0)) / (natW / expH)
                    }
                    if ratio < 0.4 || ratio > 2.5 || (em0 > 0 && (wd.y1 - wd.y0) / expH > 2.5 * em0) {
                        wd.drop = true
                        continue
                    }
                }
            }
            // mực màu liền một mạch mà đọc ra nhiều chữ: chữ ký / nét bút, không phải chữ in (từ của lượt nhận dạng lại
            // thì không xét: lượt đó chỉ đọc cụm mực chữ, nét lớn kiểu chữ ký đã thành hình; chữ viết tay bút xanh liền nét
            // là chữ thật)
            // (chữ in màu cỡ thường ở ảnh nhỏ / mờ cũng dính nét: chỉ xét khi chữ to hơn hẳn chữ của trang như nét ký)
            if wd.colored && wd.glyphs >= 3 && wd.pass == 0 {
                let ve = WordFont.verticalUnits(wd.text)
                let expH = Double(ve.top - ve.bot) / WordFont.upm
                let big = !(em0 > 0) || ve.count == 0 || expH < 0.4 || (wd.y1 - wd.y0) / expH > 1.25 * em0
                if big {
                    let comps = inkComponents(s, JavaNum.toInt(wd.x0), JavaNum.toInt(wd.y0), JavaNum.toInt(wd.x1), JavaNum.toInt(wd.y1))
                    if comps * 2 < wd.glyphs { wd.drop = true }
                }
            }
        }
    }

    /// Dòng chấm (dòng điền "........" của biểu mẫu) mà bộ nhận dạng không đọc ra: chuỗi >= 5 chấm nhỏ (<= 0,3 cỡ chữ) nằm
    /// ngang thẳng hàng, cách nhau không quá 0,9 cỡ chữ (khe đều), ngoài khung các từ và đường kẻ, không sát mép ảnh; chuỗi
    /// ngắn (< 12 chấm) phải đứng cạnh một từ của cùng dòng -> thêm một "từ" gồm các dấu chấm phủ đúng bề rộng đó (số dấu
    /// chấm theo bề rộng dấu chấm Times New Roman ở cỡ chữ điển hình của trang). Không có bước này dòng chấm thành hình
    /// trong Word. Chấm bị chữ viết tay đè lên dính vào nét chữ nên chuỗi tách làm hai bên chữ viết tay (chữ đó được nhận
    /// dạng lại riêng).
    static func findLeaders(_ s: Scan, _ ws: inout [W], _ inkLevel: Int) {
        let aw = s.aw, ah = s.ah, k = s.k
        if aw < 16 || ah < 16 || ws.count > 6000 { return }
        let nA = aw * ah
        var m = [UInt8](repeating: 0, count: nA)
        var any = 0
        for i in 0..<nA {
            if Int(s.amin[i]) >= s.tq { continue }
            let a = s.hId[i], b = s.vId[i]
            if (a > 0 && s.hKeep[a]) || (b > 0 && s.vKeep[b]) { continue }
            m[i] = 1
            any += 1
        }
        if any == 0 { return }
        let kd = Double(k)
        let hcA = s.hc / kd
        // khung các từ (khung của bộ nhận dạng lẫn khung mực, nới thêm: khung của bộ nhận dạng có thể hụt mất đỉnh / chân
        // chữ, phần chữ thò ra ngoài khung không được thành "dấu chấm")
        let padY = max(1, JavaNum.wrap32(JavaNum.round(0.2 * hcA)))
        for wd in ws {
            if wd.drop { continue }
            let x0 = max(0, JavaNum.toInt((JavaNum.min(wd.ox0, wd.x0) / kd).rounded(.down)) - 1)
            let y0 = max(0, JavaNum.toInt((JavaNum.min(wd.oy0, wd.y0) / kd).rounded(.down)) - padY)
            let x1 = min(aw, JavaNum.toInt((JavaNum.max(wd.ox1, wd.x1) / kd).rounded(.up)) + 1)
            let y1 = min(ah, JavaNum.toInt((JavaNum.max(wd.oy1, wd.y1) / kd).rounded(.up)) + padY)
            var y = y0
            while y < y1 {
                var x = x0
                while x < x1 {
                    m[y * aw + x] = 0
                    x += 1
                }
                y += 1
            }
        }
        let dotMax = max(2, JavaNum.wrap32(JavaNum.round(0.3 * hcA)))
        var lab = [UInt8](repeating: 0, count: nA)
        var queue = [Int](repeating: 0, count: nA)
        var dots = [[Int]]()   // [x0, y0, x1, y1] (ảnh phân tích, kể cả hai đầu)
        for start in 0..<nA {
            if m[start] == 0 || lab[start] != 0 { continue }
            var head = 0, tail = 0
            queue[tail] = start
            tail += 1
            lab[start] = 1
            var minX = aw, maxX = -1, minY = ah, maxY = -1
            var small = true
            while head < tail {
                let i = queue[head]
                head += 1
                let x = i % aw, y = i / aw
                if x < minX { minX = x }
                if x > maxX { maxX = x }
                if y < minY { minY = y }
                if y > maxY { maxY = y }
                if maxX - minX >= dotMax || maxY - minY >= dotMax { small = false }
                for dy in -1...1 {
                    let yy = y + dy
                    if yy < 0 || yy >= ah { continue }
                    for dx in -1...1 {
                        let xx = x + dx
                        if xx < 0 || xx >= aw { continue }
                        let j = yy * aw + xx
                        if m[j] != 0 && lab[j] == 0 {
                            lab[j] = 1
                            queue[tail] = j
                            tail += 1
                        }
                    }
                }
            }
            if small { dots.append([minX, minY, maxX, maxY]) }
        }
        if dots.count < 5 { return }
        JavaNum.stableSort(&dots) { a, b in
            if a[0] != b[0] { return a[0] < b[0] ? -1 : 1 }
            return a[1] < b[1] ? -1 : (a[1] > b[1] ? 1 : 0)
        }
        let nd = dots.count
        var used = [Bool](repeating: false, count: nd)
        let tolY = JavaNum.max(1.0, 0.15 * hcA), gapMax = JavaNum.max(2.0, 0.9 * hcA)
        var em0 = typicalEm(ws)
        if !(em0 > 0) { em0 = 1.4 * s.hc }
        let adv = Double(WordFont.advanceUnits(".", WordFont.regular)) / WordFont.upm
        let inkDot = Double(natInkUnits(".")) / WordFont.upm
        var idx = 0
        for wd in ws { idx = max(idx, wd.idx + 1) }
        var chain = [Int](repeating: 0, count: nd)
        for i in 0..<nd {
            if used[i] { continue }
            var n = 0
            chain[n] = i
            n += 1
            var last = i
            while true {
                let L = dots[last]
                let cy = Double(L[1] + L[3]) / 2.0
                var best = -1
                var bestGap = Double.greatestFiniteMagnitude
                var j = last + 1
                while j < nd {
                    let D = dots[j]
                    if Double(D[0]) > Double(L[2]) + gapMax + 1 { break }
                    if used[j] {
                        j += 1
                        continue
                    }
                    let gap = Double(D[0] - L[2] - 1)
                    if gap < 0 || gap > gapMax || abs(Double(D[1] + D[3]) / 2.0 - cy) > tolY {
                        j += 1
                        continue
                    }
                    if gap < bestGap {
                        bestGap = gap
                        best = j
                    }
                    j += 1
                }
                if best < 0 { break }
                chain[n] = best
                n += 1
                last = best
            }
            if n < 5 { continue }
            // cách đều: khe lớn nhất không quá 2,5 lần khe trung vị (+1 điểm ảnh) — chấm thật đều tay / đều máy
            var sg = [Double](repeating: 0, count: n - 1)
            for q in 1..<n { sg[q - 1] = Double(dots[chain[q]][0] - dots[chain[q - 1]][2] - 1) }
            JavaNum.sort(&sg)
            if sg[n - 2] > 2.5 * sg[(n - 1) / 2] + 1.0 { continue }
            var x0 = Int(Int32.max), y0 = Int(Int32.max), x1 = -1, y1 = -1
            for q in 0..<n {
                let D = dots[chain[q]]
                used[chain[q]] = true
                x0 = min(x0, D[0])
                y0 = min(y0, D[1])
                x1 = max(x1, D[2])
                y1 = max(y1, D[3])
            }
            let fx0 = Double(x0 * k), fx1 = Double((x1 + 1) * k), fy0 = Double(y0 * k), fy1 = Double((y1 + 1) * k)
            // vệt lấm tấm ở mép giấy / mép máy quét không phải dòng chấm; dòng chấm ngắn phải đứng cạnh chữ của cùng dòng
            // (nhãn "Họ tên: ....", "Số: ....") — dòng chấm dài (>= 12 chấm) thì có thể đứng một mình
            if fy0 < 0.02 * Double(s.h) || fy1 > 0.98 * Double(s.h) || fx0 < 0.01 * Double(s.w) || fx1 > 0.99 * Double(s.w) { continue }
            if n < 12 {
                let cyF = (fy0 + fy1) / 2.0
                var beside = false
                for o in ws {
                    if o.drop || cyF < o.oy0 || cyF > o.oy1 + 0.25 * (o.oy1 - o.oy0) { continue }
                    if JavaNum.max(o.ox0 - fx1, fx0 - o.ox1) <= 4.0 * em0 {
                        beside = true
                        break
                    }
                }
                if !beside { continue }
            }
            let count = max(3, JavaNum.wrap32(rnd(((fx1 - fx0) / em0 - inkDot) / adv)) + 1)
            let wd = W()
            wd.text = String(repeating: ".", count: count)
            wd.glyphs = count
            wd.ox0 = fx0
            wd.oy0 = JavaNum.max(0.0, fy0 - 1.0)
            wd.ox1 = JavaNum.min(Double(s.w), fx1)
            wd.oy1 = JavaNum.min(Double(s.h), fy1 + 1.0)
            wd.line = -1
            wd.idx = idx
            idx += 1
            measureWord(s, wd, inkLevel)
            if wd.inkN <= 0 { continue }
            // chân dấu chấm nằm trên đường chân chữ; khung cao như chữ thường (để nối dòng với chữ / chữ viết tay bên cạnh)
            wd.base = wd.y1
            wd.y0 = JavaNum.min(wd.y0, wd.base - 0.75 * em0)
            wd.leader = true
            ws.append(wd)
        }
    }

    // MARK: khử nghiêng

    /// Góc nghiêng của trang (radian, dương = nội dung quay theo chiều kim đồng hồ): từ đường kẻ, không có thì từ dòng chữ.
    static func estimateSkew(_ s: Scan, _ ws: [W], _ segs: [Seg]) -> Double {
        var votes = [(Double, Double)]()   // (góc, trọng số)
        var total = 0.0
        for sg in segs {
            let len = sg.b - sg.a
            if len < 8.0 * s.hc { continue }
            votes.append((sg.h ? sg.slope : -sg.slope, len))
            total += len
        }
        if total < 0.5 * Double(max(s.w, s.h)) {
            // dòng chữ theo bộ nhận dạng: khớp đường thẳng qua tâm đáy các từ
            votes.removeAll()
            var sorted = [W]()
            for wd in ws where !wd.drop && wd.line >= 0 { sorted.append(wd) }
            JavaNum.stableSort(&sorted) { a, b in
                if a.line != b.line { return a.line < b.line ? -1 : 1 }
                return a.idx < b.idx ? -1 : (a.idx > b.idx ? 1 : 0)
            }
            var i = 0
            while i < sorted.count {
                var j = i
                while j + 1 < sorted.count && sorted[j + 1].line == sorted[i].line { j += 1 }
                let cnt = j - i + 1
                if cnt >= 4 {
                    var sx = 0.0, sy = 0.0, sxx = 0.0, sxy = 0.0
                    var minX = Double.greatestFiniteMagnitude, maxX = -Double.greatestFiniteMagnitude
                    for q in i...j {
                        let wd = sorted[q]
                        let x = (wd.x0 + wd.x1) / 2.0, y = (wd.y0 + wd.y1) / 2.0
                        sx += x
                        sy += y
                        sxx += x * x
                        sxy += x * y
                        minX = JavaNum.min(minX, x)
                        maxX = JavaNum.max(maxX, x)
                    }
                    let den = Double(cnt) * sxx - sx * sx
                    if maxX - minX >= 0.2 * Double(s.w) && abs(den) > 1e-9 {
                        votes.append(((Double(cnt) * sxy - sx * sy) / den, maxX - minX))
                    }
                }
                i = j + 1
            }
        }
        if votes.isEmpty { return 0.0 }
        // trung vị có trọng số
        JavaNum.stableSort(&votes) { a, b in a.0 < b.0 ? -1 : (a.0 > b.0 ? 1 : 0) }
        var sum = 0.0
        for v in votes { sum += v.1 }
        var acc = 0.0, slope = 0.0
        for v in votes {
            acc += v.1
            if acc * 2 >= sum {
                slope = v.0
                break
            }
        }
        // nghiêng dưới 0,1 độ coi như thẳng; quá 8 độ thì không tin
        if abs(slope) < 0.0017 || abs(slope) > 0.14 { return 0.0 }
        return JavaNum.atan(slope)
    }

    static func deskewSeg(_ s: Scan, _ sg: Seg) {
        if s.sn == 0 { return }
        let mid = (sg.a + sg.b) / 2.0, half = (sg.b - sg.a) / 2.0
        let x = sg.h ? mid : sg.pos, y = sg.h ? sg.pos : mid
        let nx = s.rx(x, y), ny = s.ry(x, y)
        // độ dốc riêng còn lại sau khi quay cả trang (hướng (1, slope) / (slope, 1) quay góc -skew)
        let sl = sg.slope
        if sg.h {
            sg.pos = ny
            sg.a = nx - half
            sg.b = nx + half
            let den = s.cs + sl * s.sn
            sg.slope = abs(den) > 1e-9 ? (sl * s.cs - s.sn) / den : 0.0
        } else {
            sg.pos = nx
            sg.a = ny - half
            sg.b = ny + half
            let den = s.cs - sl * s.sn
            sg.slope = abs(den) > 1e-9 ? (sl * s.cs + s.sn) / den : 0.0
        }
    }

    /// Vị trí (ngang: y, dọc: x) của đường kẻ tại toạ độ t dọc theo nó, tính cả độ dốc riêng (đường hơi nghiêng / cong).
    @inline(__always) static func posAt(_ sg: Seg, _ t: Double) -> Double {
        return sg.pos + sg.slope * (t - (sg.a + sg.b) / 2.0)
    }

    static func deskewWord(_ s: Scan, _ wd: W) {
        if s.sn == 0 { return }
        let mx = (wd.x0 + wd.x1) / 2.0, my = (wd.y0 + wd.y1) / 2.0
        let hw = (wd.x1 - wd.x0) / 2.0, hh = (wd.y1 - wd.y0) / 2.0
        let nx = s.rx(mx, my), ny = s.ry(mx, my)
        if !wd.base.isNaN { wd.base = s.ry(mx, wd.base) }
        wd.x0 = nx - hw
        wd.x1 = nx + hw
        wd.y0 = ny - hh
        wd.y1 = ny + hh
    }

    // MARK: bảng (lattice)

    private static func byPos(_ a: Seg, _ b: Seg) -> Int {
        if a.pos != b.pos { return a.pos < b.pos ? -1 : 1 }
        return a.a < b.a ? -1 : (a.a > b.a ? 1 : 0)
    }

    private static func byA(_ a: Seg, _ b: Seg) -> Int {
        if a.a != b.a { return a.a < b.a ? -1 : 1 }
        return a.pos < b.pos ? -1 : (a.pos > b.pos ? 1 : 0)
    }

    /// Gộp các đường kẻ cùng hướng nằm thẳng hàng thành đoạn dài nhất có thể.
    static func mergeRules(_ rules: [Seg], _ snap: Double, _ join: Double, _ minLen: Double) -> [Seg] {
        var sorted = rules
        JavaNum.stableSort(&sorted, byPos)
        var out = [Seg]()
        var i = 0
        let n = sorted.count
        while i < n {
            var j = i
            let mn = sorted[i].pos
            var mx = mn
            while j + 1 < n && sorted[j + 1].pos - mx <= snap && sorted[j + 1].pos - mn <= snap * 2.5 {
                j += 1
                mx = sorted[j].pos
            }
            var sw = 0.0, sv = 0.0
            var items = [Seg]()
            for q in i...j {
                let r = sorted[q]
                let wt = JavaNum.max(0.5, r.b - r.a)
                sw += wt
                sv += r.pos * wt
                items.append(r)
            }
            let center = sv / sw
            JavaNum.stableSort(&items, byA)
            var cur: Seg? = nil
            for r in items {
                if let c = cur, r.a <= c.b + join {
                    if r.b > c.b { c.b = r.b }
                    if r.b - r.a > c.longest {
                        c.longest = r.b - r.a
                        c.t = r.t
                        c.slope = r.slope
                        c.kr = r.kr
                        c.kg = r.kg
                        c.kl = r.kl
                    }
                    c.ids = joinIds(c.ids, r.ids)
                } else {
                    let c = seg(r.h, center, r.a, r.b, r.t)
                    c.slope = r.slope
                    c.kr = r.kr
                    c.kg = r.kg
                    c.kl = r.kl
                    c.ids = joinIds(nil, r.ids)
                    cur = c
                    out.append(c)
                }
            }
            i = j + 1
        }
        out.removeAll { $0.b - $0.a < minLen }
        return out
    }

    static func joinIds(_ a: [Int]?, _ b: [Int]?) -> [Int]? {
        guard let b = b, !b.isEmpty else { return a }
        guard let a = a, !a.isEmpty else { return b }
        return a + b
    }

    static func ufFind(_ p: inout [Int], _ start: Int) -> Int {
        var i = start
        while p[i] != i {
            p[i] = p[p[i]]
            i = p[i]
        }
        return i
    }

    static func ufUnion(_ p: inout [Int], _ x: Int, _ y: Int) {
        let a = ufFind(&p, x)
        let b = ufFind(&p, y)
        if a != b { p[b] = a }
    }

    /// Gom các giá trị gần nhau (<= tol, cả nhóm không rộng quá 2,5 tol) thành một, lấy trung bình.
    static func uniqueSorted(_ values: [Double], _ tol: Double) -> [Double] {
        let n = values.count
        var v = values
        JavaNum.sort(&v)
        var out = [Double]()
        var i = 0
        while i < n {
            var j = i
            var sum = v[i]
            while j + 1 < n && v[j + 1] - v[j] <= tol && v[j + 1] - v[i] <= tol * 2.5 {
                j += 1
                sum += v[j]
            }
            out.append(sum / Double(j - i + 1))
            i = j + 1
        }
        return out
    }

    static func near(_ arr: [Double], _ v: Double, _ tol: Double) -> Bool {
        for x in arr where abs(x - v) <= tol { return true }
        return false
    }

    /// v nằm ngoài khoảng [đầu, cuối] của dãy vị trí đã sắp xếp (dãy có ít hơn 2 phần tử: luôn ngoài).
    static func outside(_ sorted: [Double], _ v: Double) -> Bool {
        return sorted.count < 2 || v < sorted[0] || v > sorted[sorted.count - 1]
    }

    /// Đầu mút (end, tại vị trí along của đường vuông góc) chạm một đường kẻ của `segs` tính theo vị trí cục bộ của đường
    /// đó (đường hơi nghiêng: vị trí trung vị của nó cách xa đầu mút nhưng tại đúng chỗ giao thì chạm).
    static func meets(_ segs: [Seg], _ end: Double, _ along: Double, _ tol: Double) -> Bool {
        for sg in segs {
            if along < sg.a - tol || along > sg.b + tol { continue }
            if abs(posAt(sg, along) - end) <= tol { return true }
        }
        return false
    }

    /// Đường kẻ phủ cạnh lưới [lo, hi] tại vị trí pos (>= edgeCover): trả về đoạn phủ nhiều nhất, nil nếu không đủ.
    static func cover(_ segs: [Seg], _ pos: Double, _ lo: Double, _ hi: Double, _ snap: Double) -> Seg? {
        var len = 0.0, bestO = 0.0
        var best: Seg? = nil
        for sg in segs {
            if abs(sg.pos - pos) > snap * 1.5 { continue }
            let o = JavaNum.min(sg.b, hi) - JavaNum.max(sg.a, lo)
            if o > 0 {
                len += o
                if best == nil || o > bestO {
                    bestO = o
                    best = sg
                }
            }
        }
        return len >= (hi - lo) * edgeCover ? best : nil
    }

    static func thick(_ segs: [Seg], _ pos: Double, _ snap: Double) -> Double {
        var t = 0.0
        for sg in segs where abs(sg.pos - pos) <= snap * 1.5 { t = JavaNum.max(t, sg.t) }
        return t
    }

    /// Dựng lưới bảng từ một nhóm đường kẻ chạm nhau; nil nếu không thành bảng (không có ô nào kín bốn phía).
    static func buildTable(_ hs: [Seg], _ vs: [Seg], _ snap: Double, _ touch: Double) -> Tbl? {
        var xsRaw = [Double](), ysRaw = [Double]()
        for v in vs { xsRaw.append(v.pos) }
        for hgt in hs { ysRaw.append(hgt.pos) }
        let xs0 = uniqueSorted(xsRaw, snap), ys0 = uniqueSorted(ysRaw, snap)
        // đường lưới: vị trí đường kẻ + đầu mút đường kẻ không chạm đường vuông góc nào
        // (đầu mút lơ lửng nằm GIỮA hai đường vuông góc: đường kẻ bị đứt ở chỗ chữ viết tay đè lên, không phải mép một ô
        // riêng -> không thêm đường lưới; viền ô vẫn tính theo độ phủ của đường kẻ trên cạnh ô)
        var extraX = [Double](), extraY = [Double]()
        for hgt in hs {
            if !near(xs0, hgt.a, touch) && !meets(vs, hgt.a, hgt.pos, touch) && outside(xs0, hgt.a) && !near(extraX, hgt.a, touch) {
                extraX.append(hgt.a)
            }
            if !near(xs0, hgt.b, touch) && !meets(vs, hgt.b, hgt.pos, touch) && outside(xs0, hgt.b) && !near(extraX, hgt.b, touch) {
                extraX.append(hgt.b)
            }
        }
        for v in vs {
            if !near(ys0, v.a, touch) && !meets(hs, v.a, v.pos, touch) && outside(ys0, v.a) && !near(extraY, v.a, touch) {
                extraY.append(v.a)
            }
            if !near(ys0, v.b, touch) && !meets(hs, v.b, v.pos, touch) && outside(ys0, v.b) && !near(extraY, v.b, touch) {
                extraY.append(v.b)
            }
        }
        for x in xs0 { extraX.append(x) }
        for y in ys0 { extraY.append(y) }
        let xs = uniqueSorted(extraX, snap), ys = uniqueSorted(extraY, snap)
        let m = xs.count - 1, n = ys.count - 1
        if m < 1 || n < 1 || m > 200 || n > 400 { return nil }
        // vEdge[i][j] -> vEdge[i * n + j]; hEdge[j][i] -> hEdge[j * m + i]
        var vEdge = [Seg?](repeating: nil, count: (m + 1) * n), hEdge = [Seg?](repeating: nil, count: (n + 1) * m)
        for i in 0...m {
            for j in 0..<n { vEdge[i * n + j] = cover(vs, xs[i], ys[j], ys[j + 1], snap) }
        }
        for j in 0...n {
            for i in 0..<m { hEdge[j * m + i] = cover(hs, ys[j], xs[i], xs[i + 1], snap) }
        }
        // gộp các ô lưới không bị đường kẻ ngăn
        var uf = [Int](repeating: 0, count: m * n)
        for i in 0..<(m * n) { uf[i] = i }
        for j in 0..<n {
            for i in 0..<m {
                if i + 1 < m && vEdge[(i + 1) * n + j] == nil { ufUnion(&uf, j * m + i, j * m + i + 1) }
                if j + 1 < n && hEdge[(j + 1) * m + i] == nil { ufUnion(&uf, j * m + i, (j + 1) * m + i) }
            }
        }
        // chia mỗi vùng thành hình chữ nhật (tham lam theo hàng)
        let t = Tbl()
        t.owner = [Int](repeating: -1, count: m * n)
        for j in 0..<n {
            for i in 0..<m {
                if t.owner[j * m + i] >= 0 { continue }
                let region = ufFind(&uf, j * m + i)
                var c1 = i
                while c1 + 1 < m && t.owner[j * m + c1 + 1] < 0 && ufFind(&uf, j * m + c1 + 1) == region && vEdge[(c1 + 1) * n + j] == nil {
                    c1 += 1
                }
                var r1 = j
                while r1 + 1 < n {
                    var ok = true
                    var q = i
                    while q <= c1 && ok {
                        if t.owner[(r1 + 1) * m + q] >= 0 || ufFind(&uf, (r1 + 1) * m + q) != region || hEdge[(r1 + 1) * m + q] != nil {
                            ok = false
                        }
                        q += 1
                    }
                    // hình chữ nhật không được bị đường kẻ dọc cắt ở hàng mới
                    q = i + 1
                    while q <= c1 && ok {
                        if vEdge[q * n + r1 + 1] != nil { ok = false }
                        q += 1
                    }
                    if !ok { break }
                    r1 += 1
                }
                let c = TCell()
                c.c0 = i
                c.c1 = c1
                c.r0 = j
                c.r1 = r1
                let index = t.cells.count
                for jj in j...r1 {
                    for ii in i...c1 { t.owner[jj * m + ii] = index }
                }
                t.cells.append(c)
            }
        }
        // viền: một cạnh ô có viền khi mọi cạnh lưới dọc theo nó đều có đường kẻ
        var claimedH = [Bool](repeating: false, count: (n + 1) * m), claimedV = [Bool](repeating: false, count: (m + 1) * n)
        var closed = 0
        for c in t.cells {
            var top = Double.greatestFiniteMagnitude, bottom = Double.greatestFiniteMagnitude
            var left = Double.greatestFiniteMagnitude, right = Double.greatestFiniteMagnitude
            var topT = 0.0, bottomT = 0.0, leftT = 0.0, rightT = 0.0
            for i in c.c0...c.c1 {
                if let e = hEdge[c.r0 * m + i] {
                    topT = JavaNum.max(topT, e.t)
                } else {
                    top = -1
                }
                if let e = hEdge[(c.r1 + 1) * m + i] {
                    bottomT = JavaNum.max(bottomT, e.t)
                } else {
                    bottom = -1
                }
            }
            for j in c.r0...c.r1 {
                if let e = vEdge[c.c0 * n + j] {
                    leftT = JavaNum.max(leftT, e.t)
                } else {
                    left = -1
                }
                if let e = vEdge[(c.c1 + 1) * n + j] {
                    rightT = JavaNum.max(rightT, e.t)
                } else {
                    right = -1
                }
            }
            c.bTop = top < 0 ? 0 : JavaNum.max(0.5, topT)
            c.bBottom = bottom < 0 ? 0 : JavaNum.max(0.5, bottomT)
            c.bLeft = left < 0 ? 0 : JavaNum.max(0.5, leftT)
            c.bRight = right < 0 ? 0 : JavaNum.max(0.5, rightT)
            if c.bTop > 0 {
                for i in c.c0...c.c1 { claimedH[c.r0 * m + i] = true }
            }
            if c.bBottom > 0 {
                for i in c.c0...c.c1 { claimedH[(c.r1 + 1) * m + i] = true }
            }
            if c.bLeft > 0 {
                for j in c.r0...c.r1 { claimedV[c.c0 * n + j] = true }
            }
            if c.bRight > 0 {
                for j in c.r0...c.r1 { claimedV[(c.c1 + 1) * n + j] = true }
            }
            if c.bTop > 0 && c.bBottom > 0 && c.bLeft > 0 && c.bRight > 0 { closed += 1 }
            c.x0 = xs[c.c0]
            c.x1 = xs[c.c1 + 1]
            c.y0 = ys[c.r0]
            c.y1 = ys[c.r1 + 1]
        }
        if closed == 0 { return nil }
        // mẩu đường kẻ không thành viền ô nào: vẽ như đường kẻ rời
        for j in 0...n {
            for i in 0..<m {
                if let e = hEdge[j * m + i], !claimedH[j * m + i] { t.extra.append(seg(true, ys[j], xs[i], xs[i + 1], e.t)) }
            }
        }
        for i in 0...m {
            for j in 0..<n {
                if let e = vEdge[i * n + j], !claimedV[i * n + j] { t.extra.append(seg(false, xs[i], ys[j], ys[j + 1], e.t)) }
            }
        }
        t.xs = xs
        t.ys = ys
        t.cols = m
        t.rows = n
        t.hT = [Double](repeating: 0, count: n + 1)
        t.vT = [Double](repeating: 0, count: m + 1)
        for j in 0...n { t.hT[j] = thick(hs, ys[j], snap) }
        for i in 0...m { t.vT[i] = thick(vs, xs[i], snap) }
        t.x0 = xs[0]
        t.x1 = xs[m]
        t.y0 = ys[0]
        t.y1 = ys[n]
        return t
    }

    /// Tìm các bảng trong tập đường kẻ; đường kẻ không thuộc bảng nào đưa vào `loose`.
    static func detectTables(_ s: Scan, _ segs: [Seg], _ loose: inout [Seg]) -> [Tbl] {
        let snap = snapK * s.hc, join = joinK * s.hc, touch = touchK * s.hc
        var hIn = [Seg](), vIn = [Seg]()
        for sg in segs {
            if sg.h {
                hIn.append(sg)
            } else {
                vIn.append(sg)
            }
        }
        let hs = mergeRules(hIn, snap, join, 1.5 * s.hc), vs = mergeRules(vIn, snap, join, 1.5 * s.hc)
        let nh = hs.count, nv = vs.count
        var uf = [Int](repeating: 0, count: nh + nv)
        for i in 0..<(nh + nv) { uf[i] = i }
        for i in 0..<nh {
            let hgt = hs[i]
            for q in 0..<nv {
                let v = vs[q]
                // vị trí cục bộ tại chỗ giao (đường hơi nghiêng / cong: mép bảng ở góc giấy quăn)
                let vx = posAt(v, hgt.pos), hy = posAt(hgt, vx)
                if vx >= hgt.a - touch && vx <= hgt.b + touch && hy >= v.a - touch && hy <= v.b + touch {
                    ufUnion(&uf, i, nh + q)
                }
            }
        }
        var tables = [Tbl]()
        var done = [Bool](repeating: false, count: nh + nv)
        let pageArea = Double(s.w) * Double(s.h)
        for i in 0..<(nh + nv) {
            let root = ufFind(&uf, i)
            if done[root] { continue }
            done[root] = true
            var gh = [Seg](), gv = [Seg]()
            for q in 0..<(nh + nv) {
                if ufFind(&uf, q) != root { continue }
                if q < nh {
                    gh.append(hs[q])
                } else {
                    gv.append(vs[q - nh])
                }
            }
            var t: Tbl? = nil
            if gh.count >= 2 && gv.count >= 2 { t = buildTable(gh, gv, snap, touch) }
            // một khung đơn quanh gần hết trang là khung trang, không phải bảng
            if let tb = t, tb.cells.count == 1 && (tb.x1 - tb.x0) * (tb.y1 - tb.y0) > pageArea * 0.45 { t = nil }
            if let tb = t {
                tables.append(tb)
            } else {
                loose.append(contentsOf: gh)
                loose.append(contentsOf: gv)
            }
        }
        JavaNum.stableSort(&tables) { a, b in
            if a.y0 != b.y0 { return a.y0 < b.y0 ? -1 : 1 }
            return a.x0 < b.x0 ? -1 : (a.x0 > b.x0 ? 1 : 0)
        }
        return tables
    }

    /// Từ của bộ nhận dạng vắt qua đường kẻ dọc giữa hai ô của bảng: chữ viết tay của hai cột liền nhau (nét đè lên đường kẻ
    /// mảnh / màu) bị đọc thành MỘT từ — "25.00050.000" = đơn giá + thành tiền, "Phần2" = đơn vị + số lượng, "2Må" = số thứ
    /// tự + tên hàng (ML Kit, hoá đơn thử trên máy ảo) — nên cả hai vào một ô, ô bên cạnh trống. Tách từ đó tại đường kẻ:
    /// mực của từ (trong khung của bộ nhận dạng, không tính đường kẻ) chia theo các đường kẻ (toạ độ đã khử nghiêng); số ký tự
    /// mỗi phần theo bước tiến Times New Roman sao cho khớp tỷ lệ bề rộng mực các phần. Mỗi phần phải có mực rõ (rộng >= 0,2
    /// cỡ chữ) và ít nhất một ký tự; không tách trước dấu kết hợp. Trả về danh sách từ mới (khung mỗi phần theo mực của nó
    /// trên ảnh gốc, giữ dòng / độ tin cậy / lượt) để phân tích lại; nil nếu không có từ nào phải tách.
    static func splitAcrossRules(_ s: Scan, _ ws: [W], _ tables: [Tbl], _ words: [Word]) -> [Word]? {
        var parts = [ObjectIdentifier: [Word]]()
        let em = s.hc / 0.6
        for wd in ws {
            guard !wd.drop, let o = wd.src, wd.glyphs >= 2, wd.x1 > wd.x0 else { continue }
            let sc = Array(wd.text.unicodeScalars)
            let n = sc.count
            if n < 2 || n > 64 { continue }
            let cps = sc.map { Int($0.value) }
            let mx = (wd.x0 + wd.x1) / 2.0, my = (wd.y0 + wd.y1) / 2.0
            var found: Tbl?
            for c in tables where cellOfPoint(c, mx, my) >= 0 {
                found = c
                break
            }
            guard let t = found else { continue }
            var j = 0
            while j + 1 < t.rows && my >= t.ys[j + 1] { j += 1 }
            // các đường kẻ dọc nằm trong khung mực của từ, ngăn hai ô KHÁC nhau của hàng này và có kẻ thật
            var bs = [Double]()
            var i = 1
            while i < t.cols {
                let xb = t.xs[i]
                i += 1
                if xb <= wd.x0 || xb >= wd.x1 { continue }
                let a = t.owner[j * t.cols + i - 2], b = t.owner[j * t.cols + i - 1]
                if a < 0 || b < 0 || a == b { continue }
                if !(t.cells[a].bRight > 0 || t.cells[b].bLeft > 0) { continue }
                bs.append(xb)
            }
            let nb = bs.count
            if nb == 0 { continue }
            let ns = nb + 1
            var dMin = [Double](repeating: Double.greatestFiniteMagnitude, count: ns)
            var dMax = [Double](repeating: -Double.greatestFiniteMagnitude, count: ns)
            var oMin = [Int](repeating: Int(Int32.max), count: ns), oMax = [Int](repeating: Int(Int32.min), count: ns)
            var cnt = [Int](repeating: 0, count: ns)
            let bx0 = max(0, JavaNum.toInt(wd.ox0.rounded(.down))), bx1 = min(s.w, JavaNum.toInt(wd.ox1.rounded(.up)))
            let by0 = max(0, JavaNum.toInt(wd.oy0.rounded(.down))), by1 = min(s.h, JavaNum.toInt(wd.oy1.rounded(.up)))
            s.withInk { v in
                var y = by0
                while y < by1 {
                    var x = bx0
                    while x < bx1 {
                        if v.boxInk(x, y, false) {
                            let d = s.rx(Double(x) + 0.5, Double(y) + 0.5)
                            var q = 0
                            while q < nb && d >= bs[q] { q += 1 }
                            cnt[q] += 1
                            if d < dMin[q] { dMin[q] = d }
                            if d > dMax[q] { dMax[q] = d }
                            if x < oMin[q] { oMin[q] = x }
                            if x > oMax[q] { oMax[q] = x }
                        }
                        x += 1
                    }
                    y += 1
                }
            }
            var ok = true
            var total = 0.0
            var wseg = [Double](repeating: 0, count: ns)
            var q = 0
            while q < ns && ok {
                wseg[q] = cnt[q] > 0 ? dMax[q] - dMin[q] + 1.0 : 0.0
                if cnt[q] < 4 || wseg[q] < 0.2 * em { ok = false }
                total += wseg[q]
                q += 1
            }
            if !ok || !(total > 0) { continue }
            // bước tiến (Times New Roman) của từng tiền tố: vị trí tách = ranh giới mã ký tự khớp tỷ lệ bề rộng mực
            var pre = [Int](repeating: 0, count: n + 1)
            for k in 0..<n {
                pre[k + 1] = pre[k] + (WordFont.index(cps[k]) == -2 ? 0 : WordFont.advanceUnits(String(Character(sc[k])), WordFont.regular))
            }
            if pre[n] <= 0 { continue }
            // từ toàn chữ số + dấu phân cách (tiền, số lượng): bề rộng chữ số viết tay to nhỏ khác nhau, tỷ lệ bề rộng có thể
            // lệch một ký tự ("30.0006" | "0,000") -> một đường kẻ thì ưu tiên chỗ tách cho hai số đúng dạng ("30.000" |
            // "60,000") trong khoảng lệch 0,15 quanh tỷ lệ bề rộng
            var numeric = true
            var kk = 0
            while kk < n && numeric {
                numeric = (cps[kk] >= 48 && cps[kk] <= 57) || cps[kk] == 46 || cps[kk] == 44
                kk += 1
            }
            var cut = [Int](repeating: 0, count: nb)
            var last = 0
            var acc = 0.0
            q = 0
            while q < nb && ok {
                acc += wseg[q]
                let target = acc / total
                var best = -1, bestNum = -1
                var bd = Double.greatestFiniteMagnitude, bdNum = Double.greatestFiniteMagnitude
                // còn chỗ cho mỗi phần phía sau ít nhất một ký tự
                var k = last + 1
                while k <= n - (nb - q) {
                    defer { k += 1 }
                    if WordFont.index(cps[k]) == -2 { continue }
                    let dd = abs(Double(pre[k]) / Double(pre[n]) - target)
                    if dd < bd {
                        bd = dd
                        best = k
                    }
                    if numeric && nb == 1 && dd <= 0.15 && dd < bdNum && wellFormedNumber(cps, 0, k) && wellFormedNumber(cps, k, n) {
                        bdNum = dd
                        bestNum = k
                    }
                }
                if bestNum >= 0 { best = bestNum }
                if best < 0 {
                    ok = false
                } else {
                    cut[q] = best
                    last = best
                }
                q += 1
            }
            if !ok { continue }
            let oy0 = JavaNum.min(o.y0, o.y1), oy1 = JavaNum.max(o.y0, o.y1)
            var list = [Word]()
            var from = 0
            for q in 0..<ns {
                let to = q < nb ? cut[q] : n
                var view = String.UnicodeScalarView()
                view.append(contentsOf: sc[from..<to])
                let nw = Word(text: String(view), x0: Float(oMin[q]), y0: oy0, x1: Float(oMax[q] + 1), y1: oy1, line: o.line)
                nw.conf = o.conf
                nw.pass = o.pass
                nw.keepEnds = true
                list.append(nw)
                from = to
            }
            parts[ObjectIdentifier(o)] = list
        }
        if parts.isEmpty { return nil }
        var out = [Word]()
        for o in words {
            if let p = parts[ObjectIdentifier(o)] {
                out.append(contentsOf: p)
            } else {
                out.append(o)
            }
        }
        return out
    }

    /// cps[from, to) là một số viết đúng dạng: chữ số liền nhau, hoặc nhóm đầu 1-3 chữ số rồi các nhóm ".ddd" / ",ddd".
    static func wellFormedNumber(_ cps: [Int], _ from: Int, _ to: Int) -> Bool {
        if to <= from { return false }
        var group = 0
        var sep = false
        for k in from..<to {
            let c = cps[k]
            if c >= 48 && c <= 57 {
                group += 1
            } else if c == 46 || c == 44 {
                if group == 0 || (sep && group != 3) || (!sep && group > 3) { return false }
                sep = true
                group = 0
            } else {
                return false
            }
        }
        return group > 0 && (!sep || group == 3)
    }

    /// Chỉ số ô chứa điểm (x, y); -1 nếu điểm nằm ngoài bảng.
    static func cellOfPoint(_ t: Tbl, _ x: Double, _ y: Double) -> Int {
        if x < t.x0 || x > t.x1 || y < t.y0 || y > t.y1 { return -1 }
        var i = 0
        while i + 1 < t.cols && x >= t.xs[i + 1] { i += 1 }
        var j = 0
        while j + 1 < t.rows && y >= t.ys[j + 1] { j += 1 }
        return t.owner[j * t.cols + i]
    }

    // MARK: dòng chữ

    private static func byX(_ a: W, _ b: W) -> Int {
        if a.x0 != b.x0 { return a.x0 < b.x0 ? -1 : 1 }
        if a.y0 != b.y0 { return a.y0 < b.y0 ? -1 : 1 }
        return a.idx < b.idx ? -1 : (a.idx > b.idx ? 1 : 0)
    }

    /// Gom các từ của một vùng chứa thành dòng: duyệt từ trái sang phải, mỗi từ nối vào dòng có từ cuối chồng dọc với nó
    /// (>= 50% chiều cao từ thấp hơn) và gần nó nhất về bên trái — chịu được trang hơi nghiêng. tables != nil: không nối
    /// hai từ nằm hai bên một bảng.
    static func chainRows(_ ws: [W], _ tables: [Tbl]?) -> [Row] {
        var sorted = ws
        JavaNum.stableSort(&sorted, byX)
        var rows = [Row]()
        for wd in sorted {
            var best: Row? = nil
            var bestGap = Double.greatestFiniteMagnitude
            let hw = wd.y1 - wd.y0
            for r in rows {
                let last = r.ws[r.ws.count - 1]
                let hl = last.y1 - last.y0
                let ov = JavaNum.min(wd.y1, last.y1) - JavaNum.max(wd.y0, last.y0)
                let minH = JavaNum.min(hw, hl)
                if ov < 0.5 * minH { continue }
                let gap = wd.x0 - last.x1
                // (chồng ngang tính theo từ cao hơn: dấu chấm đứng sát chữ thấp hơn chữ nhiều lần)
                if gap < -0.5 * JavaNum.max(minH, 0.5 * JavaNum.max(hw, hl)) { continue }
                if let tb = tables, tableBetween(tb, last, wd) { continue }
                if gap < bestGap {
                    bestGap = gap
                    best = r
                }
            }
            if let b = best {
                b.ws.append(wd)
            } else {
                let b = Row()
                rows.append(b)
                b.ws.append(wd)
            }
        }
        var hs = [Double](repeating: 0, count: 64)
        for r in rows {
            r.x0 = Double.greatestFiniteMagnitude
            r.y0 = Double.greatestFiniteMagnitude
            r.x1 = -Double.greatestFiniteMagnitude
            r.y1 = -Double.greatestFiniteMagnitude
            let n = r.ws.count
            if hs.count < n { hs = [Double](repeating: 0, count: n * 2) }
            for i in 0..<n {
                let wd = r.ws[i]
                r.x0 = JavaNum.min(r.x0, wd.x0)
                r.x1 = JavaNum.max(r.x1, wd.x1)
                r.y0 = JavaNum.min(r.y0, wd.y0)
                r.y1 = JavaNum.max(r.y1, wd.y1)
                r.glyphs += wd.glyphs
                hs[i] = wd.oy1 - wd.oy0
            }
            // chia khúc tại khoảng trống lớn (>= 1,5 em; em sơ bộ = chiều cao khung của bộ nhận dạng): mỗi khúc sẽ bắt
            // đầu bằng một tab và có kiểu chữ riêng (tiêu ngữ hai cột, nhãn - giá trị)
            let em0 = JavaNum.max(4.0, median(hs, n))
            var cur: Part? = nil
            for i in 0..<n {
                let wd = r.ws[i]
                if cur == nil || wd.x0 - r.ws[i - 1].x1 >= 1.5 * em0 {
                    let c = Part()
                    c.x0 = wd.x0
                    r.parts.append(c)
                    cur = c
                }
                if let c = cur {
                    c.ws.append(wd)
                    c.x1 = wd.x1
                    c.glyphs += wd.glyphs
                }
            }
        }
        JavaNum.stableSort(&rows) { a, b in
            let ya = (a.y0 + a.y1) / 2.0, yb = (b.y0 + b.y1) / 2.0
            if ya != yb { return ya < yb ? -1 : 1 }
            return a.x0 < b.x0 ? -1 : (a.x0 > b.x0 ? 1 : 0)
        }
        return rows
    }

    static func tableBetween(_ tables: [Tbl], _ a: W, _ b: W) -> Bool {
        let y0 = JavaNum.max(a.y0, b.y0), y1 = JavaNum.min(a.y1, b.y1)
        for t in tables {
            if t.y1 < y0 || t.y0 > y1 { continue }
            if t.x0 >= a.x1 - 1 && t.x1 <= b.x0 + 1 { return true }
            // bảng nằm chắn giữa (một phần)
            let mid = (t.x0 + t.x1) / 2.0
            if mid > a.x1 && mid < b.x0 { return true }
        }
        return false
    }

    static func median(_ v: [Double], _ n: Int) -> Double {
        if n == 0 { return 0.0 }
        var c = Array(v[0..<n])
        JavaNum.sort(&c)
        return (n & 1) == 1 ? c[n / 2] : (c[n / 2 - 1] + c[n / 2]) / 2.0
    }

    /// Trung vị có trọng số của các cặp (giá trị, trọng số).
    static func wmedian(_ items: [(Double, Double)]) -> Double {
        if items.isEmpty { return 0.0 }
        var list = items
        JavaNum.stableSort(&list) { a, b in a.0 < b.0 ? -1 : (a.0 > b.0 ? 1 : 0) }
        var sum = 0.0
        for e in list { sum += e.1 }
        var acc = 0.0
        for e in list {
            acc += e.1
            if acc * 2 >= sum { return e.0 }
        }
        return list[list.count - 1].0
    }

    static func setMetrics(_ wd: W, _ style: Int) {
        wd.adv = advUnits(wd.text, style)
        wd.lsb = WordFont.lsbUnits(wd.text, style)
        wd.rsb = WordFont.rsbUnits(wd.text, style)
    }

    /// Kiểu chữ của mọi dòng, tính theo từng khúc: đường chân chữ của dòng; chữ nghiêng (hình chiếu theo cột sắc hơn
    /// khi nắn nghiêng lại); nét đậm (bề dày nét / cỡ chữ so với trung vị cả trang); cỡ chữ (theo bề rộng mực của các
    /// từ với số đo Times New Roman; khúc ngắn thì theo chiều cao thân chữ nhân hệ số hiệu chỉnh của trang); rồi gom cỡ
    /// chữ về vài cỡ chính của trang.
    static func styleRows(_ rows: [Row], _ g: Geometry) {
        var tmp = [Double](repeating: 0, count: 64)
        var parts = [Part]()
        // ---- đường chân chữ của dòng + em theo chiều cao, màu của từng khúc
        for r in rows {
            let n = r.ws.count
            if tmp.count < n { tmp = [Double](repeating: 0, count: n * 2) }
            var c = 0
            for wd in r.ws where !wd.base.isNaN {
                tmp[c] = wd.base
                c += 1
            }
            var rowEms = [(Double, Double)]()
            for wd in r.ws where wd.emH > 0 { rowEms.append((wd.emH, Double(wd.glyphs))) }
            if c > 0 {
                r.base = median(tmp, c)
            } else {
                // không từ nào đo được: đáy khung mực trừ phần đuôi chữ
                let em = !rowEms.isEmpty ? wmedian(rowEms) : (r.y1 - r.y0) / (WordFont.capHeight + WordFont.descent)
                r.base = r.y1 - WordFont.descent * em
            }
            for pt in r.parts {
                var ems = [(Double, Double)]()
                var colored = 0, col = 0
                var s0 = 0.0, s1 = 0.0, s2 = 0.0
                let printed = hasPrinted(pt), text = hasText(pt)
                pt.sg = 0
                for wd in pt.ws {
                    if sized(wd, printed, text) { pt.sg += wd.glyphs }
                    if wd.emH > 0 && sized(wd, printed, text) { ems.append((wd.emH, Double(wd.glyphs))) }
                    if wd.colored {
                        colored += wd.glyphs
                        col = wd.color
                    }
                    if wd.leader { continue }
                    s0 += wd.sh0
                    s1 += wd.sh1
                    s2 += wd.sh2
                }
                pt.emH = wmedian(ems)
                pt.color = colored * 2 > pt.glyphs ? col : 0
                pt.reread = false
                if !printed { for wd in pt.ws where wd.pass > 0 { pt.reread = true } }
                // nghiêng: nắn nghiêng làm hình chiếu sắc hơn so với để nguyên (chữ viết tay: không xét)
                pt.italic = !pt.reread && s0 > 0 && pt.glyphs >= 3 && JavaNum.max(s1, s2) > s0
                for wd in pt.ws { wd.italic = pt.italic }
                parts.append(pt)
            }
        }
        // ---- em sơ bộ theo bề rộng (chưa biết đậm)
        for pt in parts {
            for wd in pt.ws { setMetrics(wd, WordFont.style(false, pt.italic)) }
            pt.emW = widthEm(pt)
        }
        // ---- nét đậm: bề dày nét so với cỡ chữ. Cỡ theo CHIỀU CAO: phông rộng hơn Times New Roman thì chữ thường rộng hơn
        // nhiều, chữ hoa thì không, nên cỡ theo bề rộng làm mọi chữ hoa in thường ("VAY", "CỘNG") trông như in đậm
        var ratios = [(Double, Double)]()
        for pt in parts {
            let em = pt.emH > 0 ? pt.emH : pt.emW
            if !(em >= 14.0) || pt.reread { continue }
            for wd in pt.ws where wd.stroke > 0 && wd.glyphs >= 2 && !wd.leader && wd.pass == 0 {
                ratios.append((wd.stroke / em, Double(wd.glyphs)))
            }
        }
        let ref = wmedian(ratios)
        if ref > 0 {
            for pt in parts {
                let em = pt.emH > 0 ? pt.emH : pt.emW
                if !(em >= 14.0) || pt.reread { continue }
                var boldG = 0, tot = 0
                for wd in pt.ws {
                    if !(wd.stroke > 0) || wd.glyphs < 2 || wd.leader || wd.pass > 0 { continue }
                    tot += wd.glyphs
                    wd.bold = wd.stroke / em > (heightKind(wd.text) == 2 ? boldCutCaps : boldCut) * ref
                    if wd.bold { boldG += wd.glyphs }
                }
                if tot == 0 { continue }
                let nw = pt.ws.count
                if boldG * 10 >= tot * 7 {
                    pt.bold = true
                    for wd in pt.ws { wd.bold = true }
                } else {
                    // đậm một phần: chỉ nhận cụm từ đậm ở đầu khúc (nhãn kiểu "Điều 1.", "Kính gửi:")
                    var lead = 0
                    while lead < nw && (pt.ws[lead].bold || (pt.ws[lead].glyphs < 2 && lead > 0)) { lead += 1 }
                    var rest = false
                    var i = lead
                    while i < nw {
                        rest = rest || (pt.ws[i].bold && pt.ws[i].glyphs >= 4)
                        i += 1
                    }
                    if lead < 1 || boldG * 10 < tot * 2 || rest { lead = 0 }
                    for i in 0..<nw { pt.ws[i].bold = i < lead }
                }
            }
        }
        // ---- em theo bề rộng với số đo đúng kiểu
        var rho = [(Double, Double)]()
        for pt in parts {
            for wd in pt.ws { setMetrics(wd, WordFont.style(wd.bold, pt.italic)) }
            pt.emW = widthEm(pt)
            if pt.emW > 0 && pt.emH > 0 && pt.sg >= 12 && !pt.reread { rho.append((pt.emW / pt.emH, Double(pt.sg))) }
        }
        // hệ số trang: em theo bề rộng / em theo chiều cao (1 với Times New Roman; khác 1 khi phông gốc rộng / hẹp hơn)
        let k = rho.count >= 3 ? clampD(wmedian(rho), 0.8, 1.25) : 1.0
        var sizes = [(Double, Double)]()
        for pt in parts {
            var em = 0.0
            if pt.emW > 0 && pt.sg >= 12 {
                em = pt.emW
            } else if pt.emH > 0 && pt.emW > 0 && pt.sg >= 5 {
                em = (pt.emH * k + pt.emW) / 2.0
            } else if pt.emH > 0 {
                em = pt.emH * k
            } else if pt.emW > 0 && pt.sg >= 4 {
                em = pt.emW
            } else {
                // một hai ký tự: theo chiều cao khung mực (chữ số / chữ hoa cao bằng chữ hoa)
                var hgt = 0.0
                let printed = hasPrinted(pt), text = hasText(pt)
                for wd in pt.ws {
                    if !sized(wd, printed, text) { continue }
                    // (dấu gạch đầu dòng, dấu chấm, dòng gạch: thấp hơn chữ nhiều lần, không nói lên cỡ chữ)
                    let ve = WordFont.verticalUnits(wd.text)
                    if wd.leader || ve.count == 0 || Double(ve.top - ve.bot) < 0.25 * WordFont.upm { continue }
                    hgt = JavaNum.max(hgt, wd.y1 - wd.y0)
                }
                em = hgt / WordFont.capHeight * k
            }
            // không đo được cỡ (khúc chỉ có dấu gạch / dòng điền): theo khúc bên cạnh hoặc cỡ chính của trang, tính ở dưới
            pt.sizeless = !(em > 0)
            pt.size = clampD(em * g.scale, 4.0, 96.0)
            if pt.sg >= 12 && !pt.reread { sizes.append((pt.size, Double(pt.sg))) }
        }
        // ---- gom cỡ chữ: lần lượt lấy cỡ nhiều chữ nhất, hút các khúc lệch <= 6% về nó
        var modes = [Double]()
        var pool = sizes
        while !pool.isEmpty && modes.count < 8 {
            var best = 0.0, bestW = -1.0
            for a in pool {
                var wsum = 0.0
                for b in pool where abs(b.0 - a.0) <= 0.035 * a.0 { wsum += b.1 }
                if wsum > bestW || (wsum == bestW && a.0 < best) {
                    bestW = wsum
                    best = a.0
                }
            }
            // tâm của cụm = trung bình có trọng số
            var sw = 0.0, sv = 0.0
            for b in pool where abs(b.0 - best) <= 0.06 * best {
                sw += b.1
                sv += b.0 * b.1
            }
            let center = sv / sw
            var m = Double(rnd(center * 2.0)) / 2.0
            // cỡ chữ văn bản thường là số nguyên: lệch dưới 0,3 pt thì lấy số nguyên
            let whole = Double(rnd(center))
            if abs(center - whole) <= 0.3 { m = whole }
            if !modes.contains(where: { JavaNum.same($0, m) }) { modes.append(m) }
            pool.removeAll { abs($0.0 - best) <= 0.06 * best }
        }
        for pt in parts {
            let tol = pt.sg >= 12 ? 0.07 : (pt.sg >= 4 ? 0.08 : 0.35)
            var pick = -1.0, bd = Double.greatestFiniteMagnitude
            for m in modes {
                let d = abs(m - pt.size)
                if d <= tol * pt.size && d < bd {
                    bd = d
                    pick = m
                }
            }
            if pick > 0 {
                pt.size = pick
            } else {
                pt.size = JavaNum.max(4.0, Double(rnd(pt.size * 2.0)) / 2.0)
            }
            // chữ viết tay: nét to, cao thấp tuỳ tay -> không lớn hơn cỡ chữ chính của trang (ô bảng không phình ra)
            if pt.reread && !modes.isEmpty { pt.size = JavaNum.min(pt.size, modes[0]) }
        }
        for r in rows {
            var side = 0.0
            for pt in r.parts where !pt.sizeless && !pt.reread { side = JavaNum.max(side, pt.size) }
            for pt in r.parts where pt.sizeless { pt.size = side > 0 ? side : (modes.isEmpty ? 12.0 : modes[0]) }
        }
        for r in rows {
            r.size = 0
            for pt in r.parts { r.size = JavaNum.max(r.size, pt.size) }
        }
    }

    /// Phông gốc rộng hơn Times New Roman (máy chữ / Courier, Verdana, chữ đậm nét rộng) mà giãn dòng đơn: cỡ chữ suy từ bề
    /// rộng lớn hơn cả bước dòng, các dòng trong Word đè lên nhau và dòng quá sát rơi vào hộp chữ. Cỡ chữ nào có từ một phần
    /// ba số dòng cách dòng bên cạnh ít hơn cỡ chữ thì cả nhóm hạ xuống vừa bước dòng chung; dòng nào còn sát hơn cỡ đó thì
    /// hạ riêng. Phần bề rộng thiếu bù bằng giãn chữ (makePara). Phông có bề rộng như Times New Roman (xét cả trang lẫn
    /// riêng nhóm cỡ chữ đó) thì giữ nguyên cỡ: bản gốc cũng giãn dòng sát như vậy.
    static func fitPitch(_ freeRows: [Row], _ tables: [Tbl], _ allRows: [Row], _ g: Geometry) {
        measurePitch(freeRows, g)
        for t in tables { for c in t.cells { measurePitch(c.rows, g) } }
        var sizes = [Double]()
        for r in allRows where r.pitch > 0 {
            if !sizes.contains(where: { JavaNum.same($0, r.size) }) { sizes.append(r.size) }
        }
        var page = [(Double, Double)]()
        for r in allRows { addWidths(r, &page) }
        let widePage = wmedian(page) > wideFont
        for m in sizes {
            var tight = [Double]()
            var wide = [(Double, Double)]()
            var all = 0
            for r in allRows {
                if r.size != m || !(r.pitch > 0) { continue }
                all += 1
                if r.pitch < m { tight.append(r.pitch) }
                addWidths(r, &wide)
            }
            if tight.isEmpty || !(widePage || wmedian(wide) > wideFont) { continue }
            tight.sort()
            let common = tight.count * 3 >= all ? fitSize(tight[tight.count / 4], m) : m
            for r in allRows {
                let size = r.size == m && r.pitch > 0 && r.pitch < common ? fitSize(r.pitch, m) : common
                for pt in r.parts {
                    if pt.size != m || pt.reread || pt.fit || !(size < m) { continue }
                    pt.size = size
                    pt.fit = true
                }
            }
        }
        for r in allRows {
            r.size = 0
            for pt in r.parts { r.size = JavaNum.max(r.size, pt.size) }
        }
    }

    /// Cỡ chữ (bội 0,5 pt, không dưới 0,6 lần cỡ cũ m) để các dòng cách nhau pitch không đè lên nhau.
    static func fitSize(_ pitch: Double, _ m: Double) -> Double {
        return JavaNum.max((pitch / fitPitchK * 2.0).rounded(.down) / 2.0, JavaNum.max(4.0, 0.6 * m))
    }

    /// Các tỉ số em theo bề rộng / em theo chiều cao của các khúc đủ dài trong dòng, kèm số ký tự.
    static func addWidths(_ r: Row, _ out: inout [(Double, Double)]) {
        for pt in r.parts where !pt.reread && pt.sg >= 12 && pt.emW > 0 && pt.emH > 0 {
            out.append((pt.emW / pt.emH, Double(pt.sg)))
        }
    }

    /// Khoảng cách từ chân chữ mỗi dòng tới dòng gần nhất (trên hoặc dưới) chồng với nó theo chiều ngang và cùng cỡ chữ
    /// (lệch tới 20%); xa hơn 1,6 lần cỡ chữ (cách đoạn) hoặc gần hơn nửa cỡ chữ (đọc trùng, in đè) thì không tính.
    static func measurePitch(_ rows: [Row], _ g: Geometry) {
        for a in rows {
            a.pitch = 0
            for b in rows {
                let d = abs(b.base - a.base) * g.scale
                if b === a || !(d >= 0.5 * a.size) || d > 1.6 * a.size { continue }
                if abs(a.size - b.size) > 0.2 * JavaNum.max(a.size, b.size) { continue }
                if JavaNum.min(a.x1, b.x1) - JavaNum.max(a.x0, b.x0) < a.size / g.scale { continue }
                if a.pitch == 0 || d < a.pitch { a.pitch = d }
            }
        }
    }

    /// Em (điểm ảnh) sao cho tổng bề rộng mực của các từ khớp số đo Times New Roman; 0 nếu không đủ dữ liệu.
    static func widthEm(_ r: Part) -> Double {
        var ink = 0.0, nat = 0.0
        let printed = hasPrinted(r), text = hasText(r)
        for wd in r.ws {
            if wd.glyphs < 2 || !sized(wd, printed, text) { continue }
            let u = JavaNum.wrap32(wd.adv - wd.lsb - wd.rsb)
            if u <= 0 { continue }
            ink += wd.x1 - wd.x0
            nat += Double(u) / WordFont.upm
        }
        return nat > 0.5 ? ink / nat : 0.0
    }

    /// Khúc có từ của lượt nhận dạng đầu (chữ in) lẫn chữ viết tay (lượt 2): cỡ / đậm của khúc chỉ theo chữ in (chữ viết tay
    /// to nhỏ tuỳ tay, nét dày).
    static func hasPrinted(_ r: Part) -> Bool {
        // (dòng chấm / dòng gạch để điền đứng cạnh chữ đọc ở lượt 2 không phải chữ in để lấy cỡ)
        for wd in r.ws where wd.pass == 0 && !wd.leader { return true }
        return false
    }

    /// Khúc có từ không phải dòng chấm.
    static func hasText(_ r: Part) -> Bool {
        for wd in r.ws where !wd.leader { return true }
        return false
    }

    /// Từ dùng để đo cỡ chữ của khúc: bỏ chữ viết tay khi khúc có chữ in (printed), bỏ dòng chấm khi khúc có chữ khác (text):
    /// số dấu chấm suy từ cỡ chữ điển hình của trang, không phải từ cỡ của nhãn đứng trước.
    @inline(__always) static func sized(_ wd: W, _ printed: Bool, _ text: Bool) -> Bool {
        return !(printed && wd.pass > 0) && !(text && wd.leader)
    }

    // MARK: dòng -> đoạn Word

    static func tok(_ t: Int, _ pt: Part, _ wd: W?) -> WordDoc.Tok {
        let k = WordDoc.Tok()
        k.t = t
        k.size = pt.size
        k.color = pt.color
        k.bold = wd != nil ? wd!.bold : pt.bold
        k.italic = pt.italic
        k.underline = wd != nil && wd!.underline
        return k
    }

    /// Đoạn Word của một dòng: toạ độ pt; mỗi khúc sau khúc đầu bắt đầu bằng tab tới đúng vị trí; trong một khúc, nếu
    /// một giá trị giãn chữ chung giải thích được vị trí mọi từ thì cả khúc là một mẩu chữ, không thì mỗi dấu cách mang
    /// độ giãn riêng để từ kế tiếp bắt đầu đúng chỗ (dòng căn đều hai lề).
    static func makePara(_ r: Row, _ g: Geometry) -> WordDoc.Para {
        let p = WordDoc.Para()
        p.base = g.oy + r.base * g.scale
        // kiểu của dấu kết đoạn: khúc nhiều chữ nhất
        var main = r.parts[0]
        for pt in r.parts where pt.glyphs > main.glyphs { main = pt }
        p.size = main.size
        p.bold = main.bold
        p.italic = main.italic
        p.color = main.color
        var pen = 0.0
        for pi in 0..<r.parts.count {
            let pt = r.parts[pi]
            let s = pt.size
            let ws = pt.ws
            let n = ws.count
            var x0 = [Double](repeating: 0, count: n), x1 = [Double](repeating: 0, count: n)
            var adv = [Double](repeating: 0, count: n), lsb = [Double](repeating: 0, count: n)
            var rsb = [Double](repeating: 0, count: n), sp = [Double](repeating: 0, count: n)
            for i in 0..<n {
                let wd = ws[i]
                x0[i] = g.ox + wd.x0 * g.scale
                x1[i] = g.ox + wd.x1 * g.scale
                adv[i] = Double(wd.adv) / WordFont.upm * s
                lsb[i] = Double(wd.lsb) / WordFont.upm * s
                rsb[i] = Double(wd.rsb) / WordFont.upm * s
                // dấu cách sau từ i mang kiểu của từ i (đậm chỉ khi từ kế cũng đậm)
                let sb = wd.bold && i + 1 < n && ws[i + 1].bold
                sp[i] = Double(WordFont.spaceUnits(WordFont.style(sb, pt.italic))) / WordFont.upm * s
            }
            let start = x0[0] - lsb[0]
            if pi == 0 {
                p.x = start
            } else {
                let tb = tok(WordDoc.tTab, pt, nil)
                tb.pos = start
                p.toks.append(tb)
                p.hasTab = true
            }
            pen = start
            // giãn chung của cả khúc
            var num = 0.0, den = 0.0
            for q in 0..<n {
                let wd = ws[q]
                num += (x1[q] - x0[q]) - (adv[q] - lsb[q] - rsb[q])
                den += Double(wd.glyphs - 1)
                if q > 0 {
                    num += (x0[q] - x1[q - 1]) - (rsb[q - 1] + sp[q - 1] + lsb[q])
                    den += 2
                }
            }
            let lo = -0.06 * s, hi = (pt.fit ? 0.25 : 0.12) * s
            // chữ viết tay (lượt nhận dạng lại): không giãn chữ theo bề rộng nét tay (chữ thưa trông lạ), từng từ vẫn bắt
            // đầu đúng chỗ nhờ giãn dấu cách
            let shared = den > 0 && !pt.reread ? clampD(quant(num / den), lo, hi) : 0.0
            var uniform = !pt.reread
            var q = 0
            while q < n && uniform {
                let wd = ws[q]
                let wTol = JavaNum.max(1.0, 0.06 * (x1[q] - x0[q]))
                if abs((x1[q] - x0[q]) - (adv[q] - lsb[q] - rsb[q]) - shared * Double(wd.glyphs - 1)) > wTol { uniform = false }
                if q > 0 && abs((x0[q] - x1[q - 1]) - (rsb[q - 1] + sp[q - 1] + lsb[q]) - 2.0 * shared) > JavaNum.max(1.5, 0.12 * s) {
                    uniform = false
                }
                q += 1
            }
            var letter = shared
            if !uniform && !pt.reread {
                // chữ trước (dấu cách có thể bị kéo giãn do căn đều): trung vị có trọng số của độ giãn từng từ
                var items = [(Double, Double)]()
                for q in 0..<n {
                    let wd = ws[q]
                    if wd.glyphs >= 2 {
                        items.append((((x1[q] - x0[q]) - (adv[q] - lsb[q] - rsb[q])) / Double(wd.glyphs - 1), Double(wd.glyphs - 1)))
                    }
                }
                letter = clampD(quant(wmedian(items)), lo, hi)
            }
            for q in 0..<n {
                let wd = ws[q]
                if q > 0 {
                    let sk = tok(WordDoc.tSpace, pt, ws[q - 1])
                    sk.bold = ws[q - 1].bold && wd.bold
                    sk.underline = ws[q - 1].underline && wd.underline
                    var extra = shared
                    if !uniform {
                        // bút đang ở `pen`; từ kế bắt đầu tại x0 - lsb
                        extra = quant((x0[q] - lsb[q]) - pen - sp[q - 1])
                        if extra < -0.75 * sp[q - 1] { extra = r20(-0.75 * sp[q - 1]) }
                    }
                    sk.spacing = extra
                    p.toks.append(sk)
                    pen += sp[q - 1] + extra
                }
                let tk = tok(WordDoc.tText, pt, wd)
                tk.text = wd.text
                tk.spacing = letter
                p.toks.append(tk)
                pen += adv[q] + letter * Double(wd.glyphs)
            }
        }
        p.x1 = JavaNum.max(p.x + 1.0, pen)
        return p
    }

    /// Chiều cao hộp dòng tự nhiên của cỡ chữ s (pt).
    static func lineHeight(_ s: Double) -> Double {
        return clampD(lineK, 1.02, 1.32) * s
    }

    /// Các dòng của một vùng chứa -> đoạn có hộp dòng chính xác. top: mép trên vùng chứa (dòng không được bắt đầu cao
    /// hơn); bottom: mép dưới (hộp dòng cuối không vượt quá).
    static func placeRows(_ rows: [Row], _ top: Double, _ bottom: Double, _ g: Geometry) -> [WordDoc.Para] {
        let n = rows.count
        var out = [WordDoc.Para]()
        var hgt = [Double](repeating: 0, count: n), ys = [Double](repeating: 0, count: n)
        for i in 0..<n {
            ys[i] = g.oy + rows[i].base * g.scale
            hgt[i] = lineHeight(rows[i].size)
        }
        for i in 0..<n {
            if i > 0 { hgt[i] = JavaNum.min(hgt[i], ys[i] - ys[i - 1]) }
            if i + 1 < n { hgt[i] = JavaNum.min(hgt[i], ys[i + 1] - ys[i]) }
            hgt[i] = JavaNum.max(hgt[i], 1.0)
        }
        for i in 0..<n {
            var hh = hgt[i]
            var t = ys[i] - 0.8 * hh
            if t < top {
                // chữ bắt đầu cao hơn vùng chứa: dùng hộp thấp hơn
                hh = JavaNum.max(1.0, JavaNum.min(hh, (ys[i] - top) / 0.8))
                t = JavaNum.max(top, ys[i] - 0.8 * hh)
            }
            if t + hh > bottom { hh = JavaNum.max(1.0, bottom - t) }
            let p = makePara(rows[i], g)
            p.top = t
            p.height = hh
            out.append(p)
        }
        return out
    }

    static func tableBlock(_ t: Tbl, _ g: Geometry) -> WordDoc.Block {
        let wt = WordDoc.Table()
        let m = t.cols, n = t.rows
        wt.cols = m
        wt.rows = n
        wt.xs = [Double](repeating: 0, count: m + 1)
        wt.ys = [Double](repeating: 0, count: n + 1)
        wt.hT = [Double](repeating: 0, count: n + 1)
        wt.vT = [Double](repeating: 0, count: m + 1)
        for i in 0...m {
            wt.xs[i] = g.ox + t.xs[i] * g.scale
            wt.vT[i] = t.vT[i] * g.scale
        }
        for j in 0...n {
            wt.ys[j] = g.oy + t.ys[j] * g.scale
            wt.hT[j] = t.hT[j] * g.scale
        }
        wt.owner = t.owner
        // lề trong của bảng: khoảng cách nhỏ nhất giữa đường kẻ trái và chữ (tối đa 5,4 pt)
        var margin = maxCellMargin
        for c in t.cells {
            for r in c.rows {
                margin = JavaNum.min(margin, (r.x0 - c.x0) * g.scale)
                margin = JavaNum.min(margin, (c.x1 - r.x1) * g.scale)
            }
        }
        margin = JavaNum.max(0.0, r20(margin))
        wt.marL = margin
        wt.marR = margin
        for c in t.cells {
            let wc = WordDoc.Cell()
            wc.c0 = c.c0
            wc.c1 = c.c1
            wc.r0 = c.r0
            wc.r1 = c.r1
            wc.x0 = wt.xs[c.c0]
            wc.x1 = wt.xs[c.c1 + 1]
            wc.y0 = wt.ys[c.r0]
            wc.y1 = wt.ys[c.r1 + 1]
            wc.bTop = c.bTop * g.scale
            wc.bBottom = c.bBottom * g.scale
            wc.bLeft = c.bLeft * g.scale
            wc.bRight = c.bRight * g.scale
            wc.marL = margin
            wc.marR = margin
            let interiorTop = wc.y0 + wt.hT[c.r0] / 2.0
            let interiorBottom = wc.y1 - wt.hT[c.r1 + 1] / 2.0 - 0.5
            let paras = placeRows(c.rows, interiorTop, interiorBottom, g)
            for p in paras {
                p.align = DocxWriter.alignmentOf(p, wc.x0 + wc.marL, wc.x1 - wc.marR)
                wc.paras.append(p)
            }
            wt.cells.append(wc)
        }
        let b = WordDoc.Block()
        b.table = wt
        b.top = wt.ys[0] - wt.hT[0] / 2.0
        b.bottom = wt.ys[n] + wt.hT[n] / 2.0
        b.x0 = wt.xs[0]
        b.x1 = wt.xs[m]
        return b
    }

    /// Chữ ngoài bảng: xếp vào dòng chảy khi được; dòng nằm cạnh bảng, hoặc quá sát dòng trước (hai cột lệch dòng, chữ in
    /// đè) thì thành hộp chữ neo theo trang. Dòng chảy được cắt thành từng khúc giữa các bảng để hộp dòng không lấn vào bảng.
    static func layoutFree(_ page: WordDoc.Page, _ freeRows: [Row], _ tableBlocks: [WordDoc.Block], _ g: Geometry) {
        var flow = [Row](), boxed = [Row]()
        for r in freeRows {
            let hgt = lineHeight(r.size)
            let y = g.oy + r.base * g.scale
            let top = y - 0.8 * hgt, bottom = y + 0.2 * hgt
            var beside = false
            for b in tableBlocks where top < b.bottom - 0.5 && bottom > b.top + 0.5 { beside = true }
            if beside {
                boxed.append(r)
            } else {
                flow.append(r)
            }
        }
        JavaNum.stableSort(&flow) { a, b in
            if a.base != b.base { return a.base < b.base ? -1 : 1 }
            return a.x0 < b.x0 ? -1 : (a.x0 > b.x0 ? 1 : 0)
        }
        var stack = [Row]()
        for r in flow {
            let prev: Row? = stack.isEmpty ? nil : stack[stack.count - 1]
            let need = 0.85 * JavaNum.min(lineHeight(r.size), lineHeight(prev != nil ? prev!.size : r.size))
            if let pv = prev, (r.base - pv.base) * g.scale < need {
                boxed.append(r)
            } else {
                stack.append(r)
            }
        }
        var blocks = tableBlocks
        var sortedTables = tableBlocks
        JavaNum.stableSort(&sortedTables) { a, b in a.top < b.top ? -1 : (a.top > b.top ? 1 : 0) }
        var segment = [Row]()
        var segTop = 0.0
        var ti = 0
        for i in 0...stack.count {
            let r: Row? = i < stack.count ? stack[i] : nil
            let y = r != nil ? g.oy + r!.base * g.scale : Double.greatestFiniteMagnitude
            while ti < sortedTables.count && (r == nil || sortedTables[ti].top < y) {
                flushSegment(&blocks, &segment, segTop, sortedTables[ti].top, g)
                segTop = JavaNum.max(segTop, sortedTables[ti].bottom)
                ti += 1
            }
            if let rr = r { segment.append(rr) }
        }
        flushSegment(&blocks, &segment, segTop, page.height, g)
        JavaNum.stableSort(&blocks) { a, b in
            if a.top != b.top { return a.top < b.top ? -1 : 1 }
            return a.x0 < b.x0 ? -1 : (a.x0 > b.x0 ? 1 : 0)
        }
        // bảng chồng dọc lên nhau (đứng cạnh nhau) không thể cùng nằm trong dòng chảy
        var cursor = -Double.greatestFiniteMagnitude
        for b in blocks {
            if b.table != nil && b.top < cursor - 0.5 {
                b.overlaps = true
            } else {
                cursor = JavaNum.max(cursor, b.bottom)
            }
        }
        page.blocks.append(contentsOf: blocks)
        for r in boxed {
            let p = placeRows([r], -Double.greatestFiniteMagnitude, Double.greatestFiniteMagnitude, g)[0]
            let bx = WordDoc.Box()
            bx.x = p.x
            bx.y = p.top
            bx.w = p.x1 - p.x
            bx.h = p.height
            bx.para = p
            page.boxes.append(bx)
        }
    }

    static func flushSegment(_ blocks: inout [WordDoc.Block], _ segment: inout [Row], _ segTop: Double, _ limit: Double, _ g: Geometry) {
        if segment.isEmpty { return }
        let paras = placeRows(segment, segTop, Double.greatestFiniteMagnitude, g)
        for p in paras {
            if p.top + p.height > limit { p.height = JavaNum.max(1.0, limit - p.top) }
            let b = WordDoc.Block()
            b.para = p
            b.top = p.top
            b.bottom = p.top + p.height
            b.x0 = p.x
            b.x1 = p.x1
            blocks.append(b)
        }
        segment.removeAll()
    }

    // MARK: gạch chân, hình

    /// Đường kẻ ngang mảnh nằm sát dưới một dòng chữ và dài đúng bằng dòng (hoặc một từ / cụm từ liền nhau của dòng) là gạch
    /// chân: đánh dấu các từ đó, bỏ đường kẻ. Trả về các đường kẻ còn lại.
    static func applyUnderlines(_ s: Scan, _ rows: [Row], _ loose: [Seg], _ g: Geometry) -> [Seg] {
        var rest = [Seg]()
        for r in rows { for wd in r.ws where wd.ulBot > 0 { wd.underline = true } }
        for sg in loose {
            var used = false
            if sg.h {
                for r in rows {
                    for pt in r.parts {
                        let em = pt.size / g.scale
                        if sg.t > JavaNum.max(2.0, 0.14 * em) { continue }
                        let dy = sg.pos - r.base
                        if dy < 0.02 * em || dy > 0.32 * em { continue }
                        var i0 = -1, i1 = -1
                        for i in 0..<pt.ws.count {
                            if i0 < 0 && abs(sg.a - pt.ws[i].x0) <= 0.45 * em { i0 = i }
                            if abs(sg.b - pt.ws[i].x1) <= 0.45 * em { i1 = i }
                        }
                        if i0 < 0 || i1 < i0 { continue }
                        for i in i0...i1 { pt.ws[i].underline = true }
                        used = true
                        break
                    }
                    if used { break }
                }
            }
            if !used { rest.append(sg) }
        }
        return rest
    }

    /// Mực còn lại sau khi bỏ đường kẻ và khung các từ đã nhận dạng (con dấu, chữ ký, ảnh, chữ viết tay chưa đọc được): gom
    /// các nét gần nhau thành cụm; cụm quá nhỏ (đốm bẩn, dấu câu sót) và vệt sát mép ảnh bỏ qua. Cụm có một nét liền lớn
    /// theo cả hai chiều (>= 2,6 cỡ chữ: vòng con dấu, logo, chữ ký to, hình vẽ) là HÌNH. Các cụm còn lại là chữ (viết tay /
    /// in) mà bộ nhận dạng chưa đọc được: đánh dấu để nhận dạng lại (Result.rereadImage); cụm chữ nằm trong ô bảng KHÔNG BAO
    /// GIỜ thành hình (bảng Word chỉ chứa chữ: đọc lại được thì thành chữ trong ô, không thì bỏ), cụm chữ ngoài bảng vẫn giữ
    /// dạng hình để không mất nội dung.
    static func findPictures(_ s: Scan, _ ws: [W], _ tables: [Tbl], _ page: WordDoc.Page, _ g: Geometry, _ res: Result?) {
        let aw = s.aw, ah = s.ah, k = s.k
        if aw < 16 || ah < 16 { return }
        let nA = aw * ah
        var m = [UInt8](repeating: 0, count: nA)
        var any = 0
        let amin = s.amin, hId = s.hId, vId = s.vId, hKeep = s.hKeep, vKeep = s.vKeep
        for i in 0..<nA {
            if Int(amin[i]) >= s.tq { continue }
            let a = hId[i], b = vId[i]
            if (a > 0 && hKeep[a]) || (b > 0 && vKeep[b]) { continue }
            m[i] = 1
            any += 1
        }
        if any == 0 { return }
        // bỏ mực trong khung các từ (nới một điểm ảnh phân tích) và quanh đường kẻ
        let kd = Double(k)
        for wd in ws {
            if wd.drop { continue }
            let x0 = max(0, JavaNum.toInt((JavaNum.min(wd.ox0, wd.x0) / kd).rounded(.down)) - 1)
            let y0 = max(0, JavaNum.toInt((wd.oy0 / kd).rounded(.down)) - 1)
            let x1 = min(aw, JavaNum.toInt((JavaNum.max(wd.ox1, wd.x1) / kd).rounded(.up)) + 1)
            let y1 = min(ah, JavaNum.toInt((JavaNum.max(wd.oy1, wd.ulBot) / kd).rounded(.up)) + 1)
            var y = y0
            while y < y1 {
                var x = x0
                while x < x1 {
                    m[y * aw + x] = 0
                    x += 1
                }
                y += 1
            }
        }
        for y in 0..<ah {
            for x in 0..<aw {
                let i = y * aw + x
                if m[i] == 0 { continue }
                // sát đường kẻ đã nhận (viền nhoè của đường kẻ)
                var nearRule = false
                for dy in -1...1 where !nearRule {
                    let yy = y + dy
                    if yy < 0 || yy >= ah { continue }
                    for dx in -1...1 {
                        let xx = x + dx
                        if xx < 0 || xx >= aw { continue }
                        let j = yy * aw + xx
                        let a = hId[j], b = vId[j]
                        if (a > 0 && hKeep[a]) || (b > 0 && vKeep[b]) {
                            nearRule = true
                            break
                        }
                    }
                }
                if nearRule { m[i] = 0 }
            }
        }
        let ink = m
        guard let bb = Retouch.bounds(m, aw, ah) else { return }
        let hcA = s.hc / kd
        // nét liền lớn theo cả hai chiều (trước khi nở): vòng con dấu, logo, chữ ký to, hình vẽ
        var lab = [Int](repeating: 0, count: nA)
        var queue = [Int](repeating: 0, count: nA)
        var big = [UInt8](repeating: 0, count: nA)
        let bigLim = 2.6 * hcA
        for start in 0..<nA {
            if ink[start] == 0 || lab[start] != 0 { continue }
            var head = 0, tail = 0
            queue[tail] = start
            tail += 1
            lab[start] = 1
            var minX = aw, maxX = -1, minY = ah, maxY = -1
            while head < tail {
                let i = queue[head]
                head += 1
                let x = i % aw, y = i / aw
                if x < minX { minX = x }
                if x > maxX { maxX = x }
                if y < minY { minY = y }
                if y > maxY { maxY = y }
                for dy in -1...1 {
                    let yy = y + dy
                    if yy < 0 || yy >= ah { continue }
                    for dx in -1...1 {
                        let xx = x + dx
                        if xx < 0 || xx >= aw { continue }
                        let j = yy * aw + xx
                        if ink[j] != 0 && lab[j] == 0 {
                            lab[j] = 1
                            queue[tail] = j
                            tail += 1
                        }
                    }
                }
            }
            if Double(maxX - minX + 1) >= bigLim && Double(maxY - minY + 1) >= bigLim {
                for q in 0..<tail { big[queue[q]] = 1 }
            }
        }
        for i in 0..<nA { lab[i] = 0 }
        let d = max(1, JavaNum.wrap32(JavaNum.round(hcA * 0.6)))
        Retouch.dilate(&m, aw, ah, d, bb)
        var boxes = [PBox]()
        let edge = max(2, JavaNum.wrap32(JavaNum.round(0.012 * Double(max(aw, ah)))))
        var cluster = 0
        for start in 0..<nA {
            if m[start] == 0 || lab[start] != 0 { continue }
            var head = 0, tail = 0
            cluster += 1
            queue[tail] = start
            tail += 1
            lab[start] = cluster
            var minX = aw, maxX = -1, minY = ah, maxY = -1, cnt = 0
            var graphic = false
            while head < tail {
                let i = queue[head]
                head += 1
                let x = i % aw, y = i / aw
                if ink[i] != 0 {
                    cnt += 1
                    if big[i] != 0 { graphic = true }
                    if x < minX { minX = x }
                    if x > maxX { maxX = x }
                    if y < minY { minY = y }
                    if y > maxY { maxY = y }
                }
                if x > 0 && m[i - 1] != 0 && lab[i - 1] == 0 {
                    lab[i - 1] = cluster
                    queue[tail] = i - 1
                    tail += 1
                }
                if x + 1 < aw && m[i + 1] != 0 && lab[i + 1] == 0 {
                    lab[i + 1] = cluster
                    queue[tail] = i + 1
                    tail += 1
                }
                if y > 0 && m[i - aw] != 0 && lab[i - aw] == 0 {
                    lab[i - aw] = cluster
                    queue[tail] = i - aw
                    tail += 1
                }
                if y + 1 < ah && m[i + aw] != 0 && lab[i + aw] == 0 {
                    lab[i + aw] = cluster
                    queue[tail] = i + aw
                    tail += 1
                }
            }
            if maxX < 0 { continue }
            let bw = maxX - minX + 1, bh = maxY - minY + 1
            // quá nhỏ (đốm bẩn, dấu chấm / dấu thanh sót) thì bỏ; từ cỡ một ký tự trở lên mà bộ nhận dạng bỏ sót thì giữ
            // (kể cả ký tự hẹp như số 1: cao cỡ một chữ, đủ mực)
            if Double(max(bw, bh)) < 0.9 * hcA || cnt < 8 { continue }
            let tallGlyph = Double(bh) >= 0.9 * hcA && Double(bh) <= 2.5 * hcA && Double(bw) >= JavaNum.max(2.0, 0.18 * hcA)
                && Double(cnt) >= 0.12 * hcA * hcA
            if !tallGlyph && (Double(min(bw, bh)) < 0.45 * hcA || Double(bw) * Double(bh) < 0.6 * hcA * hcA) { continue }
            // vệt nằm sát mép ảnh: bóng mép giấy / mép bàn, vết bẩn của máy quét — dải mỏng, dài chạy dọc mép hoặc cụm nhỏ
            // (dưới 4 cỡ chữ) thì bỏ; hình lớn sát lề (con dấu, logo) thì giữ
            let atV = minX < edge || maxX >= aw - edge, atH = minY < edge || maxY >= ah - edge
            if (atV || atH) && (Double(min(bw, bh)) < 1.0 * hcA || Double(max(bw, bh)) < 4.0 * hcA) { continue }
            if atV && bh >= 4 * bw { continue }
            if atH && bw >= 4 * bh { continue }
            boxes.append(PBox(x0: minX, y0: minY, x1: maxX, y1: maxY, cnt: cnt, cluster: cluster, graphic: graphic))
        }
        // cụm chữ (không phải hình): nhận dạng lại; trong ô bảng thì không thành hình
        var nReread = 0
        var rr = [Bool](repeating: false, count: cluster + 1)
        var bi = boxes.count - 1
        while bi >= 0 {
            let b = boxes[bi]
            if b.graphic {
                bi -= 1
                continue
            }
            rr[b.cluster] = true
            nReread += 1
            let mx = Double((b.x0 + b.x1 + 1) * k) / 2.0, my = Double((b.y0 + b.y1 + 1) * k) / 2.0
            let nx = s.rx(mx, my), ny = s.ry(mx, my)
            var inTable = false
            for t in tables where cellOfPoint(t, nx, ny) >= 0 { inTable = true }
            if inTable { boxes.remove(at: bi) }
            bi -= 1
        }
        if let res = res, nReread > 0 {
            var reread = [UInt8](repeating: 0, count: nA)
            for i in 0..<nA where lab[i] > 0 && rr[lab[i]] { reread[i] = 1 }
            res.reread = reread
            res.rereadN = nReread
        }
        // nhiều quá (trang nhiễu): chỉ giữ các vùng lớn nhất
        JavaNum.stableSort(&boxes) { a, b in
            let sa = (a.x1 - a.x0 + 1) * (a.y1 - a.y0 + 1), sb = (b.x1 - b.x0 + 1) * (b.y1 - b.y0 + 1)
            if sa != sb { return sa > sb ? -1 : 1 }
            if a.y0 != b.y0 { return a.y0 < b.y0 ? -1 : 1 }
            return a.x0 < b.x0 ? -1 : (a.x0 > b.x0 ? 1 : 0)
        }
        if boxes.count > maxPictures { boxes.removeLast(boxes.count - maxPictures) }
        JavaNum.stableSort(&boxes) { a, b in
            if a.y0 != b.y0 { return a.y0 < b.y0 ? -1 : 1 }
            return a.x0 < b.x0 ? -1 : (a.x0 > b.x0 ? 1 : 0)
        }
        for b in boxes {
            let p = WordDoc.Pic()
            p.px0 = max(0, (b.x0 - 1) * k)
            p.py0 = max(0, (b.y0 - 1) * k)
            p.px1 = min(s.w, (b.x1 + 2) * k)
            p.py1 = min(s.h, (b.y1 + 2) * k)
            // vị trí trên trang: tâm vùng cắt sau khi khử nghiêng
            let mx = Double(p.px0 + p.px1) / 2.0, my = Double(p.py0 + p.py1) / 2.0
            let nx = s.rx(mx, my), ny = s.ry(mx, my)
            let pw = Double(p.px1 - p.px0) * g.scale, ph = Double(p.py1 - p.py0) * g.scale
            p.x = g.ox + nx * g.scale - pw / 2.0
            p.y = g.oy + ny * g.scale - ph / 2.0
            p.w = pw
            p.h = ph
            page.pics.append(p)
        }
    }

    /// Khung một vùng mực (điểm ảnh phân tích, hai đầu đều tính) + số điểm mực.
    private struct PBox {
        var x0: Int, y0: Int, x1: Int, y1: Int, cnt: Int
        /// Mã cụm (nhãn trên ảnh phân tích) và cờ "hình" (có nét liền lớn theo cả hai chiều).
        var cluster: Int, graphic: Bool
    }
}
