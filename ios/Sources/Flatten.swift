import Foundation

/// Bộ lọc "Làm phẳng" (port 1-1 từ Flatten.java; chỉ dùng Foundation nên kiểm thử được trên Linux) cho trang giấy
/// mấp mô / gấp nếp / nhàu:
/// 1. gỡ ngón tay giữ giấy (Retouch.removeFingers);
/// 2. làm thẳng: trên một bản sao đã làm sạch (chỉ còn nét mực: chữ, bảng biểu, chữ ký, con dấu — bóng mờ nếp gấp, mặt
///    giấy nhàu, vết vân tay, nền giấy thành trắng; đường kẻ bảng nhận dạng theo lưới), dò dòng chữ và đường kẻ bảng bị
///    uốn lượn, khớp một trường dịch chuyển trơn (bình phương tối thiểu trên lưới, năng lượng uốn nhỏ) rồi nắn lại ẢNH GỐC
///    để dòng chữ / đường kẻ thẳng. Trang chụp xoay ngang (dòng chữ chạy dọc) được nhận ra tự động.
/// 3. làm rõ trên ảnh đã nắn theo cách của "Thần kỳ" (nền trắng, chữ đậm, giữ mọi nét — kể cả nét nhạt, dấu thanh,
///    đường kẻ mảnh, chữ in mờ đều, chữ bút chì) rồi chỉ xoá những gì NHẬN RA là vết bẩn (dirtBlocks): vệt nếp gấp / dòng
///    kẻ in sẵn của giấy vở (vạch nhạt, mảnh, thẳng, chạy tới mép ảnh hoặc chéo), mạng vệt của giấy nhàu, bóng đổ, vân
///    tay, và "nút" chỗ hai vệt cắt nhau (dropKnots); chỗ vệt nếp gấp chạy qua chữ thì chia bóng của nó khỏi ảnh (unshade)
///    — vệt mất, nét mực còn nguyên. Các bản trước chỉ giữ những gì nhận ra là nét mực (mọi thứ ngoài
///    mặt nạ giữ thành trắng): chữ in mờ đều / chữ bút chì — không có lõi nét đậm — mất cả đoạn, gạch chân mảnh của biểu
///    mẫu trên trang gợn sóng bị coi là vệt nếp gấp.
///
/// Kích thước ảnh giữ nguyên. CI so từng điểm ảnh với bản Java nên mọi phép tính giữ đúng kiểu (Float = float,
/// Double = double, Int = int/long) và đúng thứ tự như bản Java; ép số thực -> số nguyên theo quy tắc của Java
/// (javaInt, floorI: NaN -> 0, tràn -> giá trị biên) thay vì Int(x) (dừng chương trình với NaN / vô cực).
/// Điểm ảnh RGBA 8 bit (con trỏ + bytesPerRow); các mảng phụ (độ sáng, cờ, mặt nạ) dài w*h, không đệm hàng.
enum Flatten {
    /// Trường dịch chuyển trơn: điểm ảnh ra (u, v) lấy màu tại (u + dx, v + dy) của ảnh vào (nội suy song tuyến tính).
    final class Field {
        var gw = 0, gh = 0
        /// Nút (i, j) nằm ở (ox + i * step, ox + j * step) trên ảnh.
        var step: Float = 0, ox: Float = 0
        var dx = [Float](), dy = [Float]()
        /// Chẩn đoán: số dòng chữ, đường kẻ ngang, đường kẻ dọc được dùng; dịch chuyển lớn nhất (điểm ảnh); trang xoay ngang.
        var lines = 0, hrules = 0, vrules = 0
        var maxShift: Float = 0
        var rotated = false
    }

    // MARK: ngưỡng làm sạch (độ sáng chia cho nền giấy, lượng tử 0..255 ứng với 0..1)

    /// Lõi nét chữ nhạt: tối hơn 0,70 lần nền giấy và thuộc một cụm gọn cỡ chữ (ảnh chụp mờ, bản photo nhạt); trang chữ
    /// nhạt nâng tới 0,76 theo độ đậm phổ biến của tâm nét + 0,17.
    static let seedQ = 179, seedMaxQ = 194, seedOffsetQ = 43
    /// Lõi nét đậm: tối hơn 0,52 lần nền giấy (trang chữ nhạt tới 0,62) — luôn được giữ.
    static let darkQ = 133, darkMaxQ = 158, darkOffsetQ = 15
    /// Chỉ xét tâm nét tối hơn 0,62 khi đo độ đậm phổ biến của chữ trên trang.
    static let modeLimitQ = 158
    /// Điểm hơi tối chỉ được giữ khi nối với lõi nét: tối hơn 0,80 (phần nhạt của nét chữ mờ) — lan tới được từ lõi trong
    /// phạm vi cỡ chữ; tối hơn 0,86 (viền khử răng cưa) — chỉ sát điểm đã giữ. Vệt nếp gấp nhạt không lan theo được.
    static let growQ = 204, weakQ = 219
    /// Mực màu (con dấu, bút xanh) là nội dung.
    static let seedChroma: Float = 0.20, weakChroma: Float = 0.12
    /// Ảnh nhỏ (ảnh thu nhỏ của bảng lọc, cạnh dài < 600): nét chữ chỉ còn vài điểm ảnh — mọi điểm tối hơn growQ là lõi.
    static let smallL = 600
    /// Chữ nhỏ (ảnh chụp / ảnh nhập độ phân giải thấp, cỡ chữ <= fineHcLo điểm ảnh): nét chữ chỉ 1-2 điểm ảnh nên dấu
    /// thanh, chấm chữ i, dấu câu nhạt hẳn đi và tách khỏi thân chữ. Cụm nhỏ gọn (<= fineDim cỡ chữ) tối hơn ngưỡng
    /// nâng dần từ ngưỡng lõi nhạt tới growQ, nằm trong fineNear cỡ chữ quanh lõi đậm, cũng là lõi. Giảm dần, hết hẳn ở
    /// cỡ chữ fineHcHi (trang lớn không đổi).
    static let fineHcLo: Float = 10, fineHcHi: Float = 15, fineDim: Float = 1.5, fineNear: Float = 0.6
    static let toneBP: Float = 0.20, toneWP: Float = 0.86
    /// Vùng quanh chữ (bội số cỡ chữ, ngang / dọc quanh ô có lõi nét chữ) giữ nguyên tông "Thần kỳ" dù bước làm sạch coi là
    /// nền và dù nằm trong ô vết bẩn: dấu thanh / dấu mũ tách khỏi thân chữ, phần nhạt của nét chữ mờ, khúc đường kẻ sát
    /// chữ. Ngoài vùng này, điểm bước làm sạch không giữ cũng giữ tông đó, trừ khi thuộc ô vết bẩn nhận ra được (vệt nếp
    /// gấp, vân tay, bóng mờ, dòng kẻ in sẵn của giấy vở — dirtBlocks) thì thành trắng.
    static let zoneX: Float = 0.4, zoneY: Float = 0.7
    /// Mặt nạ "mực lỏng" (tối hơn 0,90) để tìm đường kẻ bảng mảnh / nhạt.
    static let looseQ = 230
    /// Điểm thuộc đường kẻ bảng (lưới) tối hơn 0,95 được giữ; bảng kẻ nhạt được làm đậm: v' = 1 - g * (1 - v), g từ 1
    /// (độ đậm trung vị của các đường kẻ tối hơn 0,55) tăng dần tới ruleGain (nhạt hơn 0,78) — bảng in rõ không làm đậm
    /// thêm (tránh đường kẻ lốm đốm).
    static let protectQ = 242
    static let ruleGain: Float = 2.5
    static let gainLoQ = 140, gainHiQ = 200
    /// Đường kẻ nhạt hơn trung vị các đường kẻ của bảng quá 0,12 (vệt nếp gấp vắt qua bảng) không thuộc lưới.
    static let ruleDarkSpreadQ = 31
    /// Đường kẻ (trên ảnh đã nắn) thò ra ngoài phạm vi giao điểm của lưới quá số cỡ chữ này là vệt nếp gấp.
    static let overhang: Float = 3

    // MARK: tham số làm thẳng

    /// Cạnh dài của ảnh phân tích (điểm ảnh): khối k x k với k = làm tròn(cạnh dài / analysisLong). 1170 để trang cỡ ảnh kết
    /// quả thật (A4 300 dpi: 3508) được phân tích ở 1169 như cỡ đã hiệu chỉnh (1000 - 1400); với 1000 thì k = 4, ảnh phân tích
    /// chỉ còn 877: trang biểu mẫu gợn sóng không nắn thẳng hết, trang phẳng bị nắn lệch.
    static let analysisLong = 1170
    /// Dịch chuyển lớn nhất dưới mức này (phần của cạnh dài; 0,6 milimét trên giấy A4) là sai số đo dòng chữ của một trang
    /// phẳng, không phải giấy cong: không nắn, ảnh giữ nguyên từng điểm.
    static let minShift = 0.002
    /// Ảnh phân tích nhỏ hơn (ảnh thu nhỏ của bảng lọc): chỉ làm sạch, không nắn.
    static let minAnalysis = 240
    /// Số khoảng lưới theo cạnh dài.
    static let gridCells = 36
    /// Trọng số năng lượng uốn, kéo căng và độ lớn của trường (so với trọng số 1 của mỗi mẫu dòng chữ).
    static let lambdaBend = 0.5, lambdaStretch = 0.05, mu = 0.002
    /// Sai số trung bình (điểm ảnh phân tích) tối thiểu để loại cả một đường không làm thẳng nhất quán được.
    static let lineLim: Float = 1.5
    static let cgIters = 400

    /// Toàn bộ bộ lọc (dewarp = true: gồm cả bước nắn thẳng). Trả về trường dịch chuyển đã dùng (nil nếu không nắn).
    /// dewarp = false: chỉ gỡ ngón tay + làm rõ, giữ nguyên hình học (màn hình "Xóa thông minh": nét xoá được vẽ trên ảnh
    /// chưa nắn và áp trước bộ lọc, nên ảnh xem trước ở đó không được dời điểm ảnh).
    @discardableResult
    static func apply(_ px: UnsafeMutablePointer<UInt8>, _ w: Int, _ h: Int, _ bpr: Int, dewarp: Bool = true) -> Field? {
        if w < 16 || h < 16 { return nil }
        Retouch.removeFingers(px, w, h, bpr)
        let pr = prepare(px, w, h, bpr, keepMask: true, dewarp: dewarp)
        var keep = pr.keep
        if let f = pr.field { remap(px, w, h, bpr, f, &keep) }
        enhance(px, w, h, bpr, &keep, pr.field != nil ? nil : pr.an)
        return pr.field
    }

    /// Chỉ nắn thẳng (gỡ ngón tay + nắn), không làm rõ: dùng khi "Làm phẳng" được kết hợp với bộ lọc màu khác (Thần kỳ,
    /// Đen trắng...) — bộ lọc đó lo phần làm rõ trên ảnh đã nắn. Trả về trường đã dùng (nil nếu không nắn).
    @discardableResult
    static func dewarp(_ px: UnsafeMutablePointer<UInt8>, _ w: Int, _ h: Int, _ bpr: Int) -> Field? {
        if w < 16 || h < 16 { return nil }
        Retouch.removeFingers(px, w, h, bpr)
        guard let f = prepare(px, w, h, bpr, keepMask: false, dewarp: true).field else { return nil }
        remap(px, w, h, bpr, f)
        return f
    }

    /// Ngưỡng làm sạch (tq, dq) theo độ đậm phổ biến của chữ trên trang.
    static func thresholds(_ lq: [UInt8], _ w: Int, _ h: Int) -> (Int, Int) {
        return thresholds(inkMode(lq, w, h))
    }

    /// mode: độ đậm phổ biến của tâm nét chữ (inkMode; -1 = trang không đủ chữ).
    static func thresholds(_ mode: Int) -> (Int, Int) {
        var tq = seedQ, dq = darkQ
        if mode >= 0 {
            tq = max(seedQ, min(seedMaxQ, mode + seedOffsetQ))
            dq = max(darkQ, min(darkMaxQ, mode + darkOffsetQ))
        }
        return (tq, dq)
    }

    /// Kết quả bước chuẩn bị (trên hình học gốc): mặt nạ điểm cần giữ + trường nắn + phân tích (cỡ chữ, lưới bảng).
    final class Prep {
        var keep = [UInt8]()
        var field: Field? = nil
        var an = Analysis()
    }

    /// Làm sạch một bản sao (chỉ còn nét mực — vệt nếp gấp, vân tay, bóng mờ, dòng kẻ in sẵn thành trắng; quyết định trên
    /// hình học gốc, nơi vệt nếp gấp còn là vạch thẳng) rồi:
    /// keepMask: mặt nạ giữ — mức 2 = điểm bản sao còn giữ (nét mực), mức 1 = vùng quanh chữ (zoneX / zoneY — dấu thanh,
    /// nét nhạt, khúc đường kẻ sát chữ mà bước làm sạch bỏ), 0 = còn lại;
    /// dewarp: dò dòng chữ, đường kẻ bảng trên bản sao và khớp trường nắn (nil nếu không đủ dữ liệu / trang đã phẳng).
    static func prepare(_ px: UnsafeMutablePointer<UInt8>, _ w: Int, _ h: Int, _ bpr: Int, keepMask: Bool, dewarp: Bool) -> Prep {
        let pr = Prep()
        let n = w * h
        let rowBytes = w * 4
        let cp = UnsafeMutablePointer<UInt8>.allocate(capacity: rowBytes * h)
        defer { cp.deallocate() }
        for y in 0..<h { memcpy(cp + y * rowBytes, px + y * bpr, rowBytes) }
        let d = cleanBlock(w, h)
        let bw = (w + d - 1) / d, bh = (h + d - 1) / d
        var txt = keepMask ? [UInt8](repeating: 0, count: bw * bh) : [UInt8]()
        let an: Analysis
        do {
            // lq, cls chỉ dùng tới hết bước làm sạch (giải phóng sớm như bản Java)
            let bg = Enhancer.backgroundFine(cp, w, h, rowBytes, nil)
            var lq = [UInt8](repeating: 0, count: n)
            var cls = [UInt8](repeating: 0, count: n)
            normalize(cp, w, h, rowBytes, bg, &lq, &cls)
            let t = thresholds(lq, w, h)
            an = analyze(lq, w, h, t.0)
            clean(cp, w, h, rowBytes, bg, lq, &cls, t.0, t.1, an, &txt)
        }
        Retouch.cleanEdges(cp, w, h, rowBytes)
        if keepMask {
            let hcFull: Float = an.hc > 0 ? an.hc * Float(an.k) : Float(max(w, h)) / 90
            let zone = dilateXY(txt, bw, bh, max(1, Int((zoneX * hcFull / Float(d)).rounded())),
                                max(1, Int((zoneY * hcFull / Float(d)).rounded())))
            var keep = [UInt8](repeating: 0, count: n)
            for y in 0..<h {
                let off = y * w, boff = (y / d) * bw
                let row = cp + y * rowBytes
                for x in 0..<w {
                    let p = row + x * 4
                    if !(p[0] == 255 && p[1] == 255 && p[2] == 255 && p[3] == 255) {
                        keep[off + x] = 2
                    } else if zone[boff + x / d] != 0 {
                        keep[off + x] = 1
                    }
                }
            }
            txt = []
            pr.keep = keep
        }
        if dewarp && an.hc > 0 { pr.field = estimate(cp, w, h, rowBytes, an) }
        pr.an = an
        return pr
    }

    /// Làm rõ theo cách của "Thần kỳ" (chuẩn hoá theo nền giấy, đường cong tông tách mực / giấy, giữ màu mực thật, làm
    /// nét): điểm trong mặt nạ giữ giữ tông đó — nét chữ (kể cả nét nhạt, dấu thanh) không bị bỏ; điểm ngoài mặt nạ cũng
    /// giữ tông đó (chữ in mờ đều, chữ bút chì, gạch chân mảnh), chỉ điểm thuộc ô vết bẩn nhận ra được (dirtBlocks) thành
    /// trắng. Đường kẻ bảng (lưới) luôn được giữ và làm đậm như bản trước (bảng kẻ nhạt / mảnh vẫn rõ). anIn: phân tích trên
    /// cùng hình học (ảnh chưa nắn); nil = ảnh đã nắn — phân tích lại: đường kẻ giờ đã thẳng được nhận lại thành lưới và
    /// giữ trọn (trang chụp nghiêng / cong: trên ảnh gốc đường kẻ chéo không thành lưới, bước làm sạch chỉ giữ khúc sát
    /// chữ — nét đứt).
    static func enhance(_ px: UnsafeMutablePointer<UInt8>, _ w: Int, _ h: Int, _ bpr: Int, _ keep: inout [UInt8],
                        _ anIn: Analysis?) {
        let n = w * h
        let bg = Enhancer.backgroundFine(px, w, h, bpr, nil)
        var ruleV = [UInt8]()
        // ô vết bẩn ngoài mặt nạ giữ (rỗng = không có)
        var dirt = [UInt8]()
        let d = cleanBlock(w, h)
        let dbw = (w + d - 1) / d
        do {
            var lq = [UInt8](repeating: 0, count: n)
            var cls = [UInt8](repeating: 0, count: n)
            normalize(px, w, h, bpr, bg, &lq, &cls)
            let mode = inkMode(lq, w, h)
            let tq = thresholds(mode).0
            // vệt nếp gấp đậm vắt ngang bảng cũng thẳng ra sau khi nắn, trông như đường kẻ — nhưng nó chạy tiếp ra ngoài
            // bảng tới mép giấy, đường kẻ thật dừng ở viền bảng: bỏ đường thò quá xa ra ngoài lưới (overhang)
            let an = anIn ?? analyze(lq, w, h, tq, overhang: true)
            // đường kẻ bảng: độ xám sau khi làm đậm (bảng LUT cũ), 0 = không phải đường kẻ
            let lutScale = 1024, lutN = 2048
            var lut = [Int](repeating: 0, count: lutN)
            let inv: Float = 1 / (toneWP - toneBP)
            for i in 0..<lutN {
                let v = Float(i) / Float(lutScale)
                let t = (v - toneBP) * inv
                if t <= 0 {
                    lut[i] = 0
                } else if t >= 1 {
                    lut[i] = 255
                } else {
                    lut[i] = javaInt(t * t.squareRoot() * 255 + 0.5)
                }
            }
            let k = an.k, aw = an.aw, ah = an.ah
            let hasR = an.rule != nil, hasR2 = an.rule2 != nil
            if hasR || hasR2 {
                let rule = an.rule ?? [], rule2 = an.rule2 ?? [], ruleC = an.ruleC ?? []
                let hasC = an.ruleC != nil
                ruleV = [UInt8](repeating: 0, count: n)
                var rowR = [Float](repeating: 1, count: w)
                var rowG = [Float](repeating: 1, count: w)
                var rowB = [Float](repeating: 1, count: w)
                for y in 0..<h {
                    let ay = y / k
                    if ay >= ah { break }
                    let off = y * w, roff = ay * aw
                    var rowRule = false
                    var xs = 0
                    while xs < w && !rowRule {
                        let ax = xs / k
                        if ax >= aw { break }
                        rowRule = (hasR && rule[roff + ax] != 0) || (hasR2 && rule2[roff + ax] != 0)
                            || (hasC && ruleC[roff + ax] != 0)
                        xs += 1
                    }
                    if !rowRule { continue }
                    bg.row(y, &rowR, &rowG, &rowB)
                    let row = px + y * bpr
                    for x in 0..<w {
                        let ax = x / k
                        if ax >= aw { break }
                        let i = off + x
                        let m1 = hasR && rule[roff + ax] != 0, m2 = hasR2 && rule2[roff + ax] != 0
                        let rk = ruleKind(lq, cls, w, h, x, y, m1, m2, an, tq)
                        if rk == 0 {
                            // khúc nhạt của một đường kẻ thuộc lưới (bảng in mờ dần về một phía, ánh sáng không đều): không
                            // đủ đậm để làm đậm như đường kẻ, nhưng vẫn giữ theo tông Thần kỳ — không thành nét đứt. Chỉ
                            // trong dải quanh đường tâm: vệt nếp gấp nhạt dính vào đường kẻ (cùng thành phần liên thông)
                            // không được giữ theo
                            if keep[i] != 2 && Int(lq[i]) < weakQ && (cls[i] & 1) == 0 && hasC && ruleC[roff + ax] != 0 {
                                keep[i] = 2
                            }
                            continue
                        }
                        let p = row + x * 4
                        let r = Float(p[0]) / rowR[x]
                        let g = Float(p[1]) / rowG[x]
                        let b = Float(p[2]) / rowB[x]
                        let lum = 0.299 * r + 0.587 * g + 0.114 * b
                        let gn = rk == 2 ? an.ruleGain2 : an.ruleGain
                        let v = lut[idx(1 - gn * (1 - lum), lutScale, lutN)]
                        ruleV[i] = UInt8(truncatingIfNeeded: v == 255 ? 254 : v)
                        keep[i] = 2
                    }
                }
            }
            // ngoài mặt nạ giữ: giữ tông Thần kỳ (chữ in mờ đều, chữ bút chì — không có lõi nét nên không có vùng giữ — vẫn
            // còn như ở bộ lọc Thần kỳ); chỉ vết bẩn nhận ra được mới thành trắng
            let hcFull: Float = an.hc > 0 ? an.hc * Float(an.k) : Float(max(w, h)) / 90
            var sh = [[UInt8]](repeating: [], count: 2)
            if let db = dirtBlocks(lq, keep, w, h, d, hcFull, &sh) {
                dirt = db
                dropKnots(&keep, &dirt, ruleV, lq, cls, (mode >= 0 ? mode : knotModeQ) + knotOffsetQ, w, h, d, hcFull)
                unshade(px, w, h, bpr, sh[0], sh[1])
            }
        }
        Enhancer.tonePro(px, w, h, bpr, bg, Enhancer.proBP, Enhancer.proWP, Enhancer.proGamma)
        let hasV = !ruleV.isEmpty
        let hasD = !dirt.isEmpty
        for y in 0..<h {
            let row = px + y * bpr
            let off = y * w, boff = (y / d) * dbw
            for x in 0..<w {
                let i = off + x
                let p = row + x * 4
                if keep[i] == 0 {
                    if hasD && dirt[boff + x / d] != 0 {
                        p[0] = 255; p[1] = 255; p[2] = 255; p[3] = 255
                    }
                } else if hasV && ruleV[i] != 0 {
                    // tối hơn trong hai cách (tông Thần kỳ / đường kẻ làm đậm), giữ màu nếu tông Thần kỳ đã tối hơn
                    let v = Int(ruleV[i])
                    if v < (Int(p[0]) * 299 + Int(p[1]) * 587 + Int(p[2]) * 114) / 1000 {
                        let u = UInt8(truncatingIfNeeded: v)
                        p[0] = u; p[1] = u; p[2] = u; p[3] = 255
                    }
                }
            }
        }
        Retouch.sharpen(px, w, h, bpr, Enhancer.proSharpen)
        Retouch.cleanEdges(px, w, h, bpr)
    }

    // MARK: vết bẩn ngoài mặt nạ giữ

    /// Vết bẩn ngoài mặt nạ giữ (bội số cỡ chữ). Xét các cụm điểm hơi tối ngoài mặt nạ giữ (thành phần liên thông của các ô
    /// có điểm tối hơn looseQ, bỏ quầng mờ sát nét mực):
    /// - VẠCH: khúc vạch mảnh, thẳng (cả cụm, hoặc phần của cụm nằm trong một ô vuông cạnh dirtCell: dài quá dirtLine, độ
    ///   lệch chuẩn theo hướng hẹp không quá dirtThin) là vệt nếp gấp / dòng kẻ in sẵn của giấy vở khi kéo dài theo đúng
    ///   hướng của nó — qua chữ, đường kẻ, các mẩu vạch khác, không đứt quãng giấy trắng quá dirtGap — thì chạy tới MÉP ẢNH và
    ///   ở quãng cuối sát mép vẫn còn thấy chính vạch đó; hoặc khi nó dài quá dirtSkewLen mà chéo so với hai trục của trang
    ///   (xem dirtSkew). Gạch chân biểu mẫu, đường kẻ rời, nét gạch của chữ nằm theo dòng chữ và dừng giữa trang nên là nội
    ///   dung — kể cả khi có vệt nếp gấp cắt ngang qua. Đường kéo dài được khớp lại liên tục theo các điểm của vạch gặp trên
    ///   đường đi nên bám được vạch qua cả trang; dải quanh nó (rộng bằng vạch) thành vết bẩn ở những chỗ hai bên dải là
    ///   giấy trắng, nét mực hoặc vạch khác — mẩu vệt nếp gấp trong ô bảng, giữa các chữ, chỗ hai vệt cắt nhau; chỗ vạch đi
    ///   qua một cụm nhạt khác (chữ in mờ, chữ bút chì, gạch chân) thì để nguyên.
    /// - MẢNG: cụm trải rộng theo cả hai chiều quá dirtBig (mạng vệt nếp gấp của giấy nhàu, bóng đổ, vân tay), dài quá
    ///   dirtLong mà không thẳng mảnh (vệt nếp gấp cong), hoặc là dải chéo dài (dirtElong) là vết bẩn — trừ những phần của
    ///   nó mà khi bỏ các vạch đã nhận ra thì còn lại là cụm gọn cỡ chữ (chữ in mờ / chữ bút chì dính vào vệt nếp gấp) hoặc
    ///   là vạch mảnh nằm ngang / dọc không chạy tới mép (gạch chân nối liền với vệt nếp gấp — xem dirtKeepPct).
    ///
    /// Cụm gọn cỡ chữ / từ (không quá dirtLine) luôn là nội dung: chữ cao ~1 cỡ chữ có độ lệch chuẩn theo chiều cao ~0,29
    /// cỡ chữ.
    static let dirtBig: Float = 5, dirtLong: Float = 12, dirtLine: Float = 1.6, dirtThin: Float = 0.15, dirtGap: Float = 1,
               dirtCell: Float = 3
    /// Khúc vạch mảnh dài quá dirtSkewLen cỡ chữ mà CHÉO so với hai trục của trang (độ dốc theo trục chính lớn hơn
    /// dirtSkew ~ 10 độ) là vệt nếp gấp dù không chạy tới mép (vệt của giấy nhàu dừng ở chỗ giao với vệt khác): gạch chân,
    /// đường kẻ, nét gạch của nội dung nằm ngang / dọc theo dòng chữ.
    static let dirtSkew: Float = 0.18, dirtSkewLen: Float = 2.5
    /// Dải chéo (như trên) không mảnh nhưng dài gấp >= 4 lần bề ngang (tỷ số trị riêng >= dirtElong) cũng là vệt nếp gấp —
    /// vệt kèm bóng một phía; cụm chữ in mờ / chữ bút chì nằm theo dòng chữ nên không chéo.
    static let dirtElong = 16.0
    /// Nửa bề rộng dải vết bẩn quanh một vạch = dirtHalf lần độ lệch chuẩn theo hướng hẹp của khúc vạch (vạch rộng đều W có
    /// độ lệch chuẩn W / căn 12), không nhỏ hơn dải dò; hai bên dải, trong dirtSide điểm ảnh, phải không còn điểm nhạt nào
    /// khác (tối hơn weakQ — còn thấy sau khi làm rõ) thì chỗ đó của dải mới thành vết bẩn.
    static let dirtHalf = 1.73
    static let dirtSide = 2
    /// Đường kéo dài của một vạch được khớp lại theo các điểm của vạch gặp trên đường đi, điểm cũ nhẹ dần (hệ số
    /// 1 - 1 / (dirtMem cỡ chữ) mỗi bước có điểm mới): bám được vệt nếp gấp hơi cong / gãy khúc ở chỗ giao với nếp khác.
    static let dirtMem = 4.0
    /// Phần còn lại của một mảng (sau khi bỏ các vạch đã nhận ra) vẫn là nội dung khi ít nhất dirtKeepPct % số ô của nó nằm
    /// trong các ô vuông chứa một khúc vạch mảnh KHÔNG phải vệt nếp gấp (không chạy tới mép, không chéo): gạch chân biểu
    /// mẫu / đường kẻ rời nối liền với vệt nếp gấp cắt qua nó (chỗ cắt không đủ đậm để thành "nút" tách hai bên), kể cả khi
    /// còn hơi uốn lượn vì trang chưa nắn hết.
    static let dirtKeepPct = 60

    /// (int) Math.floor(x) của Java cho số thực kép: NaN -> 0, ngoài khoảng int -> giá trị biên.
    @inline(__always) private static func floorD(_ v: Double) -> Int {
        let f = v.rounded(.down)
        if f.isNaN { return 0 }
        if f >= 2147483647 { return 2147483647 }
        if f <= -2147483648 { return -2147483648 }
        return Int(f)
    }

    /// Vết bẩn ngoài nội dung, trên lưới ô d x d (xem dirt*): thành phần liên thông (8 hướng) của các ô có điểm hơi tối (tối
    /// hơn looseQ) nằm ngoài mặt nạ giữ (keep = 0). Trả về mảng ô (khác 0 = vết bẩn; 3 = nằm trên hai dải vết bẩn cắt nhau
    /// — xem dropKnots), nil nếu không có. Ghi bóng của các vệt nếp gấp vào sh ([0] vệt dọc, [1] vệt ngang, cấp phát khi có
    /// vệt — xem shade*).
    static func dirtBlocks(_ lq: [UInt8], _ keep: [UInt8], _ w: Int, _ h: Int, _ d: Int, _ hcFull: Float,
                           _ sh: inout [[UInt8]]) -> [UInt8]? {
        let bw = (w + d - 1) / d, bh = (h + d - 1) / d, nb = bw * bh
        var blk = [UInt8](repeating: 0, count: nb)
        var any = false
        for y in 0..<h {
            let off = y * w, boff = (y / d) * bw
            for x in 0..<w {
                let i = off + x
                if Int(lq[i]) >= looseQ || keep[i] != 0 { continue }
                // viền mờ sát nét mực (quầng khử răng cưa quanh đường kẻ bảng, nét chữ) không tính: nó nối mẩu vệt nếp gấp
                // trong ô bảng với khung ô thành một cụm không còn dạng vạch
                if halo(keep, w, h, x, y) { continue }
                blk[boff + x / d] = 1
                any = true
            }
        }
        if !any { return nil }
        // out: 1 = vết bẩn, 2 = nằm trên đường kéo dài của một vạch (chờ xét hai bên dải)
        var out = [UInt8](repeating: 0, count: nb)
        // hướng của dải vết bẩn đầu tiên phủ ô (xem dirCode); dirCrossed = ô nằm trên hai dải cắt nhau
        var dirA = [UInt8](repeating: 0, count: nb)
        var seen = [UInt8](repeating: 0, count: nb)
        var queue = [Int](repeating: 0, count: nb)
        let thinF = Double(dirtThin * hcFull)
        let thin2 = thinF * thinF
        // khúc vạch mảnh chờ xét: ci = {ngang (1) / dọc (0), vị trí đầu + số ô của thành phần trong queue, ô vuông chứa
        // khúc (-1 = cả thành phần), đầu + cuối theo trục chính (điểm ảnh)}; cq = {n, Σx, Σy, Σx², Σy², Σxy} của các ô thuộc
        // khúc, toạ độ điểm ảnh NHÂN ĐÔI (tâm ô d x d là số nguyên). Các ô của mọi thành phần nằm nối tiếp nhau trong
        // queue; các khúc của cùng một thành phần nằm liền nhau.
        var nc = 0
        var ci = [Int](repeating: 0, count: 6 * 64)
        var cq = [Int](repeating: 0, count: 6 * 64)
        // mảng: {vị trí đầu, số ô trong queue, khúc đầu, sau khúc cuối}
        var nbig = 0, maxBig = 0
        var big = [Int](repeating: 0, count: 4 * 16)
        var base = 0
        // thống kê theo ô vuông cạnh cz (ô lưới) của thành phần đang xét
        let cz = max(2, Int((dirtCell * hcFull / Float(d)).rounded()))
        let cgw = bw / cz + 1, cgh = bh / cz + 1, ncell = cgw * cgh
        var stamp = [Int](repeating: 0, count: ncell), cn = [Int](repeating: 0, count: ncell)
        var cx0 = [Int](repeating: 0, count: ncell), cx1 = [Int](repeating: 0, count: ncell)
        var cy0 = [Int](repeating: 0, count: ncell), cy1 = [Int](repeating: 0, count: ncell)
        var touched = [Int](repeating: 0, count: ncell), cmark = [Int](repeating: 0, count: ncell)
        var csx = [Int](repeating: 0, count: ncell), csy = [Int](repeating: 0, count: ncell)
        var csxx = [Int](repeating: 0, count: ncell), csyy = [Int](repeating: 0, count: ncell)
        var csxy = [Int](repeating: 0, count: ncell)
        var comp = 0
        for start in 0..<nb {
            if blk[start] == 0 || seen[start] != 0 { continue }
            comp += 1
            var head = base, tail = base
            queue[tail] = start
            tail += 1
            seen[start] = 1
            var minX = bw, maxX = -1, minY = bh, maxY = -1
            var sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0
            while head < tail {
                let i = queue[head]
                head += 1
                let x = i % bw, y = i / bw
                if x < minX { minX = x }
                if x > maxX { maxX = x }
                if y < minY { minY = y }
                if y > maxY { maxY = y }
                sx += x
                sy += y
                sxx += x * x
                syy += y * y
                sxy += x * y
                for dy in -1...1 {
                    let yy = y + dy
                    if yy < 0 || yy >= bh { continue }
                    for dx in -1...1 {
                        let xx = x + dx
                        if xx < 0 || xx >= bw { continue }
                        let j = yy * bw + xx
                        if blk[j] != 0 && seen[j] == 0 {
                            seen[j] = 1
                            queue[tail] = j
                            tail += 1
                        }
                    }
                }
            }
            let first = base, cnt = tail - base
            base = tail
            let cw = (maxX - minX + 1) * d, ch = (maxY - minY + 1) * d
            let ext = max(cw, ch), nar = min(cw, ch)
            if Float(ext) <= dirtLine * hcFull { continue }
            var isBig = Float(nar) > dirtBig * hcFull
            if !isBig {
                // cả thành phần là một vạch thẳng mảnh?
                let nq = Double(cnt)
                let mx = Double(sx) / nq, my = Double(sy) / nq
                let cxx = Double(sxx) / nq - mx * mx, cyy = Double(syy) / nq - my * my, cxy = Double(sxy) / nq - mx * my
                let tr = cxx + cyy, det = cxx * cyy - cxy * cxy
                let disc = max(0.0, tr * tr * 0.25 - det).squareRoot()
                let l1 = tr * 0.5 + disc, l2 = max(tr * 0.5 - disc, 0.0833)
                let horiz = cw >= ch
                let den = horiz ? l1 - cyy : l1 - cxx
                if l2 * Double(d) * Double(d) <= thin2 && den > 1e-9 {
                    if nc * 6 == ci.count {
                        ci.append(contentsOf: [Int](repeating: 0, count: nc * 6))
                        cq.append(contentsOf: [Int](repeating: 0, count: nc * 6))
                    }
                    ci[nc * 6] = horiz ? 1 : 0
                    ci[nc * 6 + 1] = first
                    ci[nc * 6 + 2] = cnt
                    ci[nc * 6 + 3] = -1
                    ci[nc * 6 + 4] = (horiz ? minX : minY) * d
                    ci[nc * 6 + 5] = min((horiz ? w : h) - 1, (horiz ? maxX : maxY) * d + d - 1)
                    pieceSums(&cq, nc * 6, d, cnt, sx, sy, sxx, syy, sxy)
                    nc += 1
                    continue
                }
                let sl = den > 1e-9 ? cxy / den : 0.0
                isBig = Float(ext) > dirtLong * hcFull
                    || ((sl > Double(dirtSkew) || sl < -Double(dirtSkew)) && Float(ext) > dirtSkewLen * hcFull
                        && l1 >= dirtElong * l2)
            }
            var bigAt = -1
            if isBig {
                if nbig * 4 == big.count { big.append(contentsOf: [Int](repeating: 0, count: nbig * 4)) }
                big[nbig * 4] = first
                big[nbig * 4 + 1] = cnt
                big[nbig * 4 + 2] = nc
                bigAt = nbig
                nbig += 1
                if cnt > maxBig { maxBig = cnt }
            }
            // thành phần không thẳng mảnh (hai vệt nếp gấp cắt nhau, vệt dính mẩu khác, vệt dính chữ in mờ, mạng vệt của
            // giấy nhàu): xét từng khúc trong ô vuông cạnh cz
            var nt = 0
            for q in first..<tail {
                let i = queue[q]
                let x = i % bw, y = i / bw
                let c = (y / cz) * cgw + x / cz
                if stamp[c] != comp {
                    stamp[c] = comp
                    cn[c] = 0
                    csx[c] = 0
                    csy[c] = 0
                    csxx[c] = 0
                    csyy[c] = 0
                    csxy[c] = 0
                    cx0[c] = x
                    cx1[c] = x
                    cy0[c] = y
                    cy1[c] = y
                    touched[nt] = c
                    nt += 1
                }
                cn[c] += 1
                csx[c] += x
                csy[c] += y
                csxx[c] += x * x
                csyy[c] += y * y
                csxy[c] += x * y
                if x < cx0[c] { cx0[c] = x }
                if x > cx1[c] { cx1[c] = x }
                if y < cy0[c] { cy0[c] = y }
                if y > cy1[c] { cy1[c] = y }
            }
            var mark = false
            for t in 0..<nt {
                let c = touched[t]
                let pw = (cx1[c] - cx0[c] + 1) * d, ph = (cy1[c] - cy0[c] + 1) * d
                if Float(max(pw, ph)) <= dirtLine * hcFull { continue }
                let nq = Double(cn[c])
                let mx = Double(csx[c]) / nq, my = Double(csy[c]) / nq
                let cxx = Double(csxx[c]) / nq - mx * mx, cyy = Double(csyy[c]) / nq - my * my
                let cxy = Double(csxy[c]) / nq - mx * my
                let tr = cxx + cyy, det = cxx * cyy - cxy * cxy
                let disc = max(0.0, tr * tr * 0.25 - det).squareRoot()
                let l1 = tr * 0.5 + disc, l2 = max(tr * 0.5 - disc, 0.0833)
                let horiz = pw >= ph
                let den = horiz ? l1 - cyy : l1 - cxx
                if den <= 1e-9 { continue }
                if l2 * Double(d) * Double(d) > thin2 {
                    // khúc không mảnh: dải chéo dài (vệt nếp gấp kèm bóng) là vết bẩn ngay
                    let sl = cxy / den
                    if (sl > Double(dirtSkew) || sl < -Double(dirtSkew)) && Float(max(pw, ph)) > dirtSkewLen * hcFull
                        && l1 >= dirtElong * l2 {
                        cmark[c] = comp
                        mark = true
                    }
                    continue
                }
                if nc * 6 == ci.count {
                    ci.append(contentsOf: [Int](repeating: 0, count: nc * 6))
                    cq.append(contentsOf: [Int](repeating: 0, count: nc * 6))
                }
                ci[nc * 6] = horiz ? 1 : 0
                ci[nc * 6 + 1] = first
                ci[nc * 6 + 2] = cnt
                ci[nc * 6 + 3] = c
                ci[nc * 6 + 4] = (horiz ? cx0[c] : cy0[c]) * d
                ci[nc * 6 + 5] = min((horiz ? w : h) - 1, (horiz ? cx1[c] : cy1[c]) * d + d - 1)
                pieceSums(&cq, nc * 6, d, cn[c], csx[c], csy[c], csxx[c], csyy[c], csxy[c])
                nc += 1
            }
            if bigAt >= 0 { big[bigAt * 4 + 3] = nc }
            if mark {
                for q in first..<tail {
                    let i = queue[q]
                    if cmark[(i / bw / cz) * cgw + (i % bw) / cz] == comp { out[i] = 1 }
                }
            }
        }
        // ---- vạch: khúc nào là vệt nếp gấp; dải quanh đường kéo dài của nó (tới chỗ còn thấy vạch cuối cùng) chờ xét
        let gap = max(2, Int((dirtGap * hcFull).rounded())), rad = max(1, Int((dirtThin * hcFull).rounded()))
        var pathA = [Int](repeating: 0, count: max(w, h)), pathB = [Int](repeating: 0, count: max(w, h))
        var levA = [UInt8](repeating: 0, count: max(w, h)), levB = [UInt8](repeating: 0, count: max(w, h))
        var lev = [Double](repeating: 0, count: 2)
        var flag = [Bool](repeating: false, count: nc)
        var fit = [Double](repeating: 0, count: 6), ln = [Double](repeating: 0, count: 4)
        let decay = max(0.0, 1.0 - 1.0 / (dirtMem * Double(hcFull)))
        for c in 0..<nc {
            let horiz = ci[c * 6] != 0
            let lo = ci[c * 6 + 4], hi = ci[c * 6 + 5]
            for q in 0..<6 { fit[q] = Double(cq[c * 6 + q]) }
            lineFit(fit, horiz, &ln)
            let m = ln[2]
            let mr = max(rad, floorD(dirtHalf * ln[3].squareRoot() * 0.5 + 0.5))
            pieceLevel(lq, keep, w, h, horiz, ln, lo, hi, rad, &lev)
            let lev0 = lev[0], lev1 = lev[1]
            let ra = runOut(lq, keep, w, h, horiz, &fit, &ln, decay, lo - 1, -1, gap, rad, mr, &pathA, &levA, &lev)
            for q in 0..<6 { fit[q] = Double(cq[c * 6 + q]) }
            lineFit(fit, horiz, &ln)
            lev[0] = lev0
            lev[1] = lev1
            let rb = runOut(lq, keep, w, h, horiz, &fit, &ln, decay, hi + 1, 1, gap, rad, mr, &pathB, &levB, &lev)
            let skew = (m > Double(dirtSkew) || m < -Double(dirtSkew)) && Float(hi - lo + 1) > dirtSkewLen * hcFull
            if ra < 0 && rb < 0 && !skew { continue }
            flag[c] = true
            markPath(&out, w, h, d, bw, horiz, lo - 1, -1, ra >= 0 ? ra : -1 - ra, mr, pathA)
            markPath(&out, w, h, d, bw, horiz, hi + 1, 1, rb >= 0 ? rb : -1 - rb, mr, pathB)
        }
        // mọi ô của chính các khúc vạch là vết bẩn (mỗi thành phần duyệt một lần)
        var pc = 0
        while pc < nc {
            let first = ci[pc * 6 + 1], cnt = ci[pc * 6 + 2]
            var anyF = false, whole = false
            comp += 1
            var e = pc
            while e < nc && ci[e * 6 + 1] == first {
                if flag[e] {
                    anyF = true
                    if ci[e * 6 + 3] < 0 {
                        whole = true
                    } else {
                        cmark[ci[e * 6 + 3]] = comp
                    }
                }
                e += 1
            }
            if anyF {
                for q in first..<(first + cnt) {
                    let i = queue[q]
                    if whole || cmark[(i / bw / cz) * cgw + (i % bw) / cz] == comp { out[i] = 1 }
                }
            }
            pc = e
        }
        // dải quanh đường kéo dài: thành vết bẩn ở chỗ hai bên dải không còn điểm nhạt nào khác ngoài các vạch; bóng của vệt
        // được ghi lại trên cả đường đi để chia khỏi ảnh (chỗ vệt chạy qua chữ)
        var line = [Int](repeating: 0, count: max(w, h))
        var lineQ = [UInt8](repeating: 0, count: max(w, h))
        for c in 0..<nc {
            if !flag[c] { continue }
            let horiz = ci[c * 6] != 0
            let lo = ci[c * 6 + 4], hi = ci[c * 6 + 5]
            for q in 0..<6 { fit[q] = Double(cq[c * 6 + q]) }
            lineFit(fit, horiz, &ln)
            let mr = max(rad, floorD(dirtHalf * ln[3].squareRoot() * 0.5 + 0.5))
            let code = dirCode(horiz, ln[2])
            let l0 = ln[0], l1 = ln[1], l2 = ln[2]
            pieceLevel(lq, keep, w, h, horiz, ln, lo, hi, rad, &lev)
            let lev0 = lev[0], lev1 = lev[1]
            var na = runOut(lq, keep, w, h, horiz, &fit, &ln, decay, lo - 1, -1, gap, rad, mr, &pathA, &levA, &lev)
            if na < 0 { na = -1 - na }
            for q in 0..<6 { fit[q] = Double(cq[c * 6 + q]) }
            lineFit(fit, horiz, &ln)
            lev[0] = lev0
            lev[1] = lev1
            var nz = runOut(lq, keep, w, h, horiz, &fit, &ln, decay, hi + 1, 1, gap, rad, mr, &pathB, &levB, &lev)
            if nz < 0 { nz = -1 - nz }
            // đường đi trọn vẹn của vệt (bước a0..a1 theo trục chính): chính khúc vạch + phần kéo dài về hai phía
            let a0 = lo - na, a1 = hi + nz, lim2 = horiz ? h : w
            let levQ = UInt8(levelQ(lev0, lev1))
            for q in a0...a1 {
                if q < lo {
                    line[q] = pathA[lo - 1 - q]
                    lineQ[q] = levA[lo - 1 - q]
                } else if q > hi {
                    line[q] = pathB[q - hi - 1]
                    lineQ[q] = levB[q - hi - 1]
                } else {
                    line[q] = max(0, min(lim2 - 1, floorD((l1 + l2 * (2.0 * Double(q) - l0)) * 0.5 + 0.5)))
                    lineQ[q] = levQ
                }
            }
            centerLine(lq, w, h, horiz, a0, a1, &line, lineQ, mr, max(1, Int((shadeMid * hcFull).rounded())))
            confirmPath(lq, keep, &out, &dirA, code, w, h, d, bw, horiz, a0, lo - 1, mr, line)
            confirmPath(lq, keep, &out, &dirA, code, w, h, d, bw, horiz, hi + 1, a1, mr, line)
            let lay = horiz ? 1 : 0
            if sh[lay].isEmpty { sh[lay] = [UInt8](repeating: 0, count: w * h) }
            // một vệt dài thường gồm nhiều khúc vạch: bóng của nó đã ghi theo khúc trước thì thôi
            var done = 0
            for q in a0...a1 where sh[lay][horiz ? line[q] * w + q : q * w + line[q]] != 0 { done += 1 }
            if done * 100 >= shadeDonePct * (a1 - a0 + 1) { continue }
            shadeLine(lq, keep, &sh[lay], w, h, horiz, a0, a1, line, lineQ, mr, max(1, Int((shadeLen * hcFull).rounded())),
                      Int((shadeSpread * hcFull).rounded()))
        }
        var found = false
        for i in 0..<nb {
            if out[i] == 2 {
                out[i] = 0
            } else if out[i] != 0 {
                found = true
            }
        }
        // ---- mảng: vết bẩn, trừ các cụm gọn cỡ chữ còn lại sau khi bỏ các ô vạch (chữ in mờ / bút chì dính vào vệt nếp gấp)
        if nbig > 0 {
            var q2 = [Int](repeating: 0, count: maxBig)
            for g in 0..<nbig {
                let first = big[g * 4], end = first + big[g * 4 + 1]
                // ô vuông chứa một khúc vạch mảnh không phải vệt nếp gấp (không chạy tới mép, không chéo)
                comp += 1
                var e = big[g * 4 + 2]
                while e < big[g * 4 + 3] {
                    if !flag[e] && ci[e * 6 + 3] >= 0 {
                        for q in 0..<6 { fit[q] = Double(cq[e * 6 + q]) }
                        lineFit(fit, ci[e * 6] != 0, &ln)
                        if ln[2] <= Double(dirtSkew) && ln[2] >= -Double(dirtSkew) { cmark[ci[e * 6 + 3]] = comp }
                    }
                    e += 1
                }
                for q in first..<end { seen[queue[q]] = 2 }
                for q in first..<end {
                    let s0 = queue[q]
                    if seen[s0] != 2 { continue }
                    seen[s0] = 1
                    if out[s0] != 0 { continue }
                    var head = 0, tail = 0
                    q2[tail] = s0
                    tail += 1
                    var minX = bw, maxX = -1, minY = bh, maxY = -1
                    var good = 0
                    while head < tail {
                        let i = q2[head]
                        head += 1
                        let x = i % bw, y = i / bw
                        if x < minX { minX = x }
                        if x > maxX { maxX = x }
                        if y < minY { minY = y }
                        if y > maxY { maxY = y }
                        if cmark[(y / cz) * cgw + x / cz] == comp { good += 1 }
                        for dy in -1...1 {
                            let yy = y + dy
                            if yy < 0 || yy >= bh { continue }
                            for dx in -1...1 {
                                let xx = x + dx
                                if xx < 0 || xx >= bw { continue }
                                let j = yy * bw + xx
                                if seen[j] == 2 && out[j] == 0 {
                                    seen[j] = 1
                                    q2[tail] = j
                                    tail += 1
                                }
                            }
                        }
                    }
                    if Float(max(maxX - minX + 1, maxY - minY + 1) * d) <= dirtLine * hcFull { continue }
                    if good * 100 >= dirtKeepPct * tail { continue }
                    found = true
                    for t in 0..<tail { out[q2[t]] = 1 }
                }
            }
        }
        if !found { return nil }
        // ô nằm trên hai dải cắt nhau: mức 3 (xem dropKnots)
        for i in 0..<nb where dirA[i] == dirCrossed && out[i] != 0 { out[i] = 3 }
        return out
    }

    /// BÓNG của vệt nếp gấp. Chỗ vệt chạy qua nội dung — vùng quanh chữ (mặt nạ mức 1) và mẩu vệt đậm mà bước làm sạch giữ
    /// nhầm như nét chữ (mức 2: gạch ngang trong ô bảng, đoạn vệt nối các chữ của một từ) — không tô trắng dải của vệt được
    /// vì mất nét chữ; để nguyên thì dòng chữ nằm trên nếp gấp trông như bị gạch bỏ. Bóng làm giấy và mực trên đó tối đi cùng
    /// một tỉ lệ, nên CHIA ảnh cho độ sáng của giấy dọc theo vệt thì vệt mất mà nét mực còn nguyên. Độ sáng đó đo trên chính
    /// vệt: mặt cắt của vệt ở từng bước của đường đi (section: tối ngang vệt, lệch không quá shadeQ), đường đi kéo về đúng
    /// giữa vệt (centerLine: trung bình trên +-shadeMid cỡ chữ), rồi độ sáng theo khoảng cách tới giữa vệt (shadeLine: trung
    /// bình trên +-shadeLen cỡ chữ, lấy mức tối nhất trong +-shadeSpread cỡ chữ vì đường đi có thể lệch chút ít; bóng nhạt
    /// hơn shadeMaxQ coi như không có). Hai vệt cắt nhau (một dọc, một ngang) thì nhân hai bóng. Vệt đã có bóng trên
    /// shadeDonePct % đường đi (theo khúc vạch khác của nó) thì không đo lại.
    static let shadeQ = 26, shadeMaxQ = 250, shadeDonePct = 98
    static let shadeMid: Float = 0.75, shadeLen: Float = 2, shadeSpread: Float = 0.03

    /// Chia bóng của các vệt nếp gấp (v: lớp vệt dọc, z: lớp vệt ngang; rỗng / 0 = không có bóng) khỏi ảnh.
    static func unshade(_ px: UnsafeMutablePointer<UInt8>, _ w: Int, _ h: Int, _ bpr: Int, _ v: [UInt8], _ z: [UInt8]) {
        let hasV = !v.isEmpty, hasZ = !z.isEmpty
        if !hasV && !hasZ { return }
        for y in 0..<h {
            let row = px + y * bpr, off = y * w
            for x in 0..<w {
                let qv = hasV ? Int(v[off + x]) : 0, qz = hasZ ? Int(z[off + x]) : 0
                if qv == 0 && qz == 0 { continue }
                let q = qv == 0 ? qz * 255 : qz == 0 ? qv * 255 : qv * qz
                let p = row + x * 4
                p[0] = UInt8(min(255, Int(p[0]) * 65025 / q))
                p[1] = UInt8(min(255, Int(p[1]) * 65025 / q))
                p[2] = UInt8(min(255, Int(p[2]) * 65025 / q))
                p[3] = 255
            }
        }
    }

    /// Mặt cắt của vạch có độ đậm lv tại bước a, tìm trong +-r quanh b (gần b nhất): đoạn điểm liền nhau tối hơn lv + shadeQ,
    /// hẹp (không quá 2 * r + 1 điểm), hai đầu là điểm sáng hơn và không điểm nào tối hơn lv - shadeQ (nét mực). Trả về
    /// đầu << 16 | cuối; -1 = không thấy.
    static func section(_ lq: [UInt8], _ w: Int, _ h: Int, _ horiz: Bool, _ a: Int, _ b: Int, _ r: Int, _ lv: Int) -> Int {
        if lv == 0 { return -1 }
        let lim2 = horiz ? h : w, step = horiz ? w : 1, at = horiz ? a : a * w
        let qa = lv - shadeQ, qb = min(looseQ - 1, lv + shadeQ)
        for t in 0...(2 * r) {
            let bb = b + ((t & 1) != 0 ? (t + 1) / 2 : -(t / 2))
            if bb < 1 || bb > lim2 - 2 || Int(lq[at + bb * step]) > qb { continue }
            var e0 = bb, e1 = bb
            while e0 > 1 && e1 - e0 <= 2 * r && Int(lq[at + (e0 - 1) * step]) <= qb { e0 -= 1 }
            while e1 < lim2 - 2 && e1 - e0 <= 2 * r && Int(lq[at + (e1 + 1) * step]) <= qb { e1 += 1 }
            var ok = e1 - e0 <= 2 * r
            var q = e0
            while q <= e1 && ok {
                ok = Int(lq[at + q * step]) >= qa
                q += 1
            }
            if ok { return (e0 << 16) | e1 }
        }
        return -1
    }

    /// Kéo đường đi line (bước a0..a1) về đúng giữa vệt: độ lệch của tâm mặt cắt (section trong +-2 * mr) trung bình trên +-m
    /// bước; quãng không thấy mặt cắt nào (vệt đi qua nét chữ) nội suy giữa hai đầu.
    static func centerLine(_ lq: [UInt8], _ w: Int, _ h: Int, _ horiz: Bool, _ a0: Int, _ a1: Int, _ line: inout [Int],
                           _ lineQ: [UInt8], _ mr: Int, _ m: Int) {
        let n = a1 - a0 + 1, lim2 = horiz ? h : w
        var s = [Int](repeating: 0, count: n + 1), c = [Int](repeating: 0, count: n + 1)
        for k in 0..<n {
            let b = line[a0 + k]
            let e = section(lq, w, h, horiz, a0 + k, b, 2 * mr, Int(lineQ[a0 + k]))
            s[k + 1] = s[k] + (e >= 0 ? (e >> 16) + (e & 65535) - 2 * b : 0)
            c[k + 1] = c[k] + (e >= 0 ? 1 : 0)
        }
        if c[n] == 0 { return }
        let need = max(1, m / 4)
        var last = -1
        var off = 0.0
        var o = [Double](repeating: 0, count: n)
        for k in 0..<n {
            let u = max(0, k - m), v = min(n - 1, k + m), cnt = c[v + 1] - c[u]
            if cnt < need { continue }
            let x = Double(s[v + 1] - s[u]) * 0.5 / Double(cnt)
            var q = last + 1
            while q < k {
                o[q] = last < 0 ? x : off + (x - off) * Double(q - last) / Double(k - last)
                q += 1
            }
            o[k] = x
            off = x
            last = k
        }
        if last < 0 { return }
        var q = last + 1
        while q < n {
            o[q] = off
            q += 1
        }
        for k in 0..<n { line[a0 + k] = max(0, min(lim2 - 1, line[a0 + k] + floorD(o[k] + 0.5))) }
    }

    /// Bóng của vệt nếp gấp dọc đường đi line (bước a0..a1, độ đậm lineQ): độ sáng của giấy theo khoảng cách tới giữa vệt,
    /// trung bình trên +-m bước của các điểm không phải nét mực (điểm thuộc mặt cắt của vệt; điểm ngoài nét mực của mặt nạ giữ
    /// và không sát nó), lấy mức tối nhất trong +-e điểm ảnh (đường đi lệch chút ít). Ghi vào sh mức tối hơn của các vệt chồng
    /// nhau.
    static func shadeLine(_ lq: [UInt8], _ keep: [UInt8], _ sh: inout [UInt8], _ w: Int, _ h: Int, _ horiz: Bool, _ a0: Int,
                          _ a1: Int, _ line: [Int], _ lineQ: [UInt8], _ mr: Int, _ m: Int, _ e: Int) {
        let n = a1 - a0 + 1, lim2 = horiz ? h : w, r = 2 * mr + dirtSide, nt = 2 * r + 1
        var sec = [Int](repeating: 0, count: n)
        var s = [Int](repeating: 0, count: n + 1), c = [Int](repeating: 0, count: n + 1)
        for k in 0..<n { sec[k] = section(lq, w, h, horiz, a0 + k, line[a0 + k], mr, Int(lineQ[a0 + k])) }
        var prof = [UInt8](repeating: 0, count: nt * n)
        let need = max(1, m / 4)
        for t in 0..<nt {
            for k in 0..<n {
                let a = a0 + k, b = line[a] + t - r
                var q = 0
                var ok = false
                if b >= 0 && b < lim2 {
                    let x = horiz ? a : b, y = horiz ? b : a, i = y * w + x
                    q = Int(lq[i])
                    ok = (sec[k] >= 0 && b >= (sec[k] >> 16) && b <= (sec[k] & 65535))
                        || (keep[i] != 2 && q >= Int(lineQ[a]) - shadeQ && (q >= looseQ || !halo(keep, w, h, x, y)))
                }
                s[k + 1] = s[k] + (ok ? q : 0)
                c[k + 1] = c[k] + (ok ? 1 : 0)
            }
            for k in 0..<n {
                let u = max(0, k - m), v = min(n - 1, k + m)
                var cnt = c[v + 1] - c[u], sum = s[v + 1] - s[u]
                if cnt < need {
                    cnt = c[n]
                    sum = s[n]
                }
                prof[k * nt + t] = UInt8(cnt > 0 ? (2 * sum + cnt) / (2 * cnt) : 255)
            }
        }
        for k in 0..<n {
            let a = a0 + k
            for t in 0..<nt {
                let b = line[a] + t - r
                if b < 0 || b >= lim2 { continue }
                var q = 255
                for u in max(0, t - e)...min(nt - 1, t + e) { q = min(q, Int(prof[k * nt + u])) }
                if q >= shadeMaxQ { continue }
                let i = horiz ? b * w + a : a * w + b, o = Int(sh[i])
                if o == 0 || q < o { sh[i] = UInt8(max(1, q)) }
            }
        }
    }

    /// "Nút" vệt nếp gấp: chỗ hai vệt cắt nhau tối gấp đôi nên qua ngưỡng lõi nét — bước làm sạch giữ nó như một cụm chữ
    /// nhỏ (kèm vùng quanh chữ), còn lại thành đốm hình chữ X trên trang nhàu. Cụm điểm mặt nạ giữ mức 2 (liên thông 8
    /// hướng) là nút khi đủ mọi điều kiện:
    /// - gọn (khung không quá knotMax cỡ chữ), không có mực màu / điểm đường kẻ bảng;
    /// - có điểm nằm trên hai dải vết bẩn cắt nhau (ô mức 3 của dirtBlocks) và ít nhất knotCover % số điểm nằm trong ô vết
    ///   bẩn — chữ thật bị một vệt cắt ngang chỉ có một dải đi qua và phần lớn nét nằm ngoài dải; dấu chấm / dấu thanh nằm
    ///   trọn trong MỘT dải cũng không tính;
    /// - nhạt hơn hẳn mực của trang: điểm tối nhất không tối hơn knotQ = độ đậm phổ biến của tâm nét chữ (inkMode; trang
    ///   không đủ chữ: knotModeQ) + knotOffsetQ — chữ số / chữ cái có nét trùng hướng hai vệt ("7", "H") tối hơn nhiều;
    /// - đứng riêng: trong phạm vi vùng quanh chữ (zoneX / zoneY) quanh khung của cụm không có nội dung nào khác — nét mực
    ///   của mặt nạ giữ (trừ đường kẻ bảng) hay quá knotStray điểm nhạt không thuộc ô vết bẩn (chữ in mờ, dấu thanh nhạt):
    ///   nút nằm sát chữ được để nguyên như trước.
    ///
    /// Nút bị bỏ khỏi mặt nạ giữ, các ô của nó (và viền 2 điểm ảnh) thành vết bẩn, vùng quanh chữ (mức 1) trong phạm vi đó
    /// mất hiệu lực (điểm trong ô vết bẩn — các nhánh của hai vệt — thành trắng). ruleV rỗng = không có đường kẻ bảng.
    static let knotMax: Float = 3
    static let knotCover = 80
    static let knotModeQ = 64, knotOffsetQ = 40
    static let knotStray = 3

    static func dropKnots(_ keep: inout [UInt8], _ dirt: inout [UInt8], _ ruleV: [UInt8], _ lq: [UInt8], _ cls: [UInt8],
                          _ knotQ: Int, _ w: Int, _ h: Int, _ d: Int, _ hcFull: Float) {
        let bw = (w + d - 1) / d
        let hasV = !ruleV.isEmpty
        let maxDim = max(3, Int((knotMax * hcFull).rounded()))
        let zx = Int((zoneX * hcFull).rounded()) + d + 1, zy = Int((zoneY * hcFull).rounded()) + d + 1
        // seen: 1 = thuộc cụm đã xét và không phải nút, 2 = nút đã bỏ, 3 = cụm đang xét
        var seen = [UInt8]()
        var queue = [Int]()
        for y in 0..<h {
            let off = y * w, boff = (y / d) * bw
            for x in 0..<w {
                let s = off + x
                if keep[s] != 2 || dirt[boff + x / d] != 3 { continue }
                if seen.isEmpty {
                    seen = [UInt8](repeating: 0, count: w * h)
                    queue = [Int](repeating: 0, count: maxDim * maxDim + 1)
                }
                if seen[s] != 0 { continue }
                var head = 0, tail = 0, cov = 0, minQ = 255
                queue[tail] = s
                tail += 1
                seen[s] = 3
                var x0 = x, x1 = x, y0 = y, y1 = y
                var bad = false
                scan: while head < tail && !bad {
                    let i = queue[head]
                    head += 1
                    let cx = i % w, cy = i / w
                    if (hasV && ruleV[i] != 0) || (cls[i] & 1) != 0 {
                        bad = true
                        break
                    }
                    if dirt[(cy / d) * bw + cx / d] != 0 { cov += 1 }
                    if Int(lq[i]) < minQ { minQ = Int(lq[i]) }
                    for dy in -1...1 {
                        let yy = cy + dy
                        if yy < 0 || yy >= h { continue }
                        for dx in -1...1 {
                            let xx = cx + dx
                            if xx < 0 || xx >= w { continue }
                            let j = yy * w + xx
                            if keep[j] != 2 || seen[j] == 3 { continue }
                            // dính vào cụm đã bị loại (cụm lớn duyệt dở) hoặc vượt khung: không phải nút
                            if xx < x0 { x0 = xx }
                            if xx > x1 { x1 = xx }
                            if yy < y0 { y0 = yy }
                            if yy > y1 { y1 = yy }
                            if seen[j] != 0 || x1 - x0 + 1 > maxDim || y1 - y0 + 1 > maxDim {
                                bad = true
                                break scan
                            }
                            seen[j] = 3
                            queue[tail] = j
                            tail += 1
                        }
                    }
                }
                // đứng riêng: quanh khung của cụm (phạm vi vùng quanh chữ) không có nội dung nào khác — nét mực của mặt nạ
                // giữ (trừ đường kẻ bảng), hay quá knotStray điểm nhạt không thuộc ô vết bẩn (chữ in mờ, dấu thanh nhạt)
                var lone = true
                var faintN = 0
                if !bad {
                    let ya = max(0, y0 - zy), yb = min(h - 1, y1 + zy)
                    let xa = max(0, x0 - zx), xb = min(w - 1, x1 + zx)
                    var yy = ya
                    look: while yy <= yb {
                        let o2 = yy * w, b2 = (yy / d) * bw
                        var xx = xa
                        while xx <= xb {
                            let j = o2 + xx
                            if seen[j] != 3 {
                                if keep[j] == 2 {
                                    if !hasV || ruleV[j] == 0 {
                                        lone = false
                                        break look
                                    }
                                } else if Int(lq[j]) < weakQ && dirt[b2 + xx / d] == 0 {
                                    faintN += 1
                                    if faintN > knotStray {
                                        lone = false
                                        break look
                                    }
                                }
                            }
                            xx += 1
                        }
                        yy += 1
                    }
                }
                if bad || !lone || cov * 100 < knotCover * tail || minQ < knotQ {
                    for q in 0..<tail { seen[queue[q]] = 1 }
                    continue
                }
                for q in 0..<tail {
                    let i = queue[q]
                    keep[i] = 0
                    seen[i] = 2
                    let cx = i % w, cy = i / w
                    let by0 = max(0, cy - 2) / d, by1 = min(h - 1, cy + 2) / d
                    let bx0 = max(0, cx - 2) / d, bx1 = min(w - 1, cx + 2) / d
                    for by in by0...by1 {
                        for bx in bx0...bx1 where dirt[by * bw + bx] == 0 { dirt[by * bw + bx] = 1 }
                    }
                }
                let ya = max(0, y0 - zy), yb = min(h - 1, y1 + zy)
                let xa = max(0, x0 - zx), xb = min(w - 1, x1 + zx)
                for yy in ya...yb {
                    for xx in xa...xb where keep[yy * w + xx] == 1 { keep[yy * w + xx] = 0 }
                }
            }
        }
    }

    /// Điểm (x, y) nằm sát (8 hướng, kể cả chính nó) một điểm thuộc nét mực của mặt nạ giữ (mức 2).
    @inline(__always)
    private static func halo(_ keep: [UInt8], _ w: Int, _ h: Int, _ x: Int, _ y: Int) -> Bool {
        for dy in -1...1 {
            let yy = y + dy
            if yy < 0 || yy >= h { continue }
            for dx in -1...1 {
                let xx = x + dx
                if xx >= 0 && xx < w && keep[yy * w + xx] == 2 { return true }
            }
        }
        return false
    }

    /// Ghi vào cq[o..o+5] các tổng {n, Σx, Σy, Σx², Σy², Σxy} theo toạ độ điểm ảnh nhân đôi của n ô d x d có tổng toạ độ ô
    /// (sx, sy, sxx, syy, sxy): tâm ô (x, y) là điểm (2 * x * d + d - 1, 2 * y * d + d - 1).
    static func pieceSums(_ cq: inout [Int], _ o: Int, _ d: Int, _ n: Int, _ sx: Int, _ sy: Int, _ sxx: Int, _ syy: Int,
                          _ sxy: Int) {
        let a = 2 * d, b = d - 1
        cq[o] = n
        cq[o + 1] = a * sx + b * n
        cq[o + 2] = a * sy + b * n
        cq[o + 3] = a * a * sxx + 2 * a * b * sx + b * b * n
        cq[o + 4] = a * a * syy + 2 * a * b * sy + b * b * n
        cq[o + 5] = a * a * sxy + a * b * (sx + sy) + b * b * n
    }

    /// Đường thẳng (trục chính) của tập điểm có các tổng fit = {n, Σx, Σy, Σx², Σy², Σxy} (toạ độ điểm ảnh nhân đôi): ln =
    /// {tâm theo trục chính, tâm theo trục phụ (nhân đôi), độ dốc theo trục chính, phương sai theo hướng hẹp (nhân bốn)}.
    /// Độ dốc giữ giá trị cũ khi tập điểm không xác định được hướng.
    static func lineFit(_ fit: [Double], _ horiz: Bool, _ ln: inout [Double]) {
        let nq = fit[0]
        let mx = fit[1] / nq, my = fit[2] / nq
        let cxx = fit[3] / nq - mx * mx, cyy = fit[4] / nq - my * my, cxy = fit[5] / nq - mx * my
        let tr = cxx + cyy, det = cxx * cyy - cxy * cxy
        let disc = max(0.0, tr * tr * 0.25 - det).squareRoot()
        let l1 = tr * 0.5 + disc
        let den = horiz ? l1 - cyy : l1 - cxx
        ln[0] = horiz ? mx : my
        ln[1] = horiz ? my : mx
        if den > 1e-9 { ln[2] = cxy / den }
        ln[3] = max(tr * 0.5 - disc, 0.0)
    }

    /// Kéo dài một khúc vạch mảnh (ngang: horiz; fit / ln: các tổng và đường thẳng của khúc — xem lineFit) từ vị trí from
    /// theo chiều dir (+1 / -1) dọc trục chính: tại mỗi bước xét dải +-rad quanh đường thẳng; path ghi toạ độ theo trục phụ
    /// của từng bước. Điểm hơi tối ngoài mặt nạ giữ (không sát nét mực) gặp trong dải là điểm của chính vạch: được cộng vào
    /// fit (các tổng cũ nhân decay) và đường thẳng được khớp lại, nên đường đi bám theo vạch dù khúc ban đầu ngắn. Trả về
    /// số bước đã đi (>= 0) nếu vạch chạy tới mép ảnh mà trong 2 * gap bước cuối còn thấy điểm của vạch; nếu gặp quãng
    /// giấy trắng (không điểm nào tối hơn looseQ trong dải — nét mực cũng tính là còn dấu vết) dài quá gap, hoặc tới mép mà
    /// quãng cuối chỉ có nét mực (nhãn chữ đứng trước gạch chân, sát mép ảnh), thì trả về -1 - (số bước tới chỗ còn thấy
    /// điểm của vạch cuối cùng). lev = {tổng, số} độ đậm của vạch (điểm tối nhất của vạch ở mỗi bước, nhẹ dần như fit), pathQ
    /// ghi độ đậm đó ở từng bước. Mặt cắt của vạch (section, hẹp không quá 2 * mr + 1 điểm) trong nội dung — vệt nếp gấp cắt
    /// qua cả đoạn văn chỉ còn thấy giữa các dòng chữ, hay bị bước làm sạch giữ nhầm như nét chữ — cũng dùng để khớp lại
    /// đường đi, nhưng không tính là "còn thấy vạch" khi xét vạch chạy tới mép ảnh.
    static func runOut(_ lq: [UInt8], _ keep: [UInt8], _ w: Int, _ h: Int, _ horiz: Bool, _ fit: inout [Double],
                       _ ln: inout [Double], _ decay: Double, _ from: Int, _ dir: Int, _ gap: Int, _ rad: Int, _ mr: Int,
                       _ path: inout [Int], _ pathQ: inout [UInt8], _ lev: inout [Double]) -> Int {
        let lim = horiz ? w : h, lim2 = horiz ? h : w
        var n = 0, blank = 0, last = 0
        var a = from
        while a >= 0 && a < lim {
            let b = floorD((ln[1] + ln[2] * (2.0 * Double(a) - ln[0])) * 0.5 + 0.5)
            if b < 0 || b >= lim2 { break }
            path[n] = b
            n += 1
            var ev = false, add = false, out = false
            var mq = 255
            let sec = section(lq, w, h, horiz, a, b, mr, levelQ(lev[0], lev[1]))
            let c0 = sec >= 0 ? sec >> 16 : b, c1 = sec >= 0 ? sec & 65535 : b - 1
            for t in min(-rad, c0 - b)...max(rad, c1 - b) {
                let bb = b + t
                if bb < 0 || bb >= lim2 { continue }
                let x = horiz ? a : bb, y = horiz ? bb : a
                let i = y * w + x
                let qi = Int(lq[i])
                if qi >= looseQ { continue }
                if t >= -rad && t <= rad { ev = true }
                let cut = bb >= c0 && bb <= c1
                if !cut && (keep[i] != 0 || t < -rad || t > rad || halo(keep, w, h, x, y)) { continue }
                if keep[i] == 0 { out = true }
                if !add {
                    add = true
                    for q in 0..<6 { fit[q] *= decay }
                }
                if qi < mq { mq = qi }
                let px = 2.0 * Double(x), py = 2.0 * Double(y)
                fit[0] += 1.0
                fit[1] += px
                fit[2] += py
                fit[3] += px * px
                fit[4] += py * py
                fit[5] += px * py
            }
            if ev {
                blank = 0
                if out { last = n }
                if add { lineFit(fit, horiz, &ln) }
            } else {
                blank += 1
                if blank > gap { return -1 - last }
            }
            if add {
                lev[0] = lev[0] * decay + Double(mq)
                lev[1] = lev[1] * decay + 1.0
            }
            pathQ[n - 1] = UInt8(levelQ(lev[0], lev[1]))
            a += dir
        }
        return n - last <= 2 * gap ? n : -1 - last
    }

    /// Độ đậm trung bình của vạch (1..255) từ {tổng, số}; 0 = chưa đo được.
    static func levelQ(_ sum: Double, _ cnt: Double) -> Int {
        return cnt <= 0.0 ? 0 : max(1, min(255, floorD(sum / cnt + 0.5)))
    }

    /// Độ đậm của khúc vạch lo..hi (theo trục chính, đường thẳng ln): lev = {tổng, số} điểm tối nhất trong dải ở mỗi bước.
    static func pieceLevel(_ lq: [UInt8], _ keep: [UInt8], _ w: Int, _ h: Int, _ horiz: Bool, _ ln: [Double], _ lo: Int,
                           _ hi: Int, _ rad: Int, _ lev: inout [Double]) {
        let lim2 = horiz ? h : w
        lev[0] = 0.0
        lev[1] = 0.0
        for a in lo...hi {
            let b = floorD((ln[1] + ln[2] * (2.0 * Double(a) - ln[0])) * 0.5 + 0.5)
            var mq = 255
            for t in -rad...rad {
                let bb = b + t
                if bb < 0 || bb >= lim2 { continue }
                let x = horiz ? a : bb, y = horiz ? bb : a
                let i = y * w + x
                let q = Int(lq[i])
                if q < looseQ && q < mq && keep[i] == 0 && !halo(keep, w, h, x, y) { mq = q }
            }
            if mq < 255 {
                lev[0] += Double(mq)
                lev[1] += 1.0
            }
        }
    }

    /// Đánh dấu "chờ xét" (2) các ô chưa là vết bẩn dọc n bước đầu của một đường runOut (dải +-rad quanh path).
    static func markPath(_ dirt: inout [UInt8], _ w: Int, _ h: Int, _ d: Int, _ bw: Int, _ horiz: Bool, _ from: Int,
                         _ dir: Int, _ n: Int, _ rad: Int, _ path: [Int]) {
        let lim2 = horiz ? h : w
        for k in 0..<n {
            let a = from + dir * k, b = path[k]
            for t in -rad...rad {
                let bb = b + t
                if bb < 0 || bb >= lim2 { continue }
                let c = horiz ? (bb / d) * bw + a / d : (a / d) * bw + bb / d
                if dirt[c] == 0 { dirt[c] = 2 }
            }
        }
    }

    /// Các bước from..to của đường đi line: dải +-rad quanh đường đi thành vết bẩn (1) ở những bước mà hai bên dải, trong
    /// dirtSide điểm ảnh, không có điểm nhạt nào khác — điểm tối hơn weakQ ngoài mặt nạ giữ, không sát nét mực, không thuộc
    /// ô vết bẩn / ô nằm trên đường kéo dài của một vạch (dirt khác 0): chỗ vạch đi qua chữ in mờ, gạch chân... để nguyên.
    /// dirA / code: ghi hướng của dải (xem dirCode) để nhận ra ô nằm trên hai dải cắt nhau.
    static func confirmPath(_ lq: [UInt8], _ keep: [UInt8], _ dirt: inout [UInt8], _ dirA: inout [UInt8], _ code: Int,
                            _ w: Int, _ h: Int, _ d: Int, _ bw: Int, _ horiz: Bool, _ from: Int, _ to: Int, _ rad: Int,
                            _ line: [Int]) {
        let lim2 = horiz ? h : w
        var a = from - 1
        while a < to {
            a += 1
            let b = line[a]
            var clear = true
            var s = rad + 1
            sides: while s <= rad + dirtSide {
                var sg = -1
                while sg <= 1 {
                    let bb = b + sg * s
                    if bb >= 0 && bb < lim2 {
                        let x = horiz ? a : bb, y = horiz ? bb : a
                        let i = y * w + x
                        if Int(lq[i]) < weakQ && keep[i] == 0 && dirt[(y / d) * bw + x / d] == 0 && !halo(keep, w, h, x, y) {
                            clear = false
                            break sides
                        }
                    }
                    sg += 2
                }
                s += 1
            }
            if !clear { continue }
            for t in -rad...rad {
                let bb = b + t
                if bb < 0 || bb >= lim2 { continue }
                let c = horiz ? (bb / d) * bw + a / d : (a / d) * bw + bb / d
                dirt[c] = 1
                if dirA[c] == 0 {
                    dirA[c] = UInt8(code)
                } else if Int(dirA[c]) != code && dirA[c] != dirCrossed && dirCross(Int(dirA[c]), code) {
                    dirA[c] = dirCrossed
                }
            }
        }
    }

    /// Mã hướng của một vạch (1..66): ngang (1..33) / dọc (34..66) + độ dốc theo trục chính lượng tử 1/8, cắt ở +-2.
    static let dirCrossed: UInt8 = 100

    static func dirCode(_ horiz: Bool, _ m: Double) -> Int {
        var k = floorD(m * 8.0 + 0.5)
        if k < -16 { k = -16 }
        if k > 16 { k = 16 }
        return (horiz ? 1 : 34) + k + 16
    }

    /// Hai vạch có mã hướng a, b cắt nhau (lệch hướng quá ~20 độ: sin² > 0,117)?
    static func dirCross(_ a: Int, _ b: Int) -> Bool {
        let ka = (a <= 33 ? a - 1 : a - 34) - 16, kb = (b <= 33 ? b - 1 : b - 34) - 16
        let ax = a <= 33 ? 8 : ka, ay = a <= 33 ? ka : 8
        let bx = b <= 33 ? 8 : kb, by = b <= 33 ? kb : 8
        let cr = ax * by - ay * bx
        return cr * cr * 1000 > 117 * (ax * ax + ay * ay) * (bx * bx + by * by)
    }

    /// Cạnh ô (điểm ảnh) của các mặt nạ khối trong bước làm sạch.
    static func cleanBlock(_ w: Int, _ h: Int) -> Int {
        return max(1, Int((Float(max(w, h)) / 1750).rounded()))
    }

    // MARK: ép kiểu như Java

    /// (int) x của Java cho số thực: cắt về phía 0, NaN -> 0, ngoài khoảng int -> giá trị biên.
    @inline(__always) private static func javaInt(_ v: Float) -> Int {
        if v.isNaN { return 0 }
        if v >= 2147483648 { return 2147483647 }
        if v <= -2147483648 { return -2147483648 }
        return Int(v)
    }

    /// (int) Math.floor(x) của Java.
    @inline(__always) private static func floorI(_ v: Float) -> Int {
        return javaInt(v.rounded(.down))
    }

    // MARK: làm sạch

    /// Độ sáng chuẩn hoá theo nền (lq, 0..255) + cờ màu (cls: bit 0 lõi mực màu, bit 1 hơi có màu).
    static func normalize(_ px: UnsafeMutablePointer<UInt8>, _ w: Int, _ h: Int, _ bpr: Int, _ bg: Enhancer.Bg,
                          _ lq: inout [UInt8], _ cls: inout [UInt8]) {
        var rowR = [Float](repeating: 1, count: w)
        var rowG = [Float](repeating: 1, count: w)
        var rowB = [Float](repeating: 1, count: w)
        for y in 0..<h {
            bg.row(y, &rowR, &rowG, &rowB)
            let off = y * w
            let row = px + y * bpr
            for x in 0..<w {
                let p = row + x * 4
                let r = Float(p[0]) / rowR[x]
                let g = Float(p[1]) / rowG[x]
                let b = Float(p[2]) / rowB[x]
                let lum = 0.299 * r + 0.587 * g + 0.114 * b
                let mx = r > g ? (r > b ? r : b) : (g > b ? g : b)
                let mn = r < g ? (r < b ? r : b) : (g < b ? g : b)
                let ch = mx - mn
                var q = javaInt(lum * 255 + 0.5)
                if q > 255 { q = 255 }
                lq[off + x] = UInt8(truncatingIfNeeded: q)
                var f: UInt8 = 0
                if ch >= seedChroma && q < weakQ { f |= 1 }
                if ch >= weakChroma { f |= 2 }
                cls[off + x] = f
            }
        }
    }

    /// Chỉ giữ nét mực: "lõi" nét và các điểm hơi tối lan tới được từ lõi trong phạm vi cỡ chữ; mọi thứ khác — bóng mờ,
    /// vệt nếp gấp, mặt giấy nhàu, vân tay, sạn giấy — thành trắng. Lõi = tối hẳn so với nền giấy, mực màu, hoặc hơi tối
    /// nhưng thuộc cụm gọn cỡ chữ (vệt nếp gấp dài không tính). Điểm trên đường kẻ bảng đã nhận dạng (an.rule) luôn được
    /// giữ (bảng kẻ nhạt được làm đậm). Ngưỡng tự chỉnh theo độ đậm chữ của trang. cls được dùng làm cờ: bit 2 lõi, bit 3
    /// đường kẻ bảng (bit 5: thuộc mặt nạ lỏng), bit 4 được giữ.
    /// txt (cỡ bằng lưới ô d x d của bước làm sạch — xem cleanBlock; rỗng = không cần): đánh dấu các ô có lõi nét chữ
    /// (cụm gọn cỡ chữ, không phải đường kẻ bảng / mực màu).
    static func clean(_ px: UnsafeMutablePointer<UInt8>, _ w: Int, _ h: Int, _ bpr: Int, _ bg: Enhancer.Bg, _ lq: [UInt8],
                      _ cls: inout [UInt8], _ tq: Int, _ dq: Int, _ an: Analysis, _ txt: inout [UInt8]) {
        let n = w * h
        let L = max(w, h)
        let d = cleanBlock(w, h)
        let bw = (w + d - 1) / d
        let bh = (h + d - 1) / d, nb = bw * bh
        // giới hạn lan từ lõi qua điểm hơi tối (ô d x d): ~0,3 cỡ chữ — đủ phủ phần nhạt của nét chữ mờ, vệt nếp gấp / vân tay
        // dính vào chữ chỉ còn đoạn ngắn
        var dg = an.hc > 0 ? Int((0.3 * an.hc * Float(an.k) / Float(d)).rounded()) : Int((Float(L) / 500 / Float(d)).rounded())
        if dg < 2 { dg = 2 }
        if dg > 250 { dg = 250 }
        let hcFull: Float = an.hc > 0 ? an.hc * Float(an.k) : Float(L) / 90
        let near: [UInt8]
        do {
            let keepB = clusters(lq, cls, w, h, min(tq + 13, weakQ - 13), d, max(8, L / 20), 1.6 * hcFull)
            // chữ nhỏ: cụm nhỏ gọn hơi tối (dấu thanh, chấm, dấu câu) sát lõi đậm cũng là lõi (keepF = cụm gọn, coreN = gần lõi)
            let fine: Float = hcFull >= fineHcHi ? 0 : (hcFull <= fineHcLo ? 1 : (fineHcHi - hcFull) / (fineHcHi - fineHcLo))
            let fq = tq + Int((fine * Float(growQ - tq)).rounded())
            // vệt nếp gấp nhạt: ô có điểm hơi tối không màu (tối hơn weakQ, không tối hơn tq) và không sát ô có nét (tối hơn
            // tq / mực màu) nối thành vạch mảnh, thẳng, dài (lineB) — không được lan qua, mẩu của nó không được lấy làm lõi;
            // nét chữ chạm vệt chỉ kéo theo phần sát chỗ chạm
            let lineB: [UInt8]
            do {
                var inkB = [UInt8](repeating: 0, count: nb), fb = [UInt8](repeating: 0, count: nb)
                for y in 0..<h {
                    let off = y * w, boff = (y / d) * bw
                    for x in 0..<w {
                        let q = Int(lq[off + x])
                        let f = cls[off + x]
                        let b = boff + x / d
                        if q < tq || (f & 1) != 0 {
                            inkB[b] = 1
                        } else if q < weakQ && (f & 2) == 0 {
                            fb[b] = 1
                        }
                    }
                }
                for by in 0..<bh {
                    for bx in 0..<bw {
                        let b = by * bw + bx
                        if fb[b] == 0 { continue }
                        var nearInk = false
                        for dy in -1...1 where !nearInk {
                            let yy = by + dy
                            if yy < 0 || yy >= bh { continue }
                            for dx in -1...1 {
                                let xx = bx + dx
                                if xx >= 0 && xx < bw && inkB[yy * bw + xx] != 0 {
                                    nearInk = true
                                    break
                                }
                            }
                        }
                        if nearInk { fb[b] = 0 }
                    }
                }
                inkB = []
                lineB = lineBlocks(fb, bw, bh, d, 1.6 * hcFull)
            }
            var keepF = [UInt8](), coreN = [UInt8]()
            let hasF = fine > 0
            if hasF {
                keepF = clusters(lq, cls, w, h, fq, d, max(3, Int((fineDim * hcFull).rounded())), 1.6 * hcFull)
                coreN = [UInt8](repeating: 0, count: nb)
                for y in 0..<h {
                    let off = y * w, boff = (y / d) * bw
                    for x in 0..<w where Int(lq[off + x]) < dq || (cls[off + x] & 1) != 0 {
                        coreN[boff + x / d] = 1
                    }
                }
                let cbb = Retouch.bounds(coreN, bw, bh)
                Retouch.dilate(&coreN, bw, bh, max(1, Int((fineNear * hcFull / Float(d)).rounded())), cbb)
                for i in 0..<nb where lineB[i] != 0 { coreN[i] = 0 }
            }
            // ô: 3 = có lõi đậm (lan xa), 2 = có lõi nhạt (lan ngắn), 1 = có điểm hơi tối (được lan qua); colB: 2 = ô có mực
            // màu rõ, 1 = ô có điểm hơi có màu tối hơn growQ (phần nhạt của nét mực màu: chữ ký bút xanh mảnh)
            var bs = [UInt8](repeating: 0, count: nb)
            var colB = [UInt8](repeating: 0, count: nb)
            let k = an.k, aw = an.aw, ah = an.ah
            let small = L < smallL
            let hasRule = an.rule != nil, hasRule2 = an.rule2 != nil
            let rule = an.rule ?? [], rule2 = an.rule2 ?? []
            let hasTxt = txt.count == nb
            for y in 0..<h {
                let off = y * w, boff = (y / d) * bw
                let ay = y / k
                let roff = ay < ah ? ay * aw : -1
                for x in 0..<w {
                    let i = off + x
                    let q = Int(lq[i])
                    let f = Int(cls[i])
                    let b = boff + x / d
                    var seed = q < dq || (f & 1) != 0 || (q < tq && keepB[b] != 0) || (small && q < growQ)
                        || (hasF && q < fq && keepF[b] != 0 && coreN[b] != 0)
                    var inMask = false
                    // (lõi / điểm đường kẻ luôn tối hơn protectQ: điểm nền giấy khỏi đọc mặt nạ)
                    if roff >= 0 && q < protectQ {
                        let ax = x / k
                        if ax < aw {
                            let m1 = hasRule && rule[roff + ax] != 0, m2 = hasRule2 && rule2[roff + ax] != 0
                            inMask = m1 || m2
                            let rk = inMask ? ruleKind(lq, cls, w, h, x, y, m1, m2, an, tq) : 0
                            if rk == 1 {
                                cls[i] |= 8
                                seed = true
                            } else if rk == 2 {
                                cls[i] |= 8 | 32
                                seed = true
                            }
                        }
                    }
                    if seed {
                        cls[i] |= 4
                        // lõi đậm / mực màu: lan xa (3); lõi nhạt: lan ngắn (2); điểm thuộc (vùng) đường kẻ bảng: chỉ giữ,
                        // không lan (1) — vệt nếp gấp vắt qua / chạm đường kẻ không bị kéo theo
                        let sv: UInt8 = inMask ? 1 : ((q < dq || (f & 1) != 0) ? 3 : 2)
                        if bs[b] < sv { bs[b] = sv }
                        if hasTxt && keepB[b] != 0 && (cls[i] & 8) == 0 && (f & 1) == 0 { txt[b] = 1 }
                    } else if (q < growQ || (f & 2) != 0) && bs[b] == 0 && lineB[b] == 0 {
                        bs[b] = 1
                    }
                    if (f & 1) != 0 {
                        colB[b] = 2
                    } else if (f & 2) != 0 && q < growQ && colB[b] == 0 {
                        colB[b] = 1
                    }
                }
            }
            let reach = grow(bs, bw, bh, dg, max(1, dg / 2))
            // nét mực màu: lan từ ô có mực màu rõ qua các ô hơi có màu (vệt nếp gấp, bóng mờ không có màu) tối đa 2 cỡ chữ —
            // nối liền phần nhạt của nét ký mảnh mà không kéo theo cả dòng kẻ in màu nhạt của giấy vở chạm vào nét chữ
            let reachC = colorReach(colB, bw, bh, max(dg, Int((2 * hcFull / Float(d)).rounded())))
            let hasC = reachC != nil
            let rc = reachC ?? []
            // giữ: lõi + điểm tối hơn growQ lan tới được + điểm hơi có màu nối với mực màu; rồi viền (tối hơn weakQ) sát các
            // điểm đó
            var nr = [UInt8](repeating: 0, count: n)
            var any = false
            for y in 0..<h {
                let off = y * w, boff = (y / d) * bw
                for x in 0..<w {
                    let i = off + x
                    let f = cls[i]
                    let q = Int(lq[i])
                    let b = boff + x / d
                    if (f & 4) != 0 || (reach[b] != 0 && (q < growQ || (f & 2) != 0))
                        || (hasC && rc[b] != 0 && (f & 2) != 0 && q < growQ) {
                        cls[i] |= 16
                        nr[i] = 1
                        any = true
                    }
                }
            }
            if any {
                let nbb = Retouch.bounds(nr, w, h)
                Retouch.dilate(&nr, w, h, max(1, Int((Float(L) / 1400).rounded())), nbb)
            }
            near = nr
        }
        // đường cong tông: chuẩn hoá v (0..2) -> 0..255, mũ 1,5 (t * sqrt(t))
        let lutScale = 1024, lutN = 2048
        var lut = [UInt8](repeating: 0, count: lutN)
        let inv: Float = 1 / (toneWP - toneBP)
        for i in 0..<lutN {
            let v = Float(i) / Float(lutScale)
            let t = (v - toneBP) * inv
            // (float) Math.sqrt(t) của Java = căn bậc hai Float làm tròn đúng = t.squareRoot()
            if t <= 0 {
                lut[i] = 0
            } else if t >= 1 {
                lut[i] = 255
            } else {
                lut[i] = UInt8(truncatingIfNeeded: javaInt(t * t.squareRoot() * 255 + 0.5))
            }
        }
        let gain1 = an.ruleGain, gain2 = an.ruleGain2
        var rowR = [Float](repeating: 1, count: w)
        var rowG = [Float](repeating: 1, count: w)
        var rowB = [Float](repeating: 1, count: w)
        for y in 0..<h {
            let off = y * w
            let row = px + y * bpr
            var rowAny = false
            var xs = 0
            while xs < w && !rowAny {
                rowAny = keep(lq, cls, near, off + xs)
                xs += 1
            }
            if !rowAny {
                for x in 0..<w {
                    let p = row + x * 4
                    p[0] = 255; p[1] = 255; p[2] = 255; p[3] = 255
                }
                continue
            }
            bg.row(y, &rowR, &rowG, &rowB)
            for x in 0..<w {
                let p = row + x * 4
                if !keep(lq, cls, near, off + x) {
                    p[0] = 255; p[1] = 255; p[2] = 255; p[3] = 255
                    continue
                }
                var r = Float(p[0]) / rowR[x]
                var g = Float(p[1]) / rowG[x]
                var b = Float(p[2]) / rowB[x]
                let lum = 0.299 * r + 0.587 * g + 0.114 * b
                if (cls[off + x] & 8) != 0 {
                    // đường kẻ bảng: làm đậm theo bảng (đường kẻ mảnh, nhạt vẫn rõ sau khi lọc)
                    let gn = (cls[off + x] & 32) != 0 ? gain2 : gain1
                    let v = lut[idx(1 - gn * (1 - lum), lutScale, lutN)]
                    p[0] = v; p[1] = v; p[2] = v; p[3] = 255
                    continue
                }
                let mx = r > g ? (r > b ? r : b) : (g > b ? g : b)
                let mn = r < g ? (r < b ? r : b) : (g < b ? g : b)
                var q = (mx - mn - 0.10) / 0.16
                if q <= 0 {
                    let v = lut[idx(lum, lutScale, lutN)]
                    p[0] = v; p[1] = v; p[2] = v
                } else {
                    if q > 1 { q = 1 }
                    q = q * 1.3
                    r = lum + (r - lum) * q
                    g = lum + (g - lum) * q
                    b = lum + (b - lum) * q
                    p[0] = lut[idx(r, lutScale, lutN)]
                    p[1] = lut[idx(g, lutScale, lutN)]
                    p[2] = lut[idx(b, lutScale, lutN)]
                }
                p[3] = 255
            }
        }
    }

    // MARK: phân tích: cỡ chữ, lưới bảng

    /// Kết quả phân tích ở độ phân giải thấp (cạnh dài ~analysisLong, khối k x k điểm ảnh).
    final class Analysis {
        var k = 1, aw = 0, ah = 0
        /// Cỡ chữ (điểm ảnh phân tích); 0 = không đủ chữ để nắn. hcT: cỡ chữ theo chiều ngang (dùng khi trang xoay ngang).
        var hc: Float = 0, hcT: Float = 0
        var tmax = 0, stride = 0
        /// Mặt nạ đường kẻ bảng (thuộc lưới), đã nới 1 điểm: rule — từ mặt nạ chặt (bảng in rõ), rule2 — từ mặt nạ lỏng
        /// (thêm đường kẻ mảnh / nhạt); nil nếu không có. Điểm trong mặt nạ tối hơn ruleQ / ruleQ2, hoặc có độ đậm hiệu
        /// dụng (cộng điểm sát bên tối nhất) tối hơn ruleQE / ruleQE2, được giữ và làm đậm.
        var rule: [UInt8]? = nil, rule2: [UInt8]? = nil
        /// Dải quanh đường tâm của các đường kẻ thuộc lưới (cả hai mặt nạ; nil nếu không có): đường tâm làm trơn bằng trung
        /// vị trượt nên phủ cả chỗ đường kẻ in mờ bị đứt và không lệch theo vệt nếp gấp / nét chữ dính vào đường kẻ.
        var ruleC: [UInt8]? = nil
        var ruleQ = Flatten.protectQ, ruleQ2 = Flatten.protectQ, ruleQE = 0, ruleQE2 = 0
        /// Hệ số làm đậm đường kẻ của từng mặt nạ (1 = giữ nguyên tông).
        var ruleGain: Float = 1, ruleGain2: Float = 1
        /// Mẫu đường tâm các đường kẻ ngang / dọc thuộc lưới (dùng để nắn).
        let hr = Flatten.Lines(), vr = Flatten.Lines()
    }

    /// Ảnh phân tích = độ sáng nhỏ nhất của mỗi khối k x k (giữ được nét mảnh). Đo cỡ chữ trên mặt nạ "chặt" (tối hơn tq);
    /// tìm lưới bảng trên mặt nạ chặt (bảng in rõ — dùng để nắn và giữ nét) và trên mặt nạ "lỏng" (tối hơn 0,90 — thêm
    /// đường kẻ mảnh / nhạt để giữ nét). Vệt nếp gấp, gạch chân đơn lẻ không thuộc lưới nên không được tính.
    /// overhang: đường kẻ thò ra ngoài phạm vi giao điểm của lưới quá `Flatten.overhang` cỡ chữ không thuộc lưới (vệt nếp
    /// gấp đậm vắt ngang bảng, đã thẳng sau khi nắn, chạy tiếp tới mép giấy) — chỉ dùng trên ảnh đã nắn.
    static func analyze(_ lq: [UInt8], _ w: Int, _ h: Int, _ tq: Int, overhang: Bool = false) -> Analysis {
        let an = Analysis()
        let L = max(w, h)
        let k = max(1, Int((Float(L) / Float(analysisLong)).rounded()))
        let aw = w / k, ah = h / k
        an.k = k
        an.aw = aw
        an.ah = ah
        if aw < 16 || ah < 16 { return an }
        let nA = aw * ah
        var amin = [UInt8](repeating: 0, count: nA)
        var strict = [UInt8](repeating: 0, count: nA)
        var loose = [UInt8](repeating: 0, count: nA)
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
                if mn < looseQ { loose[y * aw + x] = 1 }
            }
        }
        var lab = [Int](repeating: 0, count: nA)
        var queue = [Int](repeating: 0, count: nA)
        var wOut: Float = 0
        let hc = textHeight(strict, aw, ah, &lab, &queue, &wOut)
        an.hc = hc
        an.hcT = wOut
        if hc <= 0 { return an }
        an.tmax = max(2, Int((hc * 0.35).rounded()))
        an.stride = max(4, Int((hc * 1.25).rounded()))
        // bảng in rõ: tìm trên mặt nạ chặt (vệt nếp gấp nhạt không lọt vào) — dùng để nắn và giữ nét; thêm lượt trên mặt
        // nạ lỏng để giữ cả đường kẻ mảnh / nhạt (chỉ dùng để nắn khi lượt chặt không thấy bảng)
        let strictGrid = grid(an, strict, amin, &lab, &queue, true, overhang)
        _ = grid(an, loose, amin, &lab, &queue, !strictGrid, overhang)
        return an
    }

    /// Lưới bảng trên mặt nạ m (ảnh phân tích): đường kẻ ngang / dọc dài, mảnh, đủ thẳng; chỉ giữ "lõi lưới" — mỗi đường
    /// cắt ít nhất 2 đường vuông góc còn lại, độ đậm không nhạt hơn hẳn các đường khác của bảng (trừ đường nhạt dừng đúng
    /// ở hai đường vuông góc ngoài cùng: đường kẻ in mờ của chính bảng đó), tổng cộng >= 3 đường một hướng và >= 2 đường
    /// hướng kia; cắt bỏ phần thò ra ngoài các giao điểm (đầu nào dừng ở đầu mút chung của bảng thì giữ trọn). Ghi mặt nạ,
    /// dải đường tâm (an.ruleC) + mẫu đường tâm vào an. Trả về true nếu có lưới.
    static func grid(_ an: Analysis, _ m: [UInt8], _ amin: [UInt8], _ lab: inout [Int], _ queue: inout [Int],
                     _ primary: Bool, _ dropOverhang: Bool) -> Bool {
        let aw = an.aw, ah = an.ah, nA = aw * ah
        let hc = an.hc
        let tmax = an.tmax
        var th = [UInt8](repeating: 0, count: nA), tv = [UInt8](repeating: 0, count: nA)
        do {
            var hrn = [Int](repeating: 0, count: nA), vrn = [Int](repeating: 0, count: nA)
            runLengths(m, aw, ah, &hrn, &vrn)
            for i in 0..<nA {
                if m[i] == 0 { continue }
                if vrn[i] <= tmax || hrn[i] >= 3 * tmax { th[i] = 1 }
                if hrn[i] <= tmax || vrn[i] >= 3 * tmax { tv[i] = 1 }
            }
        }
        var hId = [Int](repeating: 0, count: nA), vId = [Int](repeating: 0, count: nA)
        let hs = Rules(), vs = Rules()
        findRules(th, amin, aw, ah, true, max(Int((8 * hc).rounded()), aw / 10), tmax, &lab, &queue, &hId, hs)
        findRules(tv, amin, aw, ah, false, max(Int((8 * hc).rounded()), ah / 14), tmax, &lab, &queue, &vId, vs)
        if hs.n == 0 || vs.n == 0 { return false }
        // lưới: cặp (đường ngang, đường dọc) có điểm chung
        let nh = hs.n, nv = vs.n
        var pair = [Bool](repeating: false, count: nh * nv)
        // phạm vi giao nhau của từng cặp: theo x (dọc theo đường ngang) và theo y (dọc theo đường dọc)
        var pxLo = [Int](repeating: Int(Int32.max), count: nh * nv), pxHi = [Int](repeating: -1, count: nh * nv)
        var pyLo = [Int](repeating: Int(Int32.max), count: nh * nv), pyHi = [Int](repeating: -1, count: nh * nv)
        for i in 0..<nA where hId[i] != 0 && vId[i] != 0 {
            let p = (hId[i] - 1) * nv + vId[i] - 1
            pair[p] = true
            let x = i % aw, y = i / aw
            if x < pxLo[p] { pxLo[p] = x }
            if x > pxHi[p] { pxHi[p] = x }
            if y < pyLo[p] { pyLo[p] = y }
            if y > pyHi[p] { pyHi[p] = y }
        }
        // lõi lưới: lặp loại đường cắt < 2 đường vuông góc còn lại, hoặc nhạt hơn hẳn các đường kẻ khác của bảng theo cả độ
        // đậm lẫn độ đậm hiệu dụng (đường kẻ mảnh ở ảnh nhỏ nằm vắt qua 2 hàng điểm ảnh thì từng hàng nhạt nhưng tổng vẫn
        // đậm như các đường khác) — vệt nếp gấp vắt qua bảng in đậm. Ngoại lệ: đường nhạt mà HAI ĐẦU đều dừng đúng ở đường
        // vuông góc ngoài cùng nó cắt (lệch không quá margin) và cắt >= 2 đường đậm là đường kẻ của chính bảng đó in mờ /
        // thiếu sáng một phía (viền trái của bảng mờ dần) — loại nó thì mọi đường kẻ ngang mất giao điểm bên trái; vệt nếp
        // gấp thì chạy tiếp qua đường kẻ, mẩu vệt nếp gấp trong bảng thì dừng lưng chừng giữa ô. Cần >= 3 đường một hướng
        // và >= 2 đường hướng kia.
        var gH = [Bool](repeating: false, count: nh), gV = [Bool](repeating: false, count: nv)
        for a in 0..<nh { gH[a] = hs.ok[a] }
        for b in 0..<nv { gV[b] = vs.ok[b] }
        var lim = 255, limE = 255
        let over = Int((overhang * hc).rounded())
        let margin = 2 * tmax + 2
        var changed = true
        while changed {
            changed = false
            var dk = [Int]()
            dk.reserveCapacity(nh + nv)
            for a in 0..<nh where gH[a] { dk.append(hs.dark[a]) }
            for b in 0..<nv where gV[b] { dk.append(vs.dark[b]) }
            let nd = dk.count
            if nd == 0 { break }
            dk.sort()
            lim = dk[nd / 2] + ruleDarkSpreadQ
            var dkE = [Int]()
            dkE.reserveCapacity(nh + nv)
            for a in 0..<nh where gH[a] { dkE.append(hs.darkE[a]) }
            for b in 0..<nv where gV[b] { dkE.append(vs.darkE[b]) }
            dkE.sort()
            limE = dkE[nd / 2] + ruleDarkSpreadQ
            for a in 0..<nh {
                if !gH[a] { continue }
                var c = 0, cs = 0, lo = Int(Int32.max), hi = -1
                for b in 0..<nv {
                    let p = a * nv + b
                    if !gV[b] || !pair[p] { continue }
                    c += 1
                    if !(vs.dark[b] > lim && vs.darkE[b] > limE) { cs += 1 }
                    if pxLo[p] < lo { lo = pxLo[p] }
                    if pxHi[p] > hi { hi = pxHi[p] }
                }
                let faint = hs.dark[a] > lim && hs.darkE[a] > limE
                if c < 2 || (faint && (cs < 2 || lo - hs.a0[a] > margin || hs.a1[a] - hi > margin)) {
                    gH[a] = false
                    changed = true
                }
            }
            for b in 0..<nv {
                if !gV[b] { continue }
                var c = 0, cs = 0, lo = Int(Int32.max), hi = -1
                for a in 0..<nh {
                    let p = a * nv + b
                    if !gH[a] || !pair[p] { continue }
                    c += 1
                    if !(hs.dark[a] > lim && hs.darkE[a] > limE) { cs += 1 }
                    if pyLo[p] < lo { lo = pyLo[p] }
                    if pyHi[p] > hi { hi = pyHi[p] }
                }
                let faint = vs.dark[b] > lim && vs.darkE[b] > limE
                if c < 2 || (faint && (cs < 2 || lo - vs.a0[b] > margin || vs.a1[b] - hi > margin)) {
                    gV[b] = false
                    changed = true
                }
            }
        }
        var cH = 0, cV = 0
        for a in 0..<nh where gH[a] { cH += 1 }
        for b in 0..<nv where gV[b] { cV += 1 }
        if min(cH, cV) < 2 || max(cH, cV) < 3 { return false }
        // phạm vi giao điểm với các đường còn lại
        var hLo = [Int](repeating: Int(Int32.max), count: nh), hHi = [Int](repeating: -1, count: nh)
        var vLo = [Int](repeating: Int(Int32.max), count: nv), vHi = [Int](repeating: -1, count: nv)
        for i in 0..<nA {
            if hId[i] == 0 || vId[i] == 0 { continue }
            let a = hId[i] - 1, b = vId[i] - 1
            if !gH[a] || !gV[b] { continue }
            let x = i % aw, y = i / aw
            if x < hLo[a] { hLo[a] = x }
            if x > hHi[a] { hHi[a] = x }
            if y < vLo[b] { vLo[b] = y }
            if y > vHi[b] { vHi[b] = y }
        }
        // đầu mút chung của các đường cùng hướng (viền bảng, kể cả khi đường viền in mờ không dò ra): đường kẻ của bảng dừng ở
        // đó, vệt nếp gấp chạy tiếp. Đường chỉ bị coi là thò ra ngoài khi vượt cả giao điểm ngoài cùng của chính nó lẫn đầu
        // mút chung quá overhang cỡ chữ
        let refH = commonEnds(hs, gH, nh), refV = commonEnds(vs, gV, nv)
        var hOutLo = [Bool](repeating: false, count: nh), hOutHi = [Bool](repeating: false, count: nh)
        var vOutLo = [Bool](repeating: false, count: nv), vOutHi = [Bool](repeating: false, count: nv)
        for a in 0..<nh where gH[a] {
            hOutLo[a] = hLo[a] - hs.a0[a] > over && refH.0 - hs.a0[a] > over
            hOutHi[a] = hs.a1[a] - hHi[a] > over && hs.a1[a] - refH.1 > over
        }
        for b in 0..<nv where gV[b] {
            vOutLo[b] = vLo[b] - vs.a0[b] > over && refV.0 - vs.a0[b] > over
            vOutHi[b] = vs.a1[b] - vHi[b] > over && vs.a1[b] - refV.1 > over
        }
        if dropOverhang {
            for a in 0..<nh where gH[a] && (hOutLo[a] || hOutHi[a]) { gH[a] = false }
            for b in 0..<nv where gV[b] && (vOutLo[b] || vOutHi[b]) { gV[b] = false }
        }
        // phần được giữ của mỗi đường: tới giao điểm ngoài cùng (+ margin) — phần thò ra ngoài bị cắt; riêng đầu nào dừng đúng
        // ở đầu mút chung của bảng (lệch không quá margin) thì giữ tới hết đầu đó: đường viền bên ấy in mờ, không dò ra thì
        // khúc ngoài giao điểm cuối vẫn là đường kẻ của bảng
        for a in 0..<nh where gH[a] {
            hLo[a] = abs(hs.a0[a] - refH.0) <= margin ? hs.a0[a] : hLo[a] - margin
            hHi[a] = abs(hs.a1[a] - refH.1) <= margin ? hs.a1[a] : hHi[a] + margin
        }
        for b in 0..<nv where gV[b] {
            vLo[b] = abs(vs.a0[b] - refV.0) <= margin ? vs.a0[b] : vLo[b] - margin
            vHi[b] = abs(vs.a1[b] - refV.1) <= margin ? vs.a1[b] : vHi[b] + margin
        }
        var rule = [UInt8](repeating: 0, count: nA)
        var anyRule = false
        for i in 0..<nA {
            let x = i % aw, y = i / aw
            let a = hId[i] - 1, b = vId[i] - 1
            let onH = a >= 0 && gH[a] && x >= hLo[a] && x <= hHi[a]
            let onV = b >= 0 && gV[b] && y >= vLo[b] && y <= vHi[b]
            if onH || onV {
                rule[i] = 1
                anyRule = true
            }
        }
        if !anyRule { return false }
        let rb = Retouch.bounds(rule, aw, ah)
        Retouch.dilate(&rule, aw, ah, 1, rb)
        var ruleC = an.ruleC ?? [UInt8](repeating: 0, count: nA)
        let rad = max(2, Int(hc.rounded())), half = max(1, tmax / 2)
        for a in 0..<nh where gH[a] {
            hs.band(a, max(hs.a0[a], hLo[a]), min(hs.a1[a], hHi[a]), rad, half, true, aw, ah, &ruleC)
        }
        for b in 0..<nv where gV[b] {
            vs.band(b, max(vs.a0[b], vLo[b]), min(vs.a1[b], vHi[b]), rad, half, false, aw, ah, &ruleC)
        }
        an.ruleC = ruleC
        // chỉ giữ điểm không nhạt hơn hẳn các đường kẻ của bảng (vệt nếp gấp dính vào đường kẻ thì không); làm đậm theo
        // độ đậm trung vị của cả bảng
        let med = lim - ruleDarkSpreadQ
        let frac = Float(med - gainLoQ) / Float(gainHiQ - gainLoQ)
        let gain: Float = 1 + (ruleGain - 1) * max(0, min(1, frac))
        if an.rule == nil {
            an.rule = rule
            an.ruleQ = min(protectQ, lim + 1)
            an.ruleQE = min(protectQ, limE + 1)
            an.ruleGain = gain
        } else {
            an.rule2 = rule
            an.ruleQ2 = min(protectQ, lim + 1)
            an.ruleQE2 = min(protectQ, limE + 1)
            an.ruleGain2 = gain
        }
        if !primary { return true }
        let win = 2 * max(2, Int(hc.rounded())) + 1
        for a in 0..<nh where gH[a] {
            hs.sample(a, max(hs.a0[a], hLo[a]), min(hs.a1[a], hHi[a]), an.stride, win, true, an.hr)
        }
        for b in 0..<nv where gV[b] {
            vs.sample(b, max(vs.a0[b], vLo[b]), min(vs.a1[b], vHi[b]), an.stride, win, false, an.vr)
        }
        return true
    }

    /// Đầu mút chung (đầu, cuối) của các đường còn trong lưới (g): phân vị 1/4 của các đầu a0 và 3/4 của các cuối a1 (làm
    /// tròn về phía trong) — tới một phần tư số đường là vệt nếp gấp chạy dài hơn thì vẫn ra đúng viền bảng.
    static func commonEnds(_ rs: Rules, _ g: [Bool], _ n: Int) -> (Int, Int) {
        var lo = [Int](), hi = [Int]()
        for i in 0..<n where g[i] {
            lo.append(rs.a0[i])
            hi.append(rs.a1[i])
        }
        let m = lo.count
        if m == 0 { return (0, 0) }
        lo.sort()
        hi.sort()
        let q = min(m - 1, (m + 3) / 4)
        return (lo[q], hi[m - 1 - q])
    }

    /// Các đường kẻ dài tìm được trên một hướng: khoảng a0..a1 theo chiều dọc đường, đường tâm cen (cov = 0: thiếu).
    final class Rules {
        var n = 0
        var a0 = [Int](), a1 = [Int]()
        var cen = [[Float]](), cov = [[Int]]()
        /// Độ đậm (trung vị độ sáng nhỏ nhất theo bề ngang nét, 0..255), độ đậm hiệu dụng (trung vị của 255 - tổng độ tối
        /// điểm tối nhất và điểm sát bên tối hơn theo bề ngang nét, không âm) và cờ "đủ thẳng" của từng đường.
        var dark = [Int](), darkE = [Int](), ok = [Bool]()

        func add(_ s: Int, _ e: Int, _ c: [Float], _ v: [Int], _ dk: Int, _ dkE: Int, _ straight: Bool) {
            a0.append(s)
            a1.append(e)
            cen.append(c)
            cov.append(v)
            dark.append(dk)
            darkE.append(dkE)
            ok.append(straight)
            n += 1
        }

        /// Lấy mẫu đường tâm của đường r trong [s, e] (trung vị trượt cửa sổ win, mỗi strd điểm ảnh) vào out.
        func sample(_ r: Int, _ s: Int, _ e: Int, _ strd: Int, _ win: Int, _ horiz: Bool, _ out: Flatten.Lines) {
            let c = cen[r]
            let v = cov[r]
            let base = a0[r]
            var buf = [Float](repeating: 0, count: win)
            let rad = win / 2
            var ln = -1
            for a in stride(from: s + strd / 2, through: e, by: strd) {
                var m = 0
                for t in (a - rad)...(a + rad) {
                    if t < s || t > e || v[t - base] == 0 { continue }
                    buf[m] = c[t - base]
                    m += 1
                }
                if m * 2 < win { continue }
                Flatten.sortSmall(&buf, m)
                let med = (m & 1) == 1 ? buf[m / 2] : (buf[m / 2 - 1] + buf[m / 2]) * 0.5
                if ln < 0 { ln = out.newLine() }
                if horiz {
                    out.add(ln, Float(a), med, 2)
                } else {
                    out.add(ln, med, Float(a), 2)
                }
            }
        }

        /// Đánh dấu vào out (ảnh aw x ah) dải rộng 2 * half + 1 quanh đường tâm của đường r trong [s, e]; đường tâm tại mỗi
        /// vị trí = trung vị các tâm trong cửa sổ +-rad (bỏ chỗ đứt) — chỗ đường kẻ đứt vẫn được phủ, mẩu nét dính vào
        /// đường kẻ không kéo lệch dải.
        func band(_ r: Int, _ s: Int, _ e: Int, _ rad: Int, _ half: Int, _ horiz: Bool, _ aw: Int, _ ah: Int,
                  _ out: inout [UInt8]) {
            let c = cen[r]
            let v = cov[r]
            let base = a0[r]
            var buf = [Float](repeating: 0, count: 2 * rad + 1)
            var a = s
            while a <= e {
                var m = 0
                var t = a - rad
                while t <= a + rad {
                    if !(t < s || t > e || v[t - base] == 0) {
                        buf[m] = c[t - base]
                        m += 1
                    }
                    t += 1
                }
                if m > 0 {
                    Flatten.sortSmall(&buf, m)
                    let mid = Int(buf[m / 2] + 0.5)
                    for d in -half...half {
                        let b = mid + d
                        if horiz {
                            if b >= 0 && b < ah { out[b * aw + a] = 1 }
                        } else if b >= 0 && b < aw {
                            out[a * aw + b] = 1
                        }
                    }
                }
                a += 1
            }
        }
    }

    /// Đường kẻ dài (ngang: horiz = true) trong mặt nạ nét mảnh m: thành phần liên thông trải dài >= minLen, phủ kín
    /// gần hết chiều dài và mỏng. Ghi chỉ số (1..) của đường vào id, đường tâm vào out.
    static func findRules(_ m: [UInt8], _ amin: [UInt8], _ w: Int, _ h: Int, _ horiz: Bool, _ minLen: Int, _ tmax: Int,
                          _ lab: inout [Int], _ queue: inout [Int], _ id: inout [Int], _ out: Rules) {
        var dh = [Int](repeating: 0, count: 256), dhE = [Int](repeating: 0, count: 256)
        let n = w * h
        for i in 0..<n { lab[i] = 0 }
        var cur = 0
        for start in 0..<n {
            if m[start] == 0 || lab[start] != 0 { continue }
            cur += 1
            var head = 0, tail = 0
            queue[tail] = start
            tail += 1
            lab[start] = cur
            var minX = w, maxX = -1, minY = h, maxY = -1
            while head < tail {
                let i = queue[head]
                head += 1
                let x = i % w, y = i / w
                if x < minX { minX = x }
                if x > maxX { maxX = x }
                if y < minY { minY = y }
                if y > maxY { maxY = y }
                for dy in -1...1 {
                    let yy = y + dy
                    if yy < 0 || yy >= h { continue }
                    for dx in -1...1 {
                        let xx = x + dx
                        if xx < 0 || xx >= w { continue }
                        let j = yy * w + xx
                        if m[j] != 0 && lab[j] == 0 {
                            lab[j] = cur
                            queue[tail] = j
                            tail += 1
                        }
                    }
                }
            }
            let a0 = horiz ? minX : minY, a1 = horiz ? maxX : maxY
            let b0 = horiz ? minY : minX, b1 = horiz ? maxY : maxX
            let len = a1 - a0 + 1
            if len < minLen { continue }
            var cen = [Float](repeating: 0, count: len)
            var cov = [Int](repeating: 0, count: len)
            var covered = 0
            for q in 0..<256 {
                dh[q] = 0
                dhE[q] = 0
            }
            let bLim = horiz ? h : w
            for a in a0...a1 {
                var c = 0, mn = 255, bm = -1
                var sum = 0
                for b in b0...b1 {
                    let i = horiz ? b * w + a : a * w + b
                    if lab[i] == cur {
                        c += 1
                        sum += b
                        let q = Int(amin[i])
                        if q < mn {
                            mn = q
                            bm = b
                        }
                    }
                }
                cov[a - a0] = c
                if c > 0 {
                    covered += 1
                    cen[a - a0] = Float(sum) / Float(c)
                    dh[mn] += 1
                    // điểm sát bên (theo bề ngang nét) tối hơn của điểm tối nhất; chỉ nét mảnh (hai điểm cách 2 về hai phía
                    // là giấy) mới được tính độ đậm hiệu dụng — vệt nếp gấp rộng thì lấy đúng điểm tối nhất
                    var qn = 255, far = 255
                    if bm > 0 { qn = Int(amin[horiz ? (bm - 1) * w + a : a * w + bm - 1]) }
                    if bm + 1 < bLim { qn = min(qn, Int(amin[horiz ? (bm + 1) * w + a : a * w + bm + 1])) }
                    if bm > 1 { far = Int(amin[horiz ? (bm - 2) * w + a : a * w + bm - 2]) }
                    if bm + 2 < bLim { far = min(far, Int(amin[horiz ? (bm + 2) * w + a : a * w + bm + 2])) }
                    dhE[far >= looseQ ? 255 - min(255, (255 - mn) + (255 - qn)) : mn] += 1
                }
            }
            if covered * 4 < len * 3 || tail > covered * (tmax + 2) { continue }
            // độ đậm: trung vị; độ nghiêng đầu - cuối (trung bình đường tâm 1/6 đầu và 1/6 cuối) <= 0,25
            var acc = 0, dk = 255
            for q in 0..<256 {
                acc += dh[q]
                if acc * 2 >= covered {
                    dk = q
                    break
                }
            }
            var accE = 0, dkE = 255
            for q in 0..<256 {
                accE += dhE[q]
                if accE * 2 >= covered {
                    dkE = q
                    break
                }
            }
            let part = max(1, len / 6)
            var s0: Float = 0, s1: Float = 0
            var c0 = 0, c1 = 0
            for a in 0..<part {
                if cov[a] > 0 {
                    s0 += cen[a]
                    c0 += 1
                }
                if cov[len - 1 - a] > 0 {
                    s1 += cen[len - 1 - a]
                    c1 += 1
                }
            }
            var straight = false
            if c0 > 0 && c1 > 0 {
                let tilt: Float = abs(s1 / Float(c1) - s0 / Float(c0))
                straight = tilt <= 0.25 * Float(len)
            }
            out.add(a0, a1, cen, cov, dk, dkE, straight)
            let rid = out.n
            for q in 0..<tail { id[queue[q]] = rid }
        }
    }

    // MARK: ước lượng trường dịch chuyển

    /// Dò dòng chữ trên ảnh đã làm sạch (nền trắng) + đường kẻ bảng của an, khớp trường dịch chuyển làm chúng thẳng.
    /// Dòng chữ chạy dọc (trang chụp xoay ngang) thì làm trên ảnh chuyển vị. Nil nếu không đủ dữ liệu hoặc trang đã phẳng.
    static func estimate(_ px: UnsafeMutablePointer<UInt8>, _ w: Int, _ h: Int, _ bpr: Int, _ an: Analysis) -> Field? {
        let k = an.k, aw = an.aw, ah = an.ah
        if min(aw, ah) < minAnalysis || an.hc < 3 { return nil }
        let nA = aw * ah
        // mực chữ: trung bình khối k x k của ảnh đã làm sạch tối hơn 160, trừ đường kẻ bảng và các khối mực màu rõ cỡ con
        // dấu (khung lớn hơn 2,5 cỡ chữ theo cả hai chiều: vòng dấu cạnh một dòng chữ bị ghép nhầm thành đoạn dòng chữ, làm
        // cong trang phẳng); chữ viết bút xanh vẫn được tính — trừ khi bỏ khối màu thì không còn đủ dòng
        var ink = [UInt8](repeating: 0, count: nA)
        var inkC = [UInt8](repeating: 0, count: nA)
        let kk = k * k
        let hasRule = an.rule != nil, hasRule2 = an.rule2 != nil
        let rule = an.rule ?? [], rule2 = an.rule2 ?? []
        var anyColor = false
        for y in 0..<ah {
            for x in 0..<aw {
                var s = 0, sc = 0
                for dy in 0..<k {
                    let row = px + (y * k + dy) * bpr + x * k * 4
                    for dx in 0..<k {
                        let p = row + dx * 4
                        let r = Int(p[0]), g = Int(p[1]), b = Int(p[2])
                        let l = 299 * r + 587 * g + 114 * b
                        s += l
                        let mx = r > g ? (r > b ? r : b) : (g > b ? g : b)
                        let mn = r < g ? (r < b ? r : b) : (g < b ? g : b)
                        sc += mx - mn > 60 ? 255000 : l
                    }
                }
                let i = y * aw + x
                if (!hasRule || rule[i] == 0) && (!hasRule2 || rule2[i] == 0) {
                    if s < 160 * 1000 * kk { ink[i] = 1 }
                    if sc < 160 * 1000 * kk { inkC[i] = 1 }
                    if ink[i] != inkC[i] { anyColor = true }
                }
            }
        }
        if anyColor { anyColor = keepSmallColor(ink, &inkC, aw, ah, 2.5 * an.hc) }
        var tl = Lines()
        var nt = -1
        if anyColor {
            nt = textLines(inkC, aw, ah, an.hc, tl)
            if nt >= 3 {
                ink = inkC
            } else {
                tl = Lines()
                nt = -1
            }
        }
        inkC = []
        if nt < 0 { nt = textLines(ink, aw, ah, an.hc, tl) }
        // hướng dòng chữ: thử cả ảnh chuyển vị (cỡ chữ đo theo chiều ngang); hướng đúng cho dòng dài hơn và mượt hơn hẳn
        var inkT = [UInt8](repeating: 0, count: nA)
        for y in 0..<ah {
            for x in 0..<aw { inkT[x * ah + y] = ink[y * aw + x] }
        }
        let hcT: Float = an.hcT > 0 ? an.hcT : an.hc
        let tlT = Lines()
        let ntT = textLines(inkT, ah, aw, hcT, tlT)
        let rot = lineScore(tlT) > 1.5 * lineScore(tl)
        let strd = rot ? max(4, Int((hcT * 1.25).rounded())) : an.stride
        let hl = Lines(), vl = Lines()
        let nh: Int
        if !rot {
            hl.append(an.hr, false)
            nh = hl.count
            hl.append(tl, false)
            hl.pitch = tl.pitch
            vl.append(an.vr, false)
        } else {
            hl.append(an.vr, true)
            nh = hl.count
            hl.append(tlT, false)
            hl.pitch = tlT.pitch
            vl.append(an.hr, true)
        }
        let fw = rot ? ah : aw, fh = rot ? aw : ah
        let gs = max(8, Int((Float(max(aw, ah)) / Float(gridCells)).rounded()))
        let gw = (fw + gs - 1) / gs + 1, gh = (fh + gs - 1) / gs + 1
        let N = gw * gh
        var dyF = [Double](repeating: 0, count: N), dxF = [Double](repeating: 0, count: N)
        let mx = fitField(fw, fh, gs, gw, gh, hl, nh, vl, strd, &dxF, &dyF)
        if !(mx >= minShift * Double(max(aw, ah))) { return nil }
        let f = Field()
        f.step = Float(gs * k)
        f.ox = Float(k - 1) / 2
        let kd = Double(k)
        var fdx = [Float](repeating: 0, count: N), fdy = [Float](repeating: 0, count: N)
        if !rot {
            f.gw = gw
            f.gh = gh
            for i in 0..<N {
                fdx[i] = Float(dxF[i] * kd)
                fdy[i] = Float(dyF[i] * kd)
            }
            f.hrules = nh
            f.vrules = vl.count
        } else {
            // chuyển vị trường về toạ độ ảnh: nút (i, j) <- nút (j, i) của ảnh chuyển vị, đổi vai dx / dy
            f.gw = gh
            f.gh = gw
            let fgw = gh, fgh = gw
            for j in 0..<fgh {
                for i in 0..<fgw {
                    fdx[j * fgw + i] = Float(dyF[i * gw + j] * kd)
                    fdy[j * fgw + i] = Float(dxF[i * gw + j] * kd)
                }
            }
            f.hrules = vl.count
            f.vrules = nh
        }
        f.dx = fdx
        f.dy = fdy
        f.lines = rot ? ntT : nt
        f.maxShift = Float(mx * kd)
        f.rotated = rot
        return f
    }

    /// Khớp trường (toạ độ ảnh phân tích fw x fh, lưới gw x gh bước gs) từ đường ngang hl (nh đường kẻ đầu, còn lại dòng
    /// chữ) và đường dọc vl. Ghi vào dxF, dyF (đã nhân hệ số thu nhỏ nếu cần để không gập); trả về dịch chuyển lớn nhất,
    /// 0 nếu không đủ dữ liệu / khớp không tin cậy.
    static func fitField(_ fw: Int, _ fh: Int, _ gs: Int, _ gw: Int, _ gh: Int, _ hl: Lines, _ nh: Int, _ vl: Lines,
                         _ strd: Int, _ dxF: inout [Double], _ dyF: inout [Double]) -> Double {
        if hl.count < 3 { return 0 }
        let N = gw * gh
        let fgs = Float(gs)
        // 1) trường dọc từ dòng chữ + đường kẻ ngang (vị trí ngang lấy đúng toạ độ mẫu)
        var pu = Array(hl.xs[0..<hl.n])
        fitLines(hl, gw, gh, gs, pu, &dyF, true)
        // các đoạn chữ cách quãng trên cùng một dòng (vd. "NGƯỜI LẬP ... THỦ TRƯỞNG") -> một dòng, khớp lại
        if hl.pitch > 0 && mergeLines(hl, nh, 0.3 * hl.pitch, Float(strd)) { fitLines(hl, gw, gh, gs, pu, &dyF, true) }
        // 2) trường ngang từ đường kẻ dọc
        if vl.count > 0 {
            var pv = [Float](repeating: 0, count: vl.n)
            for i in 0..<vl.n { pv[i] = outV(dyF, gw, gh, fgs, vl.xs[i], vl.ys[i]) }
            fitLines(vl, gw, gh, gs, pv, &dxF, false)
            // 3) khớp lại trường dọc với vị trí ngang đã hiệu chỉnh
            let cs = hl.cs ?? []
            for i in 0..<hl.n {
                var u = hl.xs[i]
                for _ in 0..<2 { u = hl.xs[i] - Float(interp(dxF, gw, gh, fgs, u, cs[hl.line[i]])) }
                pu[i] = u
            }
            fitLines(hl, gw, gh, gs, pu, &dyF, true)
        }
        // phần lớn mẫu bị loại: dữ liệu mâu thuẫn (không phải dòng chữ / bảng), không nắn
        if hl.kept < 0.5 { return 0 }
        // vùng xa mọi mẫu (lề trống, vùng không nhận ra dòng): trường tắt dần về 0 thay vì ngoại suy
        fade(hl, vl, gw, gh, gs, &dxF, &dyF)
        // giới hạn độ lớn; không gập (thu nhỏ trường nếu cần); trang đã phẳng thì bỏ qua
        let lim: Float = 0.08 * Float(max(fw, fh))
        let hi = Double(lim), lo = Double(-lim)
        for i in 0..<N {
            if dyF[i] > hi { dyF[i] = hi }
            if dyF[i] < lo { dyF[i] = lo }
            if dxF[i] > hi { dxF[i] = hi }
            if dxF[i] < lo { dxF[i] = lo }
        }
        var scale = 1.0
        var tries = 0
        while tries < 3 && !foldFree(dxF, dyF, gw, gh, gs, scale) {
            scale *= 0.5
            tries += 1
        }
        if !foldFree(dxF, dyF, gw, gh, gs, scale) { return 0 }
        var mx = 0.0
        for i in 0..<N {
            dxF[i] *= scale
            dyF[i] *= scale
            let a = abs(dyF[i]), b = abs(dxF[i])
            if a > mx { mx = a }
            if b > mx { mx = b }
        }
        return mx
    }

    /// Số ô lưới quanh mẫu gần nhất mà trường giữ nguyên; xa hơn fadeEnd ô thì bằng 0.
    static let fadeStart = 3, fadeEnd = 8

    /// Nhân trường với hệ số theo khoảng cách (số ô, 8 hướng) từ nút tới nút gần nhất có mẫu đang được dùng:
    /// <= fadeStart: 1; >= fadeEnd: 0; ở giữa giảm tuyến tính.
    static func fade(_ hl: Lines, _ vl: Lines, _ gw: Int, _ gh: Int, _ gs: Int, _ dxF: inout [Double], _ dyF: inout [Double]) {
        let N = gw * gh
        var dist = [Int](repeating: -1, count: N)
        var queue = [Int](repeating: 0, count: N)
        var tail = 0
        let fgs = Float(gs)
        for pass in 0..<2 {
            let ln = pass == 0 ? hl : vl
            for i in 0..<ln.n {
                if ln.wt[i] <= 0 { continue }
                var gx = floorI(ln.xs[i] / fgs + 0.5), gy = floorI(ln.ys[i] / fgs + 0.5)
                if gx < 0 { gx = 0 }
                if gx > gw - 1 { gx = gw - 1 }
                if gy < 0 { gy = 0 }
                if gy > gh - 1 { gy = gh - 1 }
                let o = gy * gw + gx
                if dist[o] < 0 {
                    dist[o] = 0
                    queue[tail] = o
                    tail += 1
                }
            }
        }
        var head = 0
        while head < tail {
            let i = queue[head]
            head += 1
            let x = i % gw, y = i / gw
            for dy in -1...1 {
                let yy = y + dy
                if yy < 0 || yy >= gh { continue }
                for dx in -1...1 {
                    let xx = x + dx
                    if xx < 0 || xx >= gw { continue }
                    let j = yy * gw + xx
                    if dist[j] >= 0 { continue }
                    dist[j] = dist[i] + 1
                    queue[tail] = j
                    tail += 1
                }
            }
        }
        for i in 0..<N {
            let dd = dist[i]
            if dd < 0 || dd >= fadeEnd {
                dxF[i] = 0
                dyF[i] = 0
            } else if dd > fadeStart {
                let f = Double(fadeEnd - dd) / Double(fadeEnd - fadeStart)
                dxF[i] *= f
                dyF[i] *= f
            }
        }
    }

    // MARK: hàm phụ: làm sạch, cỡ chữ, dòng chữ

    /// Điểm được giữ: lõi nét / điểm lan tới được (bit 4), hoặc viền hơi tối nằm sát các điểm đó.
    @inline(__always) private static func keep(_ lq: [UInt8], _ cls: [UInt8], _ near: [UInt8], _ i: Int) -> Bool {
        if (cls[i] & 16) != 0 { return true }
        return near[i] != 0 && Int(lq[i]) < weakQ
    }

    @inline(__always) private static func idx(_ v: Float, _ scale: Int, _ n: Int) -> Int {
        let i = javaInt(v * Float(scale))
        if i < 0 { return 0 }
        if i >= n { return n - 1 }
        return i
    }

    /// Độ đậm phổ biến nhất (0..255) của tâm nét chữ trên trang: mốt của các điểm cực tiểu địa phương tối hơn 0,62
    /// (làm mượt +-5 mức); -1 nếu quá ít (trang trắng / ảnh).
    static func inkMode(_ lq: [UInt8], _ w: Int, _ h: Int) -> Int {
        if w < 3 || h < 3 { return -1 }
        var hist = [Int](repeating: 0, count: 256)
        var tot = 0
        for y in 1..<(h - 1) {
            let off = y * w
            for x in 1..<(w - 1) {
                let i = off + x
                let q = lq[i]
                if Int(q) >= modeLimitQ { continue }
                // chỉ cực tiểu địa phương (không lớn hơn 8 điểm lân cận)
                let up = i - w, dn = i + w
                if q > lq[i - 1] || q > lq[i + 1] || q > lq[up] || q > lq[dn] { continue }
                if q > lq[up - 1] || q > lq[up + 1] || q > lq[dn - 1] || q > lq[dn + 1] { continue }
                hist[Int(q)] += 1
                tot += 1
            }
        }
        if tot < 200 { return -1 }
        var best = -1, bi = 0
        for i in 0..<modeLimitQ {
            var s = 0
            for j in (i - 5)...(i + 5) where j >= 0 && j < modeLimitQ { s += hist[j] }
            if s > best {
                best = s
                bi = i
            }
        }
        return bi
    }

    /// Cụm nét nhạt có dạng chữ trên lưới ô d x d: thành phần liên thông 8 hướng của các ô có điểm tối hơn tc (ngưỡng hơi
    /// lỏng hơn ngưỡng lõi, để vệt nếp gấp đứt quãng nối liền lại) hoặc mực màu. Cụm được tính nếu gọn (cạnh khung <=
    /// maxDim điểm ảnh, cỡ chữ / từ) và không phải một vạch mảnh, thẳng, dài hơn longLine điểm ảnh (mảnh vệt nếp gấp).
    /// Trả về mảng ô (1 = thuộc cụm dạng chữ).
    static func clusters(_ lq: [UInt8], _ cls: [UInt8], _ w: Int, _ h: Int, _ tc: Int, _ d: Int, _ maxDim: Int,
                         _ longLine: Float) -> [UInt8] {
        let bw = (w + d - 1) / d, bh = (h + d - 1) / d
        let nb = bw * bh
        var blk = [UInt8](repeating: 0, count: nb)
        for y in 0..<h {
            let off = y * w, boff = (y / d) * bw
            for x in 0..<w where Int(lq[off + x]) < tc || (cls[off + x] & 1) != 0 {
                blk[boff + x / d] = 1
            }
        }
        var keepB = [UInt8](repeating: 0, count: nb)
        var seen = [UInt8](repeating: 0, count: nb)
        var queue = [Int](repeating: 0, count: nb)
        for start in 0..<nb {
            if blk[start] == 0 || seen[start] != 0 { continue }
            var head = 0, tail = 0
            queue[tail] = start
            tail += 1
            seen[start] = 1
            var minX = bw, maxX = -1, minY = bh, maxY = -1
            var sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0
            while head < tail {
                let i = queue[head]
                head += 1
                let x = i % bw, y = i / bw
                if x < minX { minX = x }
                if x > maxX { maxX = x }
                if y < minY { minY = y }
                if y > maxY { maxY = y }
                sx += x
                sy += y
                sxx += x * x
                syy += y * y
                sxy += x * y
                for dy in -1...1 {
                    let yy = y + dy
                    if yy < 0 || yy >= bh { continue }
                    for dx in -1...1 {
                        let xx = x + dx
                        if xx < 0 || xx >= bw { continue }
                        let j = yy * bw + xx
                        if blk[j] != 0 && seen[j] == 0 {
                            seen[j] = 1
                            queue[tail] = j
                            tail += 1
                        }
                    }
                }
            }
            let span = max(maxX - minX + 1, maxY - minY + 1)
            if span * d > maxDim { continue }
            if Float(span * d) > longLine {
                // vạch mảnh thẳng: phương sai theo hướng hẹp rất nhỏ so với hướng dài (tỷ số trị riêng > 30)
                let nq = Double(tail)
                let mx = Double(sx) / nq, my = Double(sy) / nq
                let cxx = Double(sxx) / nq - mx * mx, cyy = Double(syy) / nq - my * my, cxy = Double(sxy) / nq - mx * my
                let tr = cxx + cyy, det = cxx * cyy - cxy * cxy
                let disc = max(0.0, tr * tr * 0.25 - det).squareRoot()
                let l1 = tr * 0.5 + disc, l2 = tr * 0.5 - disc
                if l1 > 30.0 * max(l2, 0.0833) { continue }
            }
            for q in 0..<tail { keepB[queue[q]] = 1 }
        }
        return keepB
    }

    /// Đưa trở lại inkC các thành phần liên thông (8 hướng) của mực chỉ có màu (ink và không inkC) có khung không vượt big
    /// theo ít nhất một chiều (chữ viết bút màu, nét ký); chỉ khối lớn theo cả hai chiều (con dấu) bị bỏ. Trả về true nếu
    /// còn khối bị bỏ.
    static func keepSmallColor(_ ink: [UInt8], _ inkC: inout [UInt8], _ w: Int, _ h: Int, _ big: Float) -> Bool {
        let n = w * h
        var seen = [UInt8](repeating: 0, count: n)
        var queue = [Int](repeating: 0, count: n)
        var any = false
        for start in 0..<n {
            if ink[start] == 0 || inkC[start] != 0 || seen[start] != 0 { continue }
            var head = 0, tail = 0
            queue[tail] = start
            tail += 1
            seen[start] = 1
            var x0 = w, x1 = -1, y0 = h, y1 = -1
            while head < tail {
                let i = queue[head]
                head += 1
                let x = i % w, y = i / w
                if x < x0 { x0 = x }
                if x > x1 { x1 = x }
                if y < y0 { y0 = y }
                if y > y1 { y1 = y }
                for dy in -1...1 {
                    let yy = y + dy
                    if yy < 0 || yy >= h { continue }
                    for dx in -1...1 {
                        let xx = x + dx
                        if xx < 0 || xx >= w { continue }
                        let j = yy * w + xx
                        if ink[j] != 0 && inkC[j] == 0 && seen[j] == 0 {
                            seen[j] = 1
                            queue[tail] = j
                            tail += 1
                        }
                    }
                }
            }
            if Float(x1 - x0 + 1) > big && Float(y1 - y0 + 1) > big {
                any = true
                continue
            }
            for q in 0..<tail { inkC[queue[q]] = 1 }
        }
        return any
    }

    /// Ô thuộc vạch mảnh, thẳng, dài hơn longLine điểm ảnh (thành phần liên thông 8 hướng của các ô blk; tỷ số trị riêng >
    /// 30, như clusters). Trả về mảng ô (1 = thuộc vạch).
    static func lineBlocks(_ blk: [UInt8], _ bw: Int, _ bh: Int, _ d: Int, _ longLine: Float) -> [UInt8] {
        let nb = bw * bh
        var out = [UInt8](repeating: 0, count: nb)
        var seen = [UInt8](repeating: 0, count: nb)
        var queue = [Int](repeating: 0, count: nb)
        for start in 0..<nb {
            if blk[start] == 0 || seen[start] != 0 { continue }
            var head = 0, tail = 0
            queue[tail] = start
            tail += 1
            seen[start] = 1
            var minX = bw, maxX = -1, minY = bh, maxY = -1
            var sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0
            while head < tail {
                let i = queue[head]
                head += 1
                let x = i % bw, y = i / bw
                if x < minX { minX = x }
                if x > maxX { maxX = x }
                if y < minY { minY = y }
                if y > maxY { maxY = y }
                sx += x
                sy += y
                sxx += x * x
                syy += y * y
                sxy += x * y
                for dy in -1...1 {
                    let yy = y + dy
                    if yy < 0 || yy >= bh { continue }
                    for dx in -1...1 {
                        let xx = x + dx
                        if xx < 0 || xx >= bw { continue }
                        let j = yy * bw + xx
                        if blk[j] != 0 && seen[j] == 0 {
                            seen[j] = 1
                            queue[tail] = j
                            tail += 1
                        }
                    }
                }
            }
            let span = max(maxX - minX + 1, maxY - minY + 1)
            if Float(span * d) <= longLine { continue }
            let nq = Double(tail)
            let mx = Double(sx) / nq, my = Double(sy) / nq
            let cxx = Double(sxx) / nq - mx * mx, cyy = Double(syy) / nq - my * my, cxy = Double(sxy) / nq - mx * my
            let tr = cxx + cyy, det = cxx * cyy - cxy * cxy
            let disc = max(0.0, tr * tr * 0.25 - det).squareRoot()
            let l1 = tr * 0.5 + disc, l2 = tr * 0.5 - disc
            if l1 <= 30.0 * max(l2, 0.0833) { continue }
            for q in 0..<tail { out[queue[q]] = 1 }
        }
        return out
    }

    /// Lan 8 hướng, tối đa lim bước, từ các ô có mực màu rõ (col = 2) qua các ô hơi có màu (col = 1). Trả về mảng ô
    /// (khác 0 = tới được: số bước + 1, tối đa 255), nil nếu không có ô mực màu rõ nào.
    static func colorReach(_ col: [UInt8], _ bw: Int, _ bh: Int, _ lim: Int) -> [UInt8]? {
        let nb = bw * bh
        var queue = [Int]()
        var out = [UInt8]()
        var tail = 0
        for i in 0..<nb where col[i] == 2 {
            if out.isEmpty {
                out = [UInt8](repeating: 0, count: nb)
                queue = [Int](repeating: 0, count: nb)
            }
            out[i] = 1
            queue[tail] = i
            tail += 1
        }
        if out.isEmpty { return nil }
        var head = 0
        while head < tail {
            let i = queue[head]
            head += 1
            let dd = Int(out[i])
            if dd > lim { continue }
            let x = i % bw, y = i / bw
            for dy in -1...1 {
                let yy = y + dy
                if yy < 0 || yy >= bh { continue }
                for dx in -1...1 {
                    let xx = x + dx
                    if xx < 0 || xx >= bw { continue }
                    let j = yy * bw + xx
                    if col[j] == 0 || out[j] != 0 { continue }
                    out[j] = UInt8(min(255, dd + 1))
                    queue[tail] = j
                    tail += 1
                }
            }
        }
        return out
    }

    /// Lan qua các ô có điểm hơi tối (bs >= 1), 8 hướng: từ ô lõi đậm (bs = 3) tối đa lim bước, từ ô lõi nhạt (bs = 2)
    /// tối đa limFaint bước. Trả về mảng ô (1 = tới được).
    /// Điểm (x, y) thuộc đường kẻ bảng của an (m1 / m2: ô phân tích của điểm nằm trong mặt nạ chặt / lỏng): 1 — mặt nạ chặt,
    /// 2 — mặt nạ lỏng, 0 — không. Mực màu rõ (con dấu, chữ ký đè lên đường kẻ) không tính là đường kẻ. Đường kẻ mảnh ở ảnh
    /// nhỏ nằm vắt qua 2 hàng điểm ảnh (mỗi hàng chỉ nhạt): tính cả điểm sát bên tối hơn theo bề ngang nét (độ đậm hiệu dụng
    /// qe) — chỉ điểm không màu, đủ tối (tối hơn tq) và thuộc nét mảnh (hai điểm cách 2 về hai phía là giấy: vệt nếp gấp
    /// rộng chạm / vắt qua đường kẻ không được tính).
    static func ruleKind(_ lq: [UInt8], _ cls: [UInt8], _ w: Int, _ h: Int, _ x: Int, _ y: Int, _ m1: Bool, _ m2: Bool,
                         _ an: Analysis, _ tq: Int) -> Int {
        let i = y * w + x
        let q = Int(lq[i])
        let f = Int(cls[i])
        if q >= protectQ || (f & 1) != 0 { return 0 }
        if !m1 && !m2 { return 0 }
        var qe = 255
        if q < tq && (f & 2) == 0 {
            var qn = 255
            var thin = false
            if (y < 2 || Int(lq[i - 2 * w]) >= looseQ) && (y + 2 >= h || Int(lq[i + 2 * w]) >= looseQ) {
                thin = true
                if y > 0 { qn = min(qn, Int(lq[i - w])) }
                if y + 1 < h { qn = min(qn, Int(lq[i + w])) }
            }
            if (x < 2 || Int(lq[i - 2]) >= looseQ) && (x + 2 >= w || Int(lq[i + 2]) >= looseQ) {
                thin = true
                if x > 0 { qn = min(qn, Int(lq[i - 1])) }
                if x + 1 < w { qn = min(qn, Int(lq[i + 1])) }
            }
            if thin { qe = 255 - min(255, (255 - q) + (255 - qn)) }
        }
        if m1 && (q < an.ruleQ || qe < an.ruleQE) { return 1 }
        if m2 && (q < an.ruleQ2 || qe < an.ruleQE2) { return 2 }
        return 0
    }

    /// Mặt nạ mới = m nới theo hình chữ nhật: bán kính rx theo chiều ngang, ry theo chiều dọc.
    static func dilateXY(_ m: [UInt8], _ w: Int, _ h: Int, _ rx: Int, _ ry: Int) -> [UInt8] {
        var t = [UInt8](repeating: 0, count: w * h)
        for y in 0..<h {
            let off = y * w
            var last = -(1 << 20)
            for x in 0..<w {
                if m[off + x] != 0 { last = x }
                if x - last <= rx { t[off + x] = 1 }
            }
            last = 1 << 20
            var x = w - 1
            while x >= 0 {
                if m[off + x] != 0 { last = x }
                if last - x <= rx { t[off + x] = 1 }
                x -= 1
            }
        }
        var o = [UInt8](repeating: 0, count: w * h)
        for x in 0..<w {
            var last = -(1 << 20)
            for y in 0..<h {
                if t[y * w + x] != 0 { last = y }
                if y - last <= ry { o[y * w + x] = 1 }
            }
            last = 1 << 20
            var y = h - 1
            while y >= 0 {
                if t[y * w + x] != 0 { last = y }
                if last - y <= ry { o[y * w + x] = 1 }
                y -= 1
            }
        }
        return o
    }

    static func grow(_ bs: [UInt8], _ bw: Int, _ bh: Int, _ lim: Int, _ limFaint: Int) -> [UInt8] {
        let nb = bw * bh
        var out = [UInt8](repeating: 0, count: nb)
        var dist = [UInt8](repeating: 0, count: nb)
        var queue = [Int](repeating: 0, count: nb)
        for pass in 0..<2 {
            let src: UInt8 = pass == 0 ? 3 : 2
            let lm = pass == 0 ? lim : limFaint
            var head = 0, tail = 0
            for i in 0..<nb {
                dist[i] = 0
                if bs[i] == src {
                    dist[i] = 1
                    queue[tail] = i
                    tail += 1
                }
            }
            while head < tail {
                let i = queue[head]
                head += 1
                out[i] = 1
                let dd = Int(dist[i])
                if dd > lm { continue }
                let x = i % bw, y = i / bw
                for dy in -1...1 {
                    let yy = y + dy
                    if yy < 0 || yy >= bh { continue }
                    for dx in -1...1 {
                        let xx = x + dx
                        if xx < 0 || xx >= bw { continue }
                        let j = yy * bw + xx
                        if bs[j] == 0 || dist[j] != 0 { continue }
                        // bản Java lưu (byte) (dd + 1) rồi đọc & 255: dd <= lim <= 250 nên vừa UInt8
                        dist[j] = UInt8(truncatingIfNeeded: dd + 1)
                        queue[tail] = j
                        tail += 1
                    }
                }
            }
        }
        return out
    }

    /// Chiều cao điển hình của ký tự (phân vị 60% chiều cao khung thành phần cỡ chữ); 0 nếu quá ít chữ. widthOut: bề
    /// rộng điển hình theo cùng cách (cỡ chữ khi trang xoay ngang), 0 nếu quá ít.
    static func textHeight(_ ink: [UInt8], _ w: Int, _ h: Int, _ lab: inout [Int], _ queue: inout [Int],
                           _ widthOut: inout Float) -> Float {
        let n = w * h
        var hist = [Int](repeating: 0, count: h + 1)
        var histW = [Int](repeating: 0, count: w + 1)
        var cnt = 0, cntW = 0
        for i in 0..<n { lab[i] = 0 }
        for start in 0..<n {
            if ink[start] == 0 || lab[start] != 0 { continue }
            var head = 0, tail = 0
            queue[tail] = start
            tail += 1
            lab[start] = 1
            var minX = w, maxX = -1, minY = h, maxY = -1
            while head < tail {
                let i = queue[head]
                head += 1
                let x = i % w, y = i / w
                if x < minX { minX = x }
                if x > maxX { maxX = x }
                if y < minY { minY = y }
                if y > maxY { maxY = y }
                for dy in -1...1 {
                    let yy = y + dy
                    if yy < 0 || yy >= h { continue }
                    for dx in -1...1 {
                        let xx = x + dx
                        if xx < 0 || xx >= w { continue }
                        let j = yy * w + xx
                        if ink[j] != 0 && lab[j] == 0 {
                            lab[j] = 1
                            queue[tail] = j
                            tail += 1
                        }
                    }
                }
            }
            let ch = maxY - minY + 1, cw = maxX - minX + 1
            if tail >= 6 && ch >= 4 && ch <= h / 10 && cw <= 4 * ch {
                hist[ch] += 1
                cnt += 1
            }
            if tail >= 6 && cw >= 4 && cw <= w / 10 && ch <= 4 * cw {
                histW[cw] += 1
                cntW += 1
            }
        }
        widthOut = 0
        if cntW >= 25 {
            let needW = (cntW * 6 + 9) / 10
            var accW = 0
            for v in 0...w {
                accW += histW[v]
                if accW >= needW {
                    widthOut = Float(v)
                    break
                }
            }
        }
        if cnt < 25 { return 0 }
        let need = (cnt * 6 + 9) / 10
        var acc = 0
        for v in 0...h {
            acc += hist[v]
            if acc >= need { return Float(v) }
        }
        return 0
    }

    /// Độ dài đoạn mực liên tục theo hàng (hr) và theo cột (vr) chứa mỗi điểm mực.
    static func runLengths(_ ink: [UInt8], _ w: Int, _ h: Int, _ hr: inout [Int], _ vr: inout [Int]) {
        for y in 0..<h {
            let off = y * w
            var x = 0
            while x < w {
                if ink[off + x] == 0 {
                    x += 1
                    continue
                }
                let s = x
                while x < w && ink[off + x] != 0 { x += 1 }
                for q in s..<x { hr[off + q] = x - s }
            }
        }
        for x in 0..<w {
            var y = 0
            while y < h {
                if ink[y * w + x] == 0 {
                    y += 1
                    continue
                }
                let s = y
                while y < h && ink[y * w + x] != 0 { y += 1 }
                for q in s..<y { vr[q * w + x] = y - s }
            }
        }
    }

    /// Sắp xếp chèn (mảng nhỏ).
    static func sortSmall(_ a: inout [Float], _ n: Int) {
        var i = 1
        while i < n {
            let v = a[i]
            var j = i - 1
            while j >= 0 && a[j] > v {
                a[j + 1] = a[j]
                j -= 1
            }
            a[j + 1] = v
            i += 1
        }
    }

    /// Dòng chữ: chia trang thành các dải dọc hẹp, tìm đỉnh của lược đồ chiếu ngang trong mỗi dải (tâm dòng chữ),
    /// rồi nối đỉnh của các dải liền kề thành đường (dự đoán theo độ dốc). Trả về số dòng chữ tìm được.
    static func textLines(_ ink: [UInt8], _ w: Int, _ h: Int, _ hc: Float, _ out: Lines) -> Int {
        let sw = max(8, min(48, Int((2.5 * hc).rounded())))
        let strd = max(4, sw / 2)
        let ns = (w - sw) / strd + 1
        if ns < 3 { return 0 }
        let m = max(1, Int((hc / 3).rounded()))
        let nmsR = max(2, Int((0.4 * hc).rounded()))
        let win = 2 * m + 1
        let minP = max(1, (sw * win * win * 6 + 50) / 100)
        var prof = [Int](repeating: 0, count: h), t1 = [Int](repeating: 0, count: h), t2 = [Int](repeating: 0, count: h)
        // đỉnh: (dải, y) — bản Java còn lưu độ mạnh của đỉnh nhưng không dùng tới
        var pS = [Int](), pY = [Float]()
        // đỉnh "mảnh": quanh đỉnh, không cột nào của dải có quá thinH điểm mực (dòng chấm, gạch chân của biểu mẫu, nét gạch
        // ngang — không có thân chữ). Vị trí đo được của nó (mép dưới lược đồ đã làm trơn) lệch khỏi chân chữ của nhãn đứng
        // trước cùng dòng ("Họ và tên: ......"): chung một đường thì bước khớp trường coi chỗ chuyển nhãn -> dòng chấm là
        // dòng bị gãy và nắn cong cả trang phẳng. Các đỉnh vẫn được nối thành một chuỗi như trước, nhưng mẫu mảnh và mẫu
        // chữ của chuỗi thành hai đường riêng (mỗi đường một vị trí đích).
        var pK = [Bool]()
        let thinH = max(2, Int((0.45 * hc).rounded()))
        var np = 0
        var pFirst = [Int](repeating: 0, count: ns + 1)
        for s in 0..<ns {
            pFirst[s] = np
            let x0 = s * strd
            for y in 0..<h {
                var c = 0
                let off = y * w + x0
                for x in 0..<sw where ink[off + x] != 0 { c += 1 }
                prof[y] = c
            }
            boxSum(prof, &t1, h, m)
            boxSum(t1, &t2, h, m)
            for y in stride(from: 1, to: h - 1, by: 1) {
                let v = t2[y]
                if v < minP || v <= t2[y - 1] || v < t2[y + 1] { continue }
                var top = true
                var qq = max(0, y - nmsR)
                let qEnd = min(h - 1, y + nmsR)
                while qq <= qEnd && top {
                    if t2[qq] > v || (t2[qq] == v && qq < y) { top = false }
                    qq += 1
                }
                if !top { continue }
                // vị trí dòng = mép dưới của dải chữ (lược đồ giảm còn nửa đỉnh, gần chân chữ): ổn định hơn vị trí
                // cực đại với chữ to (nét ngang / dấu thanh tạo nhiều đỉnh phụ); không tới được nửa đỉnh thì lấy đỉnh
                var cy = Float(y)
                let half = v / 2
                for q in (y + 1)..<h {
                    if t2[q] > t2[q - 1] { break }
                    if t2[q] <= half {
                        cy = Float(q - 1) + Float(t2[q - 1] - half) / Float(t2[q - 1] - t2[q])
                        break
                    }
                }
                var thin = true
                let ya = max(0, y - 2 * m), yb = min(h - 1, y + 2 * m)
                var x = 0
                while x < sw && thin {
                    var c = 0
                    for q in ya...yb where ink[q * w + x0 + x] != 0 { c += 1 }
                    if c > thinH { thin = false }
                    x += 1
                }
                pS.append(s)
                pY.append(cy)
                pK.append(thin)
                np += 1
            }
        }
        pFirst[ns] = np
        // khoảng cách dòng: trung vị khoảng cách giữa hai đỉnh kề nhau trong cùng dải
        var dh = [Int](repeating: 0, count: h + 1)
        var dc = 0
        for i in stride(from: 0, to: np - 1, by: 1) {
            if pS[i + 1] != pS[i] { continue }
            let d = pY[i + 1] - pY[i]
            if d < hc || d > 5 * hc { continue }
            dh[javaInt(d + 0.5)] += 1
            dc += 1
        }
        var pitch: Float = 1.8 * hc
        if dc >= 10 {
            var acc = 0
            for v in 0...h {
                acc += dh[v]
                if acc * 2 >= dc {
                    pitch = Float(v)
                    break
                }
            }
        }
        out.pitch = pitch
        // dung sai nối đỉnh: nhỏ hơn khoảng cách tới hàng dấu thanh của chữ to (tránh nối nhầm zíc zắc)
        let tol = min(0.35 * pitch, 0.7 * hc)
        // nối đỉnh thành dòng: dòng đang mở = (x cuối, y cuối, độ dốc, dải cuối)
        var act = [Int](repeating: 0, count: np + 1)
        var ax = [Float](repeating: 0, count: np + 1), ay = [Float](repeating: 0, count: np + 1)
        var asl = [Float](repeating: 0, count: np + 1)
        var aLast = [Int](repeating: 0, count: np + 1)
        var aLine = [Int](repeating: 0, count: np + 1)
        var aCnt = [Int](repeating: 0, count: np + 1)
        var na = 0
        // mẫu tạm của từng dòng (theo chỉ số dòng tạm), chỉ đưa vào out nếu đủ dài
        var sLine = [Int](repeating: 0, count: np)
        var sX = [Float](repeating: 0, count: np), sY = [Float](repeating: 0, count: np)
        var sK = [Bool](repeating: false, count: np)
        var nsamp = 0
        var nTmp = 0
        var keys = [Int64]()
        var usedA = [Bool](repeating: false, count: np + 1)
        var usedP = [Bool](repeating: false, count: np + 1)
        for s in 0..<ns {
            let xc = Float(s * strd) + Float(sw - 1) / 2
            let p0 = pFirst[s], p1 = pFirst[s + 1]
            // ghép cặp (dòng đang mở, đỉnh) theo sai lệch dự đoán tăng dần
            keys.removeAll(keepingCapacity: true)
            for a in 0..<na {
                let li = act[a]
                if s - aLast[li] > 3 { continue }
                let pred = ay[li] + asl[li] * (xc - ax[li])
                for p in p0..<p1 {
                    let d = abs(pY[p] - pred)
                    if d > tol { continue }
                    keys.append((Int64(javaInt(d * 1024)) << 40) | (Int64(a) << 20) | Int64(p - p0))
                }
            }
            keys.sort()
            let nk = keys.count
            for a in 0..<na { usedA[a] = false }
            for p in p0..<p1 { usedP[p - p0] = false }
            for q in 0..<nk {
                let a = Int((keys[q] >> 20) & 0xFFFFF), p = Int(keys[q] & 0xFFFFF)
                if usedA[a] || usedP[p] { continue }
                usedA[a] = true
                usedP[p] = true
                let li = act[a]
                let y = pY[p0 + p]
                var sl = (y - ay[li]) / (xc - ax[li])
                if aCnt[li] > 1 { sl = 0.5 * asl[li] + 0.5 * sl }
                if sl > 0.5 { sl = 0.5 }
                if sl < -0.5 { sl = -0.5 }
                asl[li] = sl
                ax[li] = xc
                ay[li] = y
                aLast[li] = s
                aCnt[li] += 1
                sLine[nsamp] = aLine[li]
                sX[nsamp] = xc
                sY[nsamp] = y
                sK[nsamp] = pK[p0 + p]
                nsamp += 1
            }
            for p in p0..<p1 {
                if usedP[p - p0] { continue }
                let li = na
                act[na] = li
                na += 1
                ax[li] = xc
                ay[li] = pY[p]
                asl[li] = 0
                aLast[li] = s
                aCnt[li] = 1
                aLine[li] = nTmp
                nTmp += 1
                sLine[nsamp] = aLine[li]
                sX[nsamp] = xc
                sY[nsamp] = pY[p]
                sK[nsamp] = pK[p]
                nsamp += 1
            }
        }
        // mỗi chuỗi: mẫu chữ và mẫu mảnh thành hai đường riêng; giữ đường có >= 3 mẫu, đánh lại chỉ số
        var cnt = [Int](repeating: 0, count: nTmp), cntK = [Int](repeating: 0, count: nTmp)
        for i in 0..<nsamp {
            if sK[i] { cntK[sLine[i]] += 1 } else { cnt[sLine[i]] += 1 }
        }
        var map = [Int](repeating: -1, count: nTmp), mapK = [Int](repeating: -1, count: nTmp)
        var lines = 0
        for t in 0..<nTmp {
            if cnt[t] >= 3 {
                map[t] = out.newLine(false)
                lines += 1
            }
            if cntK[t] >= 3 {
                mapK[t] = out.newLine(true)
                lines += 1
            }
        }
        for i in 0..<nsamp {
            let t = sK[i] ? mapK[sLine[i]] : map[sLine[i]]
            if t >= 0 { out.add(t, sX[i], sY[i], 1) }
        }
        return lines
    }

    /// Điểm "giống dòng chữ" của tập đường: số mẫu trung bình mỗi đường chia cho độ gồ ghề (trung bình |sai phân bậc hai|
    /// của vị trí dọc theo từng đường, tối thiểu 0,05). Hướng đúng của trang cho đường dài và mượt; 0 nếu không đủ mẫu.
    static func lineScore(_ ln: Lines) -> Double {
        if ln.count == 0 || ln.n == 0 { return 0 }
        var p1 = [Float](repeating: 0, count: ln.count), p2 = [Float](repeating: 0, count: ln.count)
        var seen = [Int](repeating: 0, count: ln.count)
        var sum = 0.0
        var rc = 0
        for i in 0..<ln.n {
            let j = ln.line[i]
            let y = ln.ys[i]
            if seen[j] >= 2 {
                let d2: Float = y - 2 * p1[j] + p2[j]
                sum += Double(abs(d2))
                rc += 1
            }
            p2[j] = p1[j]
            p1[j] = y
            seen[j] += 1
        }
        if rc == 0 { return 0 }
        return (Double(ln.n) / Double(ln.count)) / max(0.05, sum / Double(rc))
    }

    /// Tổng trượt cửa sổ [i - r, i + r] (ngoài mảng = 0).
    static func boxSum(_ a: [Int], _ o: inout [Int], _ n: Int, _ r: Int) {
        var s = 0
        var k = 0
        while k <= r && k < n {
            s += a[k]
            k += 1
        }
        for i in 0..<n {
            o[i] = s
            let outIdx = i - r, inIdx = i + r + 1
            if outIdx >= 0 { s -= a[outIdx] }
            if inIdx < n { s += a[inIdx] }
        }
    }

    // MARK: khớp trường trên lưới

    /// Tập mẫu của các đường (dòng chữ / đường kẻ): mẫu i thuộc đường line[i], toạ độ (xs, ys), trọng số wt.
    final class Lines {
        var count = 0
        var n = 0
        var line = [Int]()
        var xs = [Float](), ys = [Float](), wt = [Float]()
        /// Vị trí đích (hằng số) của từng đường sau khi khớp.
        var cs: [Float]? = nil
        /// Khoảng cách dòng chữ (điểm ảnh phân tích).
        var pitch: Float = 0
        /// Tỷ lệ trọng số mẫu còn được dùng sau lần khớp gần nhất.
        var kept: Float = 1
        /// Đường "mảnh": các mẫu của nó đo theo dòng chấm / gạch chân của biểu mẫu (xem textLines), thấp hơn vị trí đo theo
        /// chân chữ — không gộp (mergeLines) với đoạn dòng chữ thường nằm cùng hàng. Luôn có đúng count phần tử.
        var thin = [Bool]()

        func newLine() -> Int {
            return newLine(false)
        }

        func newLine(_ thinLine: Bool) -> Int {
            thin.append(thinLine)
            let c = count
            count += 1
            return c
        }

        func add(_ ln: Int, _ x: Float, _ y: Float, _ weight: Float) {
            line.append(ln)
            xs.append(x)
            ys.append(y)
            wt.append(weight)
            n += 1
        }

        /// Thêm toàn bộ mẫu của o (đánh lại chỉ số đường nối tiếp); swap: đổi x <-> y (ảnh chuyển vị).
        func append(_ o: Lines, _ swap: Bool) {
            let base = count
            for i in 0..<o.n { add(base + o.line[i], swap ? o.ys[i] : o.xs[i], swap ? o.xs[i] : o.ys[i], o.wt[i]) }
            for j in 0..<o.count { _ = newLine(o.thin[j]) }
        }
    }

    /// Giá trị trường D (lưới gw x gh, bước gs) tại (u, v), nội suy song tuyến tính, ngoài lưới lấy nút biên.
    static func interp(_ D: [Double], _ gw: Int, _ gh: Int, _ gs: Float, _ u: Float, _ v: Float) -> Double {
        let fu = u / gs, fv = v / gs
        var i0 = floorI(fu), j0 = floorI(fv)
        var tu = fu - Float(i0), tv = fv - Float(j0)
        if i0 < 0 { i0 = 0; tu = 0 }
        if i0 > gw - 2 { i0 = gw - 2; tu = 1 }
        if j0 < 0 { j0 = 0; tv = 0 }
        if j0 > gh - 2 { j0 = gh - 2; tv = 1 }
        let n = j0 * gw + i0
        // (1 - tu) tính bằng float rồi mới đổi sang double, như bản Java
        let a = D[n] * Double(1 - tu) + D[n + 1] * Double(tu)
        let b = D[n + gw] * Double(1 - tu) + D[n + gw + 1] * Double(tu)
        return a * Double(1 - tv) + b * Double(tv)
    }

    /// Toạ độ dọc trên ảnh ra của điểm (x, y) ảnh vào theo trường dọc dyF: v + dy(x, v) = y (lặp điểm bất động).
    static func outV(_ dyF: [Double], _ gw: Int, _ gh: Int, _ gs: Float, _ x: Float, _ y: Float) -> Float {
        var v = y
        for _ in 0..<3 { v = y - Float(interp(dyF, gw, gh, gs, x, v)) }
        return v
    }

    /// Khớp trường một chiều D trên lưới cho tập đường ln: với mẫu i của đường j,
    /// D(pu, pv) + c[j] = toạ độ quan sát (ys nếu horiz, xs nếu không). Vị trí trên ảnh ra: đường ngang (horiz) có
    /// pu = pos[i] (truyền vào), pv = c[j]; đường dọc có pu = c[j], pv = pos[i]. Lặp 3 lần (cập nhật vị trí, loại
    /// mẫu lệch). Kết quả: D (đã khởi đầu từ giá trị truyền vào) và ln.cs.
    static func fitLines(_ ln: Lines, _ gw: Int, _ gh: Int, _ gs: Int, _ pos: [Float], _ D: inout [Double], _ horiz: Bool) {
        let n = ln.n, nl = ln.count
        let obs = horiz ? ln.ys : ln.xs
        let line = ln.line
        var wt = Array(ln.wt[0..<n])
        var c = [Double](repeating: 0, count: nl)
        var pu = [Float](repeating: 0, count: n), pv = [Float](repeating: 0, count: n)
        let fgs = Float(gs)
        // khởi đầu: hằng số của đường = trung bình (quan sát - D)
        meanOffsets(ln, D, gw, gh, gs, pos, obs, wt, &c, horiz)
        for outer in 0..<3 {
            for i in 0..<n {
                if horiz {
                    pu[i] = pos[i]
                    pv[i] = Float(c[line[i]])
                } else {
                    pu[i] = Float(c[line[i]])
                    pv[i] = pos[i]
                }
            }
            solve(gw, gh, fgs, nl, line, pu, pv, obs, wt, n, &D, &c)
            if outer == 2 { break }
            // loại mẫu lệch nhiều (dò nhầm, chữ to / hình): ngưỡng theo trung vị độ lệch tuyệt đối
            var res = [Float]()
            res.reserveCapacity(n)
            for i in 0..<n {
                if wt[i] <= 0 { continue }
                let e = interp(D, gw, gh, fgs, pu[i], pv[i]) + c[line[i]] - Double(obs[i])
                res.append(Float(abs(e)))
            }
            let m = res.count
            if m == 0 { break }
            res.sort()
            let med = res[m / 2]
            let thr: Float = max(1, 5 * med)
            var se = [Double](repeating: 0, count: nl)
            var cnt = [Int](repeating: 0, count: nl)
            for i in 0..<n {
                if wt[i] <= 0 { continue }
                let e = interp(D, gw, gh, fgs, pu[i], pv[i]) + c[line[i]] - Double(obs[i])
                if abs(e) > Double(thr) {
                    wt[i] = 0
                } else {
                    se[line[i]] += e * e
                    cnt[line[i]] += 1
                }
            }
            // loại cả đường không thể làm thẳng nhất quán (con dấu, chữ ký, hình vẽ, nối nhầm): sai số trung bình lớn
            var rms = [Float]()
            for j in 0..<nl where cnt[j] >= 3 { rms.append(Float((se[j] / Double(cnt[j])).squareRoot())) }
            let nr = rms.count
            if nr == 0 { break }
            rms.sort()
            let lim: Float = max(lineLim, 3 * rms[nr / 2])
            for i in 0..<n {
                let j = line[i]
                if cnt[j] < 3 || (se[j] / Double(cnt[j])).squareRoot() > Double(lim) { wt[i] = 0 }
            }
        }
        var cs = [Float](repeating: 0, count: nl)
        for j in 0..<nl { cs[j] = Float(c[j]) }
        ln.cs = cs
        var w0 = 0.0, w1 = 0.0
        for i in 0..<n {
            w0 += Double(ln.wt[i])
            w1 += Double(wt[i])
        }
        ln.kept = w0 > 0 ? Float(w1 / w0) : 0
    }

    static func meanOffsets(_ ln: Lines, _ D: [Double], _ gw: Int, _ gh: Int, _ gs: Int, _ pos: [Float], _ obs: [Float],
                            _ wt: [Float], _ c: inout [Double], _ horiz: Bool) {
        let nl = ln.count
        let fgs = Float(gs)
        var sw = [Double](repeating: 0, count: nl)
        for j in 0..<nl { c[j] = 0 }
        for i in 0..<ln.n {
            let j = ln.line[i]
            c[j] += Double(obs[i]) * Double(wt[i])
            sw[j] += Double(wt[i])
        }
        for j in 0..<nl { c[j] = sw[j] > 0 ? c[j] / sw[j] : 0 }
        // trừ D tại vị trí xấp xỉ
        var s2 = [Double](repeating: 0, count: nl)
        for i in 0..<ln.n {
            let j = ln.line[i]
            let u = horiz ? pos[i] : Float(c[j]), v = horiz ? Float(c[j]) : pos[i]
            s2[j] += (Double(obs[i]) - interp(D, gw, gh, fgs, u, v)) * Double(wt[i])
        }
        for j in 0..<nl { c[j] = sw[j] > 0 ? s2[j] / sw[j] : c[j] }
    }

    /// Gộp các đoạn dòng chữ (chỉ số >= first) nằm trên cùng một dòng nhưng cách quãng xa: vị trí đích sau khi khớp
    /// chênh nhau <= tol và không chồng nhau theo chiều ngang (cho phép chồng <= overlap). Trả về true nếu có gộp.
    static func mergeLines(_ ln: Lines, _ first: Int, _ tol: Float, _ overlap: Float) -> Bool {
        let nl = ln.count
        guard let cs = ln.cs, nl - first >= 2 else { return false }
        var x0 = [Float](repeating: Float.greatestFiniteMagnitude, count: nl)
        var x1 = [Float](repeating: -Float.greatestFiniteMagnitude, count: nl)
        for i in 0..<ln.n {
            let j = ln.line[i]
            if ln.xs[i] < x0[j] { x0[j] = ln.xs[i] }
            if ln.xs[i] > x1[j] { x1[j] = ln.xs[i] }
        }
        var root = [Int](repeating: 0, count: nl)
        for j in 0..<nl { root[j] = j }
        var any = false
        for a in first..<nl {
            if x1[a] < x0[a] { continue }
            for b in (a + 1)..<nl {
                if x1[b] < x0[b] || root[a] == root[b] { continue }
                if ln.thin[a] != ln.thin[b] { continue }
                if abs(cs[a] - cs[b]) > tol { continue }
                let ra = root[a], rb = root[b]
                var ok = true
                var p = first
                while p < nl && ok {
                    if root[p] == ra {
                        var q = first
                        while q < nl && ok {
                            if root[q] == rb {
                                if abs(cs[p] - cs[q]) > tol {
                                    ok = false
                                } else if min(x1[p], x1[q]) - max(x0[p], x0[q]) > overlap {
                                    ok = false
                                }
                            }
                            q += 1
                        }
                    }
                    p += 1
                }
                if !ok { continue }
                for q in first..<nl where root[q] == rb { root[q] = ra }
                any = true
            }
        }
        if !any { return false }
        // đánh lại chỉ số liên tiếp theo thứ tự xuất hiện
        var map = [Int](repeating: -1, count: nl)
        var m = 0
        for j in 0..<nl {
            let r = root[j]
            if map[r] < 0 {
                map[r] = m
                // (mọi đường của một nhóm cùng loại; m <= j nên chưa ghi đè cờ nào còn phải đọc)
                ln.thin[m] = ln.thin[j]
                m += 1
            }
        }
        for i in 0..<ln.n { ln.line[i] = map[root[ln.line[i]]] }
        ln.count = m
        ln.thin.removeSubrange(m...)
        return true
    }

    /// Giải bình phương tối thiểu có điều chuẩn bằng gradient liên hợp, ẩn z = [D (gw*gh nút); c (nl hằng số)]:
    /// min sum wt*(B D + c[line] - obs)^2 + lambdaBend*|uốn D|^2 + lambdaStretch*|grad D|^2 + mu*|D|^2.
    static func solve(_ gw: Int, _ gh: Int, _ gs: Float, _ nl: Int, _ line: [Int], _ pu: [Float], _ pv: [Float],
                      _ obs: [Float], _ wt: [Float], _ n: Int, _ D: inout [Double], _ c: inout [Double]) {
        let N = gw * gh
        let Z = N + nl
        var nd = [Int](repeating: 0, count: n)
        var w00 = [Double](repeating: 0, count: n), w10 = [Double](repeating: 0, count: n)
        var w01 = [Double](repeating: 0, count: n), w11 = [Double](repeating: 0, count: n)
        for i in 0..<n {
            let fu = pu[i] / gs, fv = pv[i] / gs
            var i0 = floorI(fu), j0 = floorI(fv)
            var tu = fu - Float(i0), tv = fv - Float(j0)
            if i0 < 0 { i0 = 0; tu = 0 }
            if i0 > gw - 2 { i0 = gw - 2; tu = 1 }
            if j0 < 0 { j0 = 0; tv = 0 }
            if j0 > gh - 2 { j0 = gh - 2; tv = 1 }
            nd[i] = j0 * gw + i0
            let du = Double(tu), dv = Double(tv)
            w00[i] = (1.0 - du) * (1.0 - dv)
            w10[i] = du * (1.0 - dv)
            w01[i] = (1.0 - du) * dv
            w11[i] = du * dv
        }
        var z = [Double](repeating: 0, count: Z), b = [Double](repeating: 0, count: Z)
        var r = [Double](repeating: 0, count: Z), p = [Double](repeating: 0, count: Z), q = [Double](repeating: 0, count: Z)
        for i in 0..<N { z[i] = D[i] }
        for j in 0..<nl { z[N + j] = c[j] }
        for i in 0..<n {
            if wt[i] <= 0 { continue }
            let o = Double(obs[i]) * Double(wt[i])
            let a = nd[i]
            b[a] += w00[i] * o
            b[a + 1] += w10[i] * o
            b[a + gw] += w01[i] * o
            b[a + gw + 1] += w11[i] * o
            b[N + line[i]] += o
        }
        mul(z, &q, gw, gh, nl, line, nd, w00, w10, w01, w11, wt, n)
        var rr = 0.0, bb = 0.0
        for i in 0..<Z {
            r[i] = b[i] - q[i]
            p[i] = r[i]
            rr += r[i] * r[i]
            bb += b[i] * b[i]
        }
        let tol = bb * 1e-14
        var it = 0
        while it < cgIters && rr > tol {
            mul(p, &q, gw, gh, nl, line, nd, w00, w10, w01, w11, wt, n)
            var pq = 0.0
            for i in 0..<Z { pq += p[i] * q[i] }
            if !(pq > 0) { break }
            let alpha = rr / pq
            var rn = 0.0
            for i in 0..<Z {
                z[i] += alpha * p[i]
                r[i] -= alpha * q[i]
                rn += r[i] * r[i]
            }
            let beta = rn / rr
            rr = rn
            for i in 0..<Z { p[i] = r[i] + beta * p[i] }
            it += 1
        }
        for i in 0..<N { D[i] = z[i] }
        for j in 0..<nl { c[j] = z[N + j] }
    }

    /// q = A z (ma trận chuẩn của bài toán bình phương tối thiểu trong solve).
    static func mul(_ z: [Double], _ q: inout [Double], _ gw: Int, _ gh: Int, _ nl: Int, _ line: [Int], _ nd: [Int],
                    _ w00: [Double], _ w10: [Double], _ w01: [Double], _ w11: [Double], _ wt: [Float], _ n: Int) {
        let N = gw * gh
        let Z = N + nl
        for i in 0..<Z { q[i] = 0 }
        for i in 0..<n {
            if wt[i] <= 0 { continue }
            let a = nd[i]
            var s = w00[i] * z[a] + w10[i] * z[a + 1] + w01[i] * z[a + gw] + w11[i] * z[a + gw + 1] + z[N + line[i]]
            s *= Double(wt[i])
            q[a] += w00[i] * s
            q[a + 1] += w10[i] * s
            q[a + gw] += w01[i] * s
            q[a + gw + 1] += w11[i] * s
            q[N + line[i]] += s
        }
        let lb = lambdaBend, ls = lambdaStretch
        for j in 0..<gh {
            let o = j * gw
            for i in stride(from: 1, to: gw - 1, by: 1) {
                let t = (z[o + i - 1] - 2 * z[o + i] + z[o + i + 1]) * lb
                q[o + i - 1] += t
                q[o + i] -= 2 * t
                q[o + i + 1] += t
            }
            for i in stride(from: 0, to: gw - 1, by: 1) {
                let t = (z[o + i + 1] - z[o + i]) * ls
                q[o + i] -= t
                q[o + i + 1] += t
            }
        }
        for j in stride(from: 1, to: gh - 1, by: 1) {
            for i in 0..<gw {
                let o = j * gw + i
                let t = (z[o - gw] - 2 * z[o] + z[o + gw]) * lb
                q[o - gw] += t
                q[o] -= 2 * t
                q[o + gw] += t
            }
        }
        for j in stride(from: 0, to: gh - 1, by: 1) {
            for i in 0..<gw {
                let o = j * gw + i
                let t = (z[o + gw] - z[o]) * ls
                q[o] -= t
                q[o + gw] += t
            }
        }
        for j in stride(from: 0, to: gh - 1, by: 1) {
            for i in stride(from: 0, to: gw - 1, by: 1) {
                let o = j * gw + i
                let t = (z[o] - z[o + 1] - z[o + gw] + z[o + gw + 1]) * (2 * lb)
                q[o] += t
                q[o + 1] -= t
                q[o + gw] -= t
                q[o + gw + 1] += t
            }
        }
        for i in 0..<N { q[i] += mu * z[i] }
        for j in 0..<nl { q[N + j] += 1e-9 * z[N + j] }
    }

    /// Ánh xạ (u, v) -> (u + s*dx, v + s*dy) không gập: định thức Jacobi trên mọi ô lưới trong [0,5; 2].
    static func foldFree(_ dx: [Double], _ dy: [Double], _ gw: Int, _ gh: Int, _ gs: Int, _ s: Double) -> Bool {
        let g = Double(gs)
        for j in stride(from: 0, to: gh - 1, by: 1) {
            for i in stride(from: 0, to: gw - 1, by: 1) {
                let o = j * gw + i
                let xu = (dx[o + 1] - dx[o]) * s / g, xv = (dx[o + gw] - dx[o]) * s / g
                let yu = (dy[o + 1] - dy[o]) * s / g, yv = (dy[o + gw] - dy[o]) * s / g
                let det = (1 + xu) * (1 + yv) - xv * yu
                if det < 0.5 || det > 2.0 { return false }
            }
        }
        return true
    }

    // MARK: nắn ảnh

    /// Nắn ảnh theo trường f (song tuyến tính, điểm lấy mẫu ngoài ảnh = trắng). Đọc từ bản sao liền (w*4 byte mỗi hàng)
    /// của ảnh vào, ghi từng hàng tại px + y*bpr (byte đệm cuối hàng giữ nguyên).
    static func remap(_ px: UnsafeMutablePointer<UInt8>, _ w: Int, _ h: Int, _ bpr: Int, _ f: Field) {
        var none = [UInt8]()
        remap(px, w, h, bpr, f, &none)
    }

    /// mask (w x h; rỗng = không có): nắn cùng trường — điểm ra nhận mức lớn nhất của bốn điểm vào dùng để nội suy (trọng
    /// số khác 0); ngoài ảnh = 0.
    static func remap(_ px: UnsafeMutablePointer<UInt8>, _ w: Int, _ h: Int, _ bpr: Int, _ f: Field, _ mask: inout [UInt8]) {
        if w < 2 || h < 2 { return }
        let gw = f.gw, gh = f.gh
        if gw < 2 || gh < 2 || f.dx.count < gw * gh || f.dy.count < gw * gh || !(f.step > 0) { return }
        let useMask = mask.count >= w * h
        let msrc = useMask ? mask : [UInt8]()
        let rowBytes = w * 4
        let src = UnsafeMutablePointer<UInt8>.allocate(capacity: rowBytes * h)
        defer { src.deallocate() }
        for y in 0..<h { memcpy(src + y * rowBytes, px + y * bpr, rowBytes) }
        let fdx = f.dx, fdy = f.dy
        let ox = f.ox
        var rdx = [Float](repeating: 0, count: gw), rdy = [Float](repeating: 0, count: gw)
        let inv = 1 / f.step
        for v in 0..<h {
            let fv = (Float(v) - ox) * inv
            var j0 = floorI(fv)
            var tv = fv - Float(j0)
            if j0 < 0 { j0 = 0; tv = 0 }
            if j0 > gh - 2 { j0 = gh - 2; tv = 1 }
            let o0 = j0 * gw, o1 = o0 + gw
            for i in 0..<gw {
                rdx[i] = fdx[o0 + i] * (1 - tv) + fdx[o1 + i] * tv
                rdy[i] = fdy[o0 + i] * (1 - tv) + fdy[o1 + i] * tv
            }
            let row = px + v * bpr
            for u in 0..<w {
                let fu = (Float(u) - ox) * inv
                var i0 = floorI(fu)
                var tu = fu - Float(i0)
                if i0 < 0 { i0 = 0; tu = 0 }
                if i0 > gw - 2 { i0 = gw - 2; tu = 1 }
                let sx = Float(u) + (rdx[i0] * (1 - tu) + rdx[i0 + 1] * tu)
                let sy = Float(v) + (rdy[i0] * (1 - tu) + rdy[i0 + 1] * tu)
                sample(src, w, h, sx, sy, row + u * 4)
                if useMask { mask[v * w + u] = sampleMask(msrc, w, h, sx, sy) }
            }
        }
    }

    /// Lấy mẫu song tuyến tính (trọng số 8 bit) từ ảnh liền src (w*4 byte mỗi hàng), ngoài ảnh = trắng; ghi RGBA vào out.
    @inline(__always)
    private static func sample(_ src: UnsafePointer<UInt8>, _ w: Int, _ h: Int, _ sx: Float, _ sy: Float,
                               _ out: UnsafeMutablePointer<UInt8>) {
        if !(sx > -1 && sy > -1 && sx < Float(w) && sy < Float(h)) {
            out[0] = 255; out[1] = 255; out[2] = 255; out[3] = 255
            return
        }
        let x0 = floorI(sx), y0 = floorI(sy)
        var ax = javaInt((sx - Float(x0)) * 256), ay = javaInt((sy - Float(y0)) * 256)
        if ax > 256 { ax = 256 }
        if ay > 256 { ay = 256 }
        for ch in 0..<3 {
            let a = pick(src, w, h, x0, y0, ch), b = pick(src, w, h, x0 + 1, y0, ch)
            let c = pick(src, w, h, x0, y0 + 1, ch), d = pick(src, w, h, x0 + 1, y0 + 1, ch)
            let top = a * (256 - ax) + b * ax, bot = c * (256 - ax) + d * ax
            let v = (top * (256 - ay) + bot * ay + 32768) >> 16
            out[ch] = UInt8(truncatingIfNeeded: v)
        }
        out[3] = 255
    }

    /// Mặt nạ tại điểm lấy mẫu (sx, sy): mức lớn nhất trong bốn điểm có trọng số nội suy khác 0; ngoài ảnh = 0.
    @inline(__always)
    private static func sampleMask(_ m: [UInt8], _ w: Int, _ h: Int, _ sx: Float, _ sy: Float) -> UInt8 {
        if !(sx > -1 && sy > -1 && sx < Float(w) && sy < Float(h)) { return 0 }
        let x0 = floorI(sx), y0 = floorI(sy)
        let ax = javaInt((sx - Float(x0)) * 256), ay = javaInt((sy - Float(y0)) * 256)
        let x1 = ax > 0 ? x0 + 1 : x0, y1 = ay > 0 ? y0 + 1 : y0
        var best: UInt8 = 0
        var yy = y0
        while yy <= y1 {
            if yy >= 0 && yy < h {
                var xx = x0
                while xx <= x1 {
                    if xx >= 0 && xx < w && m[yy * w + xx] > best { best = m[yy * w + xx] }
                    xx += 1
                }
            }
            yy += 1
        }
        return best
    }

    /// Kênh ch (0 R, 1 G, 2 B) của điểm (x, y) trong ảnh liền src; ngoài ảnh = trắng.
    @inline(__always)
    private static func pick(_ src: UnsafePointer<UInt8>, _ w: Int, _ h: Int, _ x: Int, _ y: Int, _ ch: Int) -> Int {
        if x < 0 || y < 0 || x >= w || y >= h { return 255 }
        return Int(src[(y * w + x) * 4 + ch])
    }
}
