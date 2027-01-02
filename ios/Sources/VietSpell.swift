import Foundation

/// Sửa lỗi chính tả tiếng Việt trong chữ do bộ nhận dạng trả về (Vision / ML Kit đọc sai dấu: "chãt" -> "chất",
/// "khong" -> "không", "Sõ" -> "Số", "thlét" -> "thiết", "Iớn" -> "lớn", "iCông" -> "Công", "2O26" -> "2026"...).
///
/// Mô hình kênh nhiễu trên từng âm tiết, giải mã cả dòng một lúc (Viterbi): ứng viên là các âm tiết của từ điển cùng chữ cái
/// gốc với chữ đọc được + các biến thể nhầm chữ hay gặp của bộ nhận dạng; chi phí (số nguyên, -100 log10 xác suất) = tần suất
/// âm tiết + chi phí kênh (mất / nhầm dấu) - thưởng từ ghép với âm tiết bên cạnh - thưởng âm tiết đã có ở chỗ khác trên trang.
/// Âm tiết đúng chính tả chỉ bị đổi khi phương án khác hơn hẳn và có ngữ cảnh ủng hộ; chữ không phải tiếng Việt và số giữ
/// nguyên; tên riêng / địa danh ngoài từ điển ("Đắk Lắk", "Bắc Kạn", "Krông Pắc", "Ia Grai") trông y như chữ đọc sai nên
/// phương án phỏng đoán (speculative) chỉ được chọn khi là từ ghép với âm tiết chắc chắn bên cạnh; văn bản không dấu
/// (skipUnaccented) để nguyên. Dữ liệu: Resources/vispell.txt (tests/tools/gen_viet_spell.py).
///
/// Port 1-1 của core/VietSpell.java (chỉ dùng Foundation; CI đối chiếu từng ký tự với bản Java): chỉ số học số nguyên, sắp
/// xếp có thứ tự toàn phần, chuỗi duyệt theo mã Unicode (unicodeScalars) như codePointAt của Java.
final class VietSpell {

    // MARK: bảng chữ cái

    /// Nguyên âm tiếng Việt: 12 họ (chữ gốc + dấu phụ), mỗi họ 6 thanh: ngang, huyền, sắc, hỏi, ngã, nặng.
    static let famLo = ["aàáảãạ", "ăằắẳẵặ", "âầấẩẫậ", "eèéẻẽẹ", "êềếểễệ", "iìíỉĩị", "oòóỏõọ", "ôồốổỗộ",
                        "ơờớởỡợ", "uùúủũụ", "ưừứửữự", "yỳýỷỹỵ"].map { $0.unicodeScalars.map { Int($0.value) } }
    static let famUp = ["AÀÁẢÃẠ", "ĂẰẮẲẴẶ", "ÂẦẤẨẪẬ", "EÈÉẺẼẸ", "ÊỀẾỂỄỆ", "IÌÍỈĨỊ", "OÒÓỎÕỌ", "ÔỒỐỔỖỘ",
                        "ƠỜỚỞỠỢ", "UÙÚỦŨỤ", "ƯỪỨỬỮỰ", "YỲÝỶỸỴ"].map { $0.unicodeScalars.map { Int($0.value) } }
    static let famBase = "aaaeeiooouuy".unicodeScalars.map { Int($0.value) - 97 }
    /// Dấu phụ: 0 không, 1 trăng (ă), 2 mũ (â ê ô), 3 râu (ơ ư), 4 gạch (đ).
    static let famMod = [0, 1, 2, 0, 2, 0, 0, 2, 3, 0, 3, 0]
    /// Chữ Latinh có dấu KHÔNG thuộc tiếng Việt mà bộ nhận dạng trả về thay cho chữ có dấu tiếng Việt: coi là chữ gốc
    /// tương ứng, dấu chưa biết (thêm chi phí cForeign).
    static let foreignLo = "äåāąǎçćčĉċďëēėęěĕğĝġģîïīįıĭǐľĺļłñńňņöőøōŏǒŕřśšşŝťţüűūůŭųûǔÿŷźžż".unicodeScalars.map { Int($0.value) }
    static let foreignUp = "ÄÅĀĄǍÇĆČĈĊĎËĒĖĘĚĔĞĜĠĢÎÏĪĮİĬǏĽĹĻŁÑŃŇŅÖŐØŌŎǑŔŘŚŠŞŜŤŢÜŰŪŮŬŲÛǓŸŶŹŽŻ".unicodeScalars.map { Int($0.value) }
    static let foreignBase = "aaaaacccccdeeeeeeggggiiiiiiillllnnnnoooooorrssssttuuuuuuuuyyzzz".unicodeScalars.map { Int($0.value) - 97 }

    /// Thông tin một chữ cái (số nguyên): chữ gốc 0..25 | dấu phụ << 5 | thanh << 8 | cờ.
    static let shMod = 5, shTone = 8
    static let fUpper = 1 << 11, fForeign = 1 << 12, fLetter = 1 << 13
    /// Chữ cái của biến thể đã thay chữ (I -> l, m <-> n...): dấu ở vị trí này không tính.
    static let fFree = 1 << 14
    static let tableN = 0x1F00
    static let infoTable: [Int] = {
        var t = [Int](repeating: 0, count: tableN)
        for c in 97...122 {
            t[c] = fLetter | (c - 97)
            t[c - 32] = fLetter | fUpper | (c - 97)
        }
        for f in 0..<12 {
            let b = famBase[f]
            for tn in 0..<6 {
                t[famLo[f][tn]] = fLetter | b | (famMod[f] << shMod) | (tn << shTone)
                t[famUp[f][tn]] = fLetter | fUpper | b | (famMod[f] << shMod) | (tn << shTone)
            }
        }
        t[0x111] = fLetter | 3 | (4 << shMod)
        t[0x110] = fLetter | fUpper | 3 | (4 << shMod)
        // Ð (eth hoa) trông y hệt Đ
        t[0xD0] = t[0x110]
        for i in 0..<foreignLo.count {
            let b = foreignBase[i]
            t[foreignLo[i]] = fLetter | fForeign | b
            t[foreignUp[i]] = fLetter | fForeign | fUpper | b
        }
        // ð (eth thường): đ đọc sai
        t[0xF0] = fLetter | fForeign | 3 | (4 << shMod)
        return t
    }()

    @inline(__always) static func info(_ cp: Int) -> Int {
        return cp >= 0 && cp < tableN ? infoTable[cp] : 0
    }

    /// Ký tự là chữ cái trong bảng chữ của bộ sửa (chữ tiếng Việt, chữ Latinh có dấu bộ nhận dạng hay trả về nhầm).
    static func isLetter(_ cp: Int) -> Bool {
        return (info(cp) & fLetter) != 0
    }

    @inline(__always) static func baseOf(_ l: Int) -> Int { return l & 31 }
    @inline(__always) static func modOf(_ l: Int) -> Int { return (l >> shMod) & 7 }
    @inline(__always) static func toneOf(_ l: Int) -> Int { return (l >> shTone) & 7 }

    @inline(__always) static func vowel(_ b: Int) -> Bool {
        return b == 0 || b == 4 || b == 8 || b == 14 || b == 20 || b == 24
    }

    /// Mã Unicode của chữ (gốc, dấu phụ, thanh, hoa / thường).
    static func glyph(_ b: Int, _ mod: Int, _ tone: Int, _ upper: Bool) -> Int {
        if vowel(b) {
            for f in 0..<12 where famBase[f] == b && famMod[f] == mod {
                return upper ? famUp[f][tone] : famLo[f][tone]
            }
            return 97 + b
        }
        if mod == 4 { return upper ? 0x110 : 0x111 }
        return upper ? 65 + b : 97 + b
    }

    // MARK: chính tả âm tiết

    static let onsetSet: Set<String> = ["", "b", "c", "ch", "d", "D", "g", "gh", "gi", "h", "k", "kh", "l", "m", "n", "ng", "ngh",
                                        "nh", "p", "ph", "qu", "r", "s", "t", "th", "tr", "v", "x"]
    static let codaSet: Set<String> = ["", "c", "ch", "m", "n", "ng", "nh", "p", "t"]

    /// Phụ âm (đ viết là "D") của các chữ ls[from, to); nil nếu có nguyên âm / chữ có dấu khác.
    static func consonants(_ ls: [Int], _ from: Int, _ to: Int) -> String? {
        var sb = String.UnicodeScalarView()
        var k = from
        while k < to {
            let b = baseOf(ls[k]), m = modOf(ls[k])
            if m == 4 && b == 3 {
                sb.append("D")
            } else if m == 0 {
                sb.append(Unicode.Scalar(UInt8(97 + b)))
            } else {
                return nil
            }
            k += 1
        }
        return String(sb)
    }

    /// Phân tích âm tiết (các chữ ls[0, n), chữ thường): (đầu nhóm nguyên âm << 8) | cuối nhóm nguyên âm; -1 nếu phụ âm đầu /
    /// âm cuối không hợp lệ hoặc sai quy tắc c / k, g / gh, ng / ngh. Không xét vần và thanh.
    static func parse(_ ls: [Int], _ n: Int) -> Int {
        var i = 0
        while i < n && !vowel(baseOf(ls[i])) { i += 1 }
        if i == n || i > 3 { return -1 }
        guard var on = consonants(ls, 0, i) else { return -1 }
        if on == "g" && baseOf(ls[i]) == 8 && modOf(ls[i]) == 0 && i + 1 < n && vowel(baseOf(ls[i + 1])) {
            i += 1
            on = "gi"
        } else if on == "q" {
            if baseOf(ls[i]) != 20 || modOf(ls[i]) != 0 || i + 1 >= n || !vowel(baseOf(ls[i + 1])) { return -1 }
            i += 1
            on = "qu"
        }
        if !onsetSet.contains(on) { return -1 }
        var j = i
        while j < n && vowel(baseOf(ls[j])) { j += 1 }
        if j - i > 3 || n - j > 2 { return -1 }
        guard let coda = consonants(ls, j, n), codaSet.contains(coda) else { return -1 }
        let v0 = baseOf(ls[i])
        let front = v0 == 4 || v0 == 8 || v0 == 24
        if on == "k" && !front { return -1 }
        if on == "c" && front { return -1 }
        if (on == "gh" || on == "ngh") && !(v0 == 4 || v0 == 8) { return -1 }
        if (on == "g" || on == "ng") && v0 == 4 { return -1 }
        if on == "ng" && v0 == 8 { return -1 }
        return (i << 8) | j
    }

    /// Vần (nhóm nguyên âm + âm cuối, có dấu phụ, không thanh) dạng khoá.
    static func rhymeKey(_ ls: [Int], _ n: Int, _ from: Int) -> String {
        var sb = String.UnicodeScalarView()
        var k = from
        while k < n {
            sb.append(Unicode.Scalar(UInt8(97 + baseOf(ls[k]))))
            k += 1
        }
        sb.append("|")
        k = from
        while k < n {
            sb.append(Unicode.Scalar(UInt8(48 + modOf(ls[k]))))
            k += 1
        }
        return String(sb)
    }

    /// Vị trí dấu thanh chuẩn (kiểu mới): nguyên âm có dấu phụ cuối cùng; một nguyên âm; có âm cuối -> nguyên âm cuối; ba
    /// nguyên âm -> giữa; oa / oe / uy -> nguyên âm thứ hai; còn lại -> nguyên âm đầu.
    static func tonePos(_ ls: [Int], _ n: Int, _ i: Int, _ j: Int) -> Int {
        var last = -1
        var k = i
        while k < j {
            let m = modOf(ls[k])
            if m >= 1 && m <= 3 { last = k }
            k += 1
        }
        if last >= 0 { return last }
        if j - i == 1 { return i }
        if j < n { return j - 1 }
        if j - i == 3 { return i + 1 }
        if oaLike(ls, i) { return i + 1 }
        return i
    }

    /// Hai nguyên âm ls[i], ls[i+1] là oa / oe / uy (dấu thanh đặt được ở cả hai kiểu).
    static func oaLike(_ ls: [Int], _ i: Int) -> Bool {
        let a = baseOf(ls[i]), b = baseOf(ls[i + 1])
        return (a == 14 && (b == 0 || b == 4)) || (a == 20 && b == 24)
    }

    /// Khoá của âm tiết: chữ gốc | dấu phụ từng chữ | thanh (ASCII).
    static func sylKey(_ ls: [Int], _ n: Int, _ tone: Int) -> String {
        var sb = String.UnicodeScalarView()
        for k in 0..<n { sb.append(Unicode.Scalar(UInt8(97 + baseOf(ls[k])))) }
        sb.append("|")
        for k in 0..<n { sb.append(Unicode.Scalar(UInt8(48 + modOf(ls[k])))) }
        sb.append(Unicode.Scalar(UInt8(48 + tone)))
        return String(sb)
    }

    static func baseKey(_ ls: [Int], _ n: Int) -> String {
        var sb = String.UnicodeScalarView()
        for k in 0..<n { sb.append(Unicode.Scalar(UInt8(97 + baseOf(ls[k])))) }
        return String(sb)
    }

    // MARK: dữ liệu

    struct FormatError: Error {
        let message: String
    }

    private(set) var count = 0
    var cost = [Int]()
    /// Chữ của từng âm tiết (chữ gốc | dấu phụ << 5), thanh, vị trí dấu thanh chuẩn, nhóm nguyên âm.
    var lets = [[Int]]()
    var tone = [Int](), tpos = [Int](), vStart = [Int](), vEnd = [Int]()
    var byKey = [String: Int]()
    var byBase = [String: [Int]]()
    var rhymes = Set<String>()
    /// Cặp âm tiết của từ ghép: với âm tiết a, các giá trị (b << 1) | (có ở cả hai từ điển ? 1 : 0), b tăng dần.
    var pairs = [[Int]]()

    private init() {}

    var size: Int { return count }

    /// Các từ (ngăn bằng dấu cách) của một dòng.
    private static func fields(_ s: String) -> [String] {
        return s.split(separator: " ", omittingEmptySubsequences: true).map { String($0) }
    }

    private static func parseInt(_ s: String) throws -> Int {
        guard let v = Int(s), v >= -2147483648, v <= 2147483647 else { throw FormatError(message: "vispell: số sai: \(s)") }
        return v
    }

    /// Đọc dữ liệu vispell.txt; ném FormatError nếu sai định dạng.
    static func parse(_ data: [UInt8]) throws -> VietSpell {
        // tách dòng theo byte '\n' (như String.split("\n") của Java), giải mã UTF-8 từng dòng
        var lines = [String]()
        var start = 0
        for i in 0...data.count where i == data.count || data[i] == 10 {
            lines.append(String(decoding: data[start..<i], as: UTF8.self))
            start = i + 1
        }
        if lines.isEmpty || JavaNum.trim(lines[0]) != "VISPELL 1" { throw FormatError(message: "vispell: sai phiên bản") }
        let v = VietSpell()
        var li = 1
        while li < lines.count && (lines[li].hasPrefix("#") || JavaNum.trim(lines[li]).isEmpty) { li += 1 }
        if li >= lines.count || !lines[li].hasPrefix("S ") { throw FormatError(message: "vispell: thiếu phần S") }
        let n = try parseInt(JavaNum.trim(String(lines[li].unicodeScalars.dropFirst(2))))
        if n < 0 || n > 200000 || li + n >= lines.count { throw FormatError(message: "vispell: số âm tiết sai") }
        li += 1
        v.count = n
        v.cost = [Int](repeating: 0, count: n)
        v.lets = [[Int]](repeating: [], count: n)
        v.tone = [Int](repeating: 0, count: n)
        v.tpos = [Int](repeating: 0, count: n)
        v.vStart = [Int](repeating: 0, count: n)
        v.vEnd = [Int](repeating: 0, count: n)
        var groups = [String: [Int]]()
        var baseOrder = [String]()
        for id in 0..<n {
            let sc = Array(lines[li].unicodeScalars)
            li += 1
            var sp = -1
            for (i, c) in sc.enumerated() where c == " " { sp = i }
            if sp <= 0 { throw FormatError(message: "vispell: dòng âm tiết sai") }
            v.cost[id] = try parseInt(JavaNum.trim(String(String.UnicodeScalarView(sc[(sp + 1)...]))))
            let s = sc[0..<sp].map { Int($0.value) }
            var ls = [Int](repeating: 0, count: s.count)
            var m = 0, tn = 0, t = 0
            var ok = !s.isEmpty && s.count <= 10
            if ok {
                for cp in s {
                    let f = info(cp)
                    if (f & fLetter) == 0 || (f & (fForeign | fUpper)) != 0 {
                        ok = false
                        break
                    }
                    if toneOf(f) != 0 {
                        tn += 1
                        t = toneOf(f)
                    }
                    ls[m] = f & ((1 << shTone) - 1)
                    m += 1
                }
            }
            let p = ok && tn <= 1 ? parse(ls, m) : -1
            if p < 0 {
                // dòng hỏng: giữ chỉ số (các cặp tham chiếu theo thứ tự dòng), không dùng âm tiết này
                v.lets[id] = []
                v.cost[id] = 2147483647 / 4
                continue
            }
            let own = Array(ls[0..<m])
            v.lets[id] = own
            v.tone[id] = t
            v.vStart[id] = p >> 8
            v.vEnd[id] = p & 255
            v.tpos[id] = tonePos(own, m, p >> 8, p & 255)
            let key = sylKey(own, m, t)
            if v.byKey[key] != nil { continue }
            v.byKey[key] = id
            v.rhymes.insert(rhymeKey(own, m, p >> 8))
            let bk = baseKey(own, m)
            if groups[bk] == nil {
                groups[bk] = []
                baseOrder.append(bk)
            }
            groups[bk]!.append(id)
        }
        for bk in baseOrder { v.byBase[bk] = groups[bk]! }
        v.pairs = [[Int]](repeating: [], count: n)
        while li < lines.count && !lines[li].hasPrefix("P ") { li += 1 }
        if li < lines.count {
            li += 1
            while li < lines.count {
                let parts = fields(JavaNum.trim(lines[li]))
                li += 1
                if parts.isEmpty { continue }
                let a = try parseInt(parts[0])
                if a < 0 || a >= n { throw FormatError(message: "vispell: cặp sai") }
                var vals = [Int](repeating: 0, count: parts.count - 1)
                var b = 0
                for k in 1..<parts.count {
                    let val = try parseInt(parts[k])
                    b += val >> 1
                    if b < 0 || b >= n { throw FormatError(message: "vispell: cặp sai") }
                    vals[k - 1] = (b << 1) | (val & 1)
                }
                v.pairs[a] = vals
            }
        }
        return v
    }

    /// Cặp (a, b) là từ ghép trong từ điển: 2 = có ở cả hai từ điển, 1 = một từ điển, 0 = không.
    func pairLevel(_ a: Int, _ b: Int) -> Int {
        if a < 0 || b < 0 { return 0 }
        let arr = pairs[a]
        var lo = 0, hi = arr.count - 1
        while lo <= hi {
            let mid = (lo + hi) >> 1
            let v = arr[mid] >> 1
            if v == b { return (arr[mid] & 1) != 0 ? 2 : 1 }
            if v < b {
                lo = mid + 1
            } else {
                hi = mid - 1
            }
        }
        return 0
    }

    // MARK: tham số (đơn vị: -100 log10 xác suất) — giống hệt bản Java

    /// Dấu chồng (dấu phụ + dấu thanh trên cùng một nguyên âm): mất dấu phụ / mất dấu thanh.
    static let cStkDropMod = 45, cStkDropTone = 100
    /// Dấu chồng: một dấu đọc thành dấu khác; cả hai gộp thành một dấu khác ("ố" -> "õ"); mất cả hai.
    static let cStkSub = 80, cStkMerge = 55, cStkDrop2 = 130
    /// Một dấu trên: mất; đọc thành dấu khác; dấu thừa.
    static let cDrop1 = 120, cSub1 = 110, cAdd = 170
    static let cDropHorn = 70, cAddHorn = 150, cDropDot = 110, cAddDot = 160, cDropStroke = 60, cAddStroke = 180
    static let cForeign = 40
    /// Biến thể nhầm chữ của bộ nhận dạng.
    static let cIL0 = 40, cLI = 50, cMN = 90, cOE = 70, cRU = 80, cDel = 130, cIns = 110, cJunk = 40, cCase = 20, cZero = 40
    /// Giữ nguyên: âm tiết có trong từ điển (thưởng), âm tiết lạ nhưng đúng cấu trúc, chữ sai chính tả.
    static let keepBonus = 20, unknownKeep = 700, invalidKeep = 750
    /// Giữ nguyên từ KHÔNG DẤU viết thường (hoặc kiểu "LSet") không có trong từ điển: trong văn bản có dấu đó thường là từ nước
    /// ngoài / tên lệnh ("bit", "chat", "top") hơn là chữ mất dấu, nên chỉ đổi thành âm tiết hay gặp ("cac" -> "các") hoặc
    /// khi có ngữ cảnh ủng hộ, không thành âm tiết hiếm ("bit" -> "bịt").
    static let plainKeep = 430
    /// Thưởng từ ghép theo mức (không / một từ điển / cả hai): khi chọn chữ cho từ sai chính tả và khi xét đổi âm tiết đúng.
    static let pairBonus = [0, 100, 150], pairGate = [0, 40, 90]
    /// Thưởng "bộ nhớ đệm" (xem cacheOf): giá trị tại z = 25 i.
    static let cacheG = [0, 3, 9, 17, 28, 43, 61, 81, 104, 127, 151, 176, 200, 225, 250, 275, 300]
    static let cacheMax = 160, cacheKeepMax = 30
    /// round(100 log10 n) với n = 0..100.
    static let log100Table = [0, 0, 30, 48, 60, 70, 78, 85, 90, 95, 100, 104, 108, 111, 115, 118, 120, 123, 126, 128, 130, 132,
                              134, 136, 138, 140, 141, 143, 145, 146, 148, 149, 151, 152, 153, 154, 156, 157, 158, 159, 160, 161,
                              162, 163, 164, 165, 166, 167, 168, 169, 170, 171, 172, 172, 173, 174, 175, 176, 176, 177, 178, 179,
                              179, 180, 181, 181, 182, 183, 183, 184, 185, 185, 186, 186, 187, 188, 188, 189, 189, 190, 190, 191,
                              191, 192, 192, 193, 193, 194, 194, 195, 195, 196, 196, 197, 197, 198, 198, 199, 199, 200, 200]
    /// Đổi âm tiết có trong từ điển: hơn ít nhất marginValid và ngữ cảnh nghiêng về phương án mới (từ ghép + bộ nhớ đệm >=
    /// ctxSupport, hoặc riêng bộ nhớ đệm >= cacheSupport) — hoặc âm tiết đọc được rất hiếm và lỗi đọc nhẹ.
    static let marginValid = 80, ctxSupport = 50, cacheSupport = 30, rare = 650, rareChannel = 100, capFreq = 450
    static let maxCands = 10, maxLetters = 10
    static let inf = 2147483647 / 2

    // MARK: từ

    static let kSkip = 0, kNum = 1, kViet = 2
    static let stValid = 0, stUnknown = 1, stInvalid = 2
    static let caseLower = 0, caseTitle = 1, caseUpper = 2
    /// Cờ của một biến thể / ứng viên: vEdit — phải bớt một chữ cái (không tính chữ cái bị lặp đôi: "đđược", "tạii");
    /// vIns — phải thêm âm cuối; vSubst — thay một chữ cái (l -> i, m <-> n, ô -> ê, r / n -> ư); vIL — "I hoa đầu từ là
    /// chữ l"; vLoss — ứng viên ít dấu hơn chữ đọc được (bộ nhận dạng phải đọc THỪA dấu). Xem speculative().
    static let vEdit = 1, vSubst = 2, vIL = 4, vLoss = 8, vIns = 16
    /// Văn bản không dấu: trang có từ minPageWords từ tiếng Việt trở lên mà chưa tới 1 / unaccentedDiv số từ có dấu.
    static let minPageWords = 10, unaccentedDiv = 4
    /// Dòng có từ minLineWords từ trở lên mà không từ nào có dấu: dòng không dấu / tiếng nước ngoài.
    static let minLineWords = 3

    /// Một từ của bộ nhận dạng đã phân tích.
    final class Tok {
        var text = ""
        var cps = [Int]()
        /// Đơn vị (chữ cái đã ghép dấu tổ hợp / chữ số / ký tự khác): thông tin, vị trí bắt đầu trong cps.
        var nu = 0
        var uInfo = [Int](), uStart = [Int]()
        /// Phần lõi [pre, post) (đơn vị); dấu câu trước / sau lõi.
        var pre = 0, post = 0
        var puncBefore = false, puncAfter = false
        var kind = VietSpell.kSkip, status = 0, sid = -1, casePat = -1
        var fixed: String?
        var styleNew = false
        var nc = 0
        var cSyl = [Int](), cCost = [Int](), cCase = [Int](), cFlag = [Int]()
        /// Chữ đọc được "sạch": không chữ lạ, tối đa một dấu thanh, hoa / thường đúng kiểu, không lẫn chữ số.
        var clean = false
        /// Có ít nhất một dấu (dấu phụ, dấu thanh, gạch đ, dấu của chữ lạ).
        var marked = false
        /// Chữ không dấu sai hình dạng âm tiết chỉ được xét nhờ rescue().
        var rescued = false
        /// Lõi là chữ (không lẫn chữ số / ký tự khác), từ 2 chữ cái; bắt đầu bằng chữ hoa; chữ thường hoàn toàn.
        var word = false, cap = false, lowerWord = false
        /// Đứng ở vị trí của tên riêng (xem nameContext).
        var nameCtx = false
        /// Chỉ được giữ nguyên (sau khi một lần đổi không đủ chắc chắn).
        var forced = false
        var choice = 0
    }

    /// Một biến thể của chữ đọc được: các chữ cái (thường), chi phí, kiểu chữ khi ghi ra, cờ v*.
    struct Variant {
        let ls: [Int]
        let n: Int, cost: Int, caseOut: Int, flags: Int
    }

    static func analyzeTok(_ text: String?) -> Tok {
        let t = Tok()
        t.text = text ?? ""
        let cps = (text ?? "").unicodeScalars.map { Int($0.value) }
        let nc = cps.count
        t.cps = cps
        var uInfo = [Int](repeating: 0, count: nc + 1), uStart = [Int](repeating: 0, count: nc + 1)
        var nu = 0
        for i in 0..<nc {
            let cp = cps[i]
            if cp >= 0x300 && cp <= 0x36F && nu > 0 && (uInfo[nu - 1] & fLetter) != 0 {
                uInfo[nu - 1] = combine(uInfo[nu - 1], cp)
                continue
            }
            uStart[nu] = i
            uInfo[nu] = info(cp)
            if uInfo[nu] == 0 && cp >= 48 && cp <= 57 { uInfo[nu] = -(cp - 48 + 1) }
            nu += 1
        }
        uStart[nu] = nc
        t.nu = nu
        t.uInfo = uInfo
        t.uStart = uStart
        var pre = 0, post = nu
        while pre < nu && uInfo[pre] == 0 { pre += 1 }
        while post > pre && uInfo[post - 1] == 0 { post -= 1 }
        t.pre = pre
        t.post = post
        t.puncBefore = pre > 0
        t.puncAfter = post < nu
        return t
    }

    /// Ghép dấu tổ hợp vào chữ cái đứng trước; dấu không ghép được -> chữ "lạ".
    static func combine(_ f: Int, _ cp: Int) -> Int {
        let b = baseOf(f), m = modOf(f), t = toneOf(f)
        let tone = cp == 0x300 || cp == 0x340 ? 1 : cp == 0x301 || cp == 0x341 ? 2 : cp == 0x309 ? 3 : cp == 0x303 ? 4 : cp == 0x323 ? 5 : 0
        if tone != 0 && vowel(b) && t == 0 && (f & fForeign) == 0 { return f | (tone << shTone) }
        let mod = cp == 0x306 ? 1 : cp == 0x302 ? 2 : cp == 0x31B ? 3 : 0
        if mod != 0 && m == 0 && (f & fForeign) == 0 && ((mod == 1 && b == 0) || (mod == 2 && (b == 0 || b == 4 || b == 14))
                                                         || (mod == 3 && (b == 14 || b == 20))) {
            return f | (mod << shMod)
        }
        return f | fForeign
    }

    // MARK: sửa

    /// Sửa các dòng chữ của MỘT trang: lines[i] = các từ của dòng i theo thứ tự đọc (trái sang phải). Trả về mảng cùng kích
    /// thước. Chữ đã sửa là bằng chứng mới cho các từ khác của trang: sửa lại tới khi không đổi gì nữa (tối đa 3 lượt).
    func correctLines(_ lines: [[String]]) -> [[String]] {
        var cur = lines
        for _ in 0..<3 {
            let next = correctOnce(cur)
            var same = true
            var l = 0
            while l < next.count && same {
                var i = 0
                while i < next[l].count && same {
                    // so theo mã Unicode như String.equals của Java (== của Swift coi các dạng chuẩn hoá khác nhau là bằng)
                    same = next[l][i].unicodeScalars.elementsEqual(cur[l][i].unicodeScalars)
                    i += 1
                }
                l += 1
            }
            cur = next
            if same { break }
        }
        return cur
    }

    func correctOnce(_ lines: [[String]]) -> [[String]] {
        let nl = lines.count
        var out = lines
        var toks = [[Tok]]()
        // số lần mỗi âm tiết có mặt trên trang; ô cuối: số từ tiếng Việt của trang
        var seen = [Int](repeating: 0, count: count + 1)
        for l in 0..<nl {
            var row = [Tok]()
            for w in lines[l] {
                let t = VietSpell.analyzeTok(w)
                VietSpell.surface(t)
                prepare(t)
                row.append(t)
                if t.sid >= 0 { seen[t.sid] += 1 }
                if t.sid >= 0 || t.kind == VietSpell.kViet { seen[count] += 1 }
            }
            toks.append(row)
        }
        skipUnaccented(toks)
        for l in 0..<nl { VietSpell.nameContext(toks[l]) }
        for l in 0..<nl {
            let ts = toks[l]
            let n = ts.count
            let before = VietSpell.edgeSyl(toks, l, -1), after = VietSpell.edgeSyl(toks, l, 1)
            var i = 0
            while i < n {
                if ts[i].kind == VietSpell.kNum, let f = ts[i].fixed { out[l][i] = f }
                if ts[i].kind != VietSpell.kViet {
                    i += 1
                    continue
                }
                var j = i
                while j < n && ts[j].kind == VietSpell.kViet { j += 1 }
                decode(ts, i, j, seen, before, after)
                for k in i..<j {
                    let t = ts[k]
                    if t.cSyl[t.choice] >= 0 { out[l][k] = render(t, t.choice) }
                }
                i = j
            }
        }
        return out
    }

    /// Âm tiết (như đọc được, có trong từ điển) ở mép dòng kế bên của dòng l: từ cuối của dòng trên (dir = -1) hoặc từ đầu
    /// của dòng dưới (dir = 1); -1 nếu không có. Từ ghép hay bị ngắt qua dòng ("dán nhãn tài / sản", "cá / trắm") nên âm
    /// tiết đó được dùng để GIỮ chữ đọc được, không dùng làm chứng để đổi chữ (ô bảng kế bên cũng là "dòng kế bên").
    static func edgeSyl(_ toks: [[Tok]], _ l: Int, _ dir: Int) -> Int {
        var m = l + dir
        while m >= 0 && m < toks.count && toks[m].isEmpty { m += dir }
        if m < 0 || m >= toks.count { return -1 }
        let t = dir < 0 ? toks[m][toks[m].count - 1] : toks[m][0]
        return (dir < 0 ? t.puncAfter : t.puncBefore) ? -1 : t.sid
    }

    /// Hình thức bề ngoài của từ: là chữ, viết hoa / thường, có dấu.
    static func surface(_ t: Tok) {
        var letters = 0, upper = 0
        var other = false
        var k = t.pre
        while k < t.post {
            let f = t.uInfo[k]
            k += 1
            if f <= 0 {
                other = true
                continue
            }
            letters += 1
            if (f & fUpper) != 0 { upper += 1 }
            if modOf(f) != 0 || toneOf(f) != 0 || (f & fForeign) != 0 { t.marked = true }
        }
        t.word = !other && letters >= 2
        t.cap = t.post > t.pre && t.uInfo[t.pre] > 0 && (t.uInfo[t.pre] & fUpper) != 0
        t.lowerWord = !other && letters >= 1 && upper == 0
    }

    /// Văn bản KHÔNG DẤU (tin nhắn, giấy báo ngân hàng "NGUYEN VAN A CHUYEN TIEN", hộ chiếu, dòng tiếng nước ngoài): chữ
    /// không dấu ở đó là chữ đúng, không phải chữ bị đọc mất dấu — thêm dấu cho vài từ chỉ làm hỏng văn bản. Từ không dấu
    /// được để nguyên khi cả dòng (từ minLineWords từ trở lên) không từ nào có dấu, hoặc cả trang gần như không có dấu.
    func skipUnaccented(_ toks: [[Tok]]) {
        var words = 0, marked = 0
        for ts in toks {
            for t in ts {
                if t.kind != VietSpell.kViet && t.sid < 0 { continue }
                words += 1
                if t.marked { marked += 1 }
            }
        }
        let page = words >= VietSpell.minPageWords && marked * VietSpell.unaccentedDiv < words
        for ts in toks {
            var lw = 0, lm = 0
            for t in ts where t.word {
                lw += 1
                if t.marked { lm += 1 }
            }
            let line = lw >= VietSpell.minLineWords && lm == 0
            if !page && !line { continue }
            for t in ts where t.kind == VietSpell.kViet && !t.marked { t.kind = VietSpell.kSkip }
        }
    }

    /// Vị trí của tên riêng: từ viết hoa chữ đầu KHÔNG đứng đầu câu — đứng sau một từ viết thường / một từ viết hoa chữ
    /// đầu / một chữ hoa đứng riêng trên cùng dòng mà giữa hai từ không có dấu ngắt câu ("huyện Lắk", "bà Nặm", "Krông
    /// Pắc", "A Lềnh", "Pà Thẻn, Chứt, Lự": sau dấu phẩy tiếng Việt không viết hoa; sau từ viết hoa toàn bộ, mã, số thì
    /// không tính — "GIẤY ĐỀ NGHỊ Kính gửi", "MH-038 Cái": đầu câu / ô bảng khác) — hoặc đứng ngay trước một từ viết hoa
    /// chữ đầu / một chữ hoa đứng riêng ("Pác Nặm", "Y Moan", "Giáy, Giẻ Triêng").
    static func nameContext(_ ts: [Tok]) {
        let n = ts.count
        for i in 0..<n {
            let t = ts[i]
            if !t.cap { continue }
            var nm = i > 0 && !t.puncBefore && (ts[i - 1].lowerWord || nameLike(ts[i - 1])) && !endsClause(ts[i - 1])
            if !nm && i + 1 < n && !ts[i + 1].puncBefore && !endsClause(t) { nm = nameLike(ts[i + 1]) }
            t.nameCtx = nm
        }
    }

    /// Sau lõi của từ có dấu ngắt câu (mọi ký tự không phải chữ / số, trừ dấu phẩy).
    static func endsClause(_ t: Tok) -> Bool {
        var q = t.uStart[t.post]
        while q < t.cps.count {
            if t.cps[q] != 44 { return true }
            q += 1
        }
        return false
    }

    /// Từ ts[g] đứng liền (cùng dòng, giữa hai từ không có dấu ngắt câu) một CHỮ HOA ĐỨNG RIÊNG — tên đệm trong họ tên
    /// của nhiều dân tộc ("Giàng A Páo", "Vừ A Dính", "Y Ngông", "H Hen"): chữ đó không phải âm tiết viết hoa chữ đầu nên
    /// phép kiểm "đứng cạnh từ viết hoa chữ đầu khác" không thấy, và họ có trong từ điển ("Giàng") bị đổi theo từ khác
    /// một dấu lặp lại trên trang ("Hà Giang") nhờ bộ nhớ đệm.
    static func besideInitial(_ ts: [Tok], _ g: Int) -> Bool {
        let t = ts[g]
        if g > 0 && !t.puncBefore && initial(ts[g - 1]) && !endsClause(ts[g - 1]) { return true }
        return g + 1 < ts.count && !ts[g + 1].puncBefore && !endsClause(t) && initial(ts[g + 1])
    }

    /// Một chữ hoa đứng riêng (lõi của từ chỉ có một chữ cái viết hoa).
    static func initial(_ t: Tok) -> Bool {
        return t.cap && t.post - t.pre == 1
    }

    /// Từ viết hoa chữ đầu (các chữ sau viết thường) hoặc một chữ hoa đứng riêng.
    static func nameLike(_ t: Tok) -> Bool {
        if !t.cap { return false }
        let n = t.post - t.pre
        if n == 1 { return true }
        var k = t.pre + 1
        while k < t.post {
            let f = t.uInfo[k]
            if f > 0 && (f & fUpper) == 0 { return true }
            k += 1
        }
        return false
    }

    /// Phân loại từ và dựng các ứng viên.
    func prepare(_ t: Tok) {
        let pre = t.pre, post = t.post
        if post <= pre { return }
        var letters = 0, digits = 0, others = 0, zeros = 0
        for k in pre..<post {
            let f = t.uInfo[k]
            if f > 0 {
                letters += 1
            } else if f < 0 {
                digits += 1
                if f == -1 { zeros += 1 }
            } else {
                others += 1
            }
        }
        if digits > 0 {
            if let fix = VietSpell.numericFix(t) {
                t.kind = VietSpell.kNum
                t.fixed = fix
                return
            }
            // "he0": chữ số 0 lẫn trong chữ -> chữ o
            if !(digits == 1 && zeros == 1 && others == 0 && letters >= 2) { return }
        } else if others > 0 {
            return
        }
        let n = post - pre
        if n > VietSpell.maxLetters { return }
        var raw = [Int](repeating: 0, count: n)
        var nUp = 0, nLo = 0
        var zero = false
        for k in 0..<n {
            let f = t.uInfo[pre + k]
            if f < 0 {
                raw[k] = VietSpell.fLetter | VietSpell.fFree | 14
                zero = true
                continue
            }
            raw[k] = f
            if (f & VietSpell.fUpper) != 0 {
                nUp += 1
            } else {
                nLo += 1
            }
        }
        var vs = [Variant]()
        let pat: Int
        if nUp == 0 {
            pat = VietSpell.caseLower
        } else if nLo == 0 && !zero {
            pat = n == 1 ? VietSpell.caseTitle : VietSpell.caseUpper
        } else if (raw[0] & VietSpell.fUpper) != 0 && nUp == 1 {
            pat = VietSpell.caseTitle
        } else {
            pat = -1
        }
        let low = raw.map { $0 & ~VietSpell.fUpper }
        var junkOnly = false
        if pat >= 0 {
            vs.append(Variant(ls: low, n: n, cost: zero ? VietSpell.cZero : 0, caseOut: pat, flags: 0))
        } else {
            // chữ hoa / thường lẫn lộn: ký tự rác trước chữ hoa ("iCông", "sCháo") hoặc chữ thường cùng hình chữ hoa
            // trong từ viết hoa ("cỘNG", "GIAo")
            var any = false
            // "sƠn", "thÔng": một chữ hoa lạc giữa từ viết thường có trong từ điển -> chính từ đó (không bớt chữ nào)
            if n >= 3 && !zero && nUp == 1 && (raw[0] & VietSpell.fUpper) == 0 && lookup(low, n) >= 0 {
                vs.append(Variant(ls: low, n: n, cost: VietSpell.cCase, caseOut: VietSpell.caseLower, flags: 0))
                any = true
            }
            if n >= 3 && !zero && (raw[1] & VietSpell.fUpper) != 0 {
                var title = true
                for k in 2..<n where (raw[k] & VietSpell.fUpper) != 0 { title = false }
                if title {
                    vs.append(Variant(ls: Array(low[1..<n]), n: n - 1, cost: VietSpell.cJunk, caseOut: VietSpell.caseTitle, flags: 0))
                    junkOnly = !any
                    any = true
                }
            }
            if !zero && nUp >= 2 && nUp >= nLo {
                var shape = true
                var k = 0
                while k < n && shape {
                    if (raw[k] & VietSpell.fUpper) == 0 {
                        let b = VietSpell.baseOf(raw[k])
                        shape = b == 2 || b == 14 || b == 18 || b == 20 || b == 21 || b == 22 || b == 23 || b == 25
                    }
                    k += 1
                }
                if shape {
                    vs.append(Variant(ls: low, n: n, cost: VietSpell.cCase, caseOut: VietSpell.caseUpper, flags: 0))
                    any = true
                    junkOnly = false
                }
            }
            if !any { return }
        }
        // trạng thái của chữ đọc được (theo biến thể đầu: chính chữ đọc được, hoặc phần sau ký tự rác)
        let v0 = vs[0]
        var st = classify(v0.ls, v0.n, raw, junkOnly || pat < 0 || zero)
        if st < 0 {
            // chữ không dấu không có hình dạng âm tiết ("lru", "thlet"): vẫn sửa nếu một chỗ nhầm chữ quen thuộc của bộ nhận dạng
            // cho ra âm tiết của từ điển
            if !rescue(v0, raw, pat) { return }
            st = VietSpell.stInvalid
            t.rescued = true
        }
        t.status = pat >= 0 && !zero ? st : VietSpell.stInvalid
        t.casePat = pat
        var nTone = 0
        var foreign = false
        for k in 0..<n {
            if raw[k] < 0 || (raw[k] & VietSpell.fFree) != 0 { continue }
            if (raw[k] & VietSpell.fForeign) != 0 { foreign = true }
            if VietSpell.toneOf(raw[k]) != 0 { nTone += 1 }
        }
        t.clean = pat >= 0 && !zero && !foreign && nTone <= 1
        if t.status == VietSpell.stValid { t.sid = lookup(v0.ls, v0.n) }
        t.styleNew = VietSpell.newStyle(v0.ls, v0.n)
        // biến thể nhầm chữ
        let base = vs.count
        for vi in 0..<base {
            let v = vs[vi]
            addVariants(&vs, v, raw, pat, t.status == VietSpell.stInvalid)
        }
        // ứng viên
        var best = [Int: Int]()
        var bestCase = [Int: Int]()
        var bestFlag = [Int: Int]()
        var order = [Int]()
        for v in vs {
            guard let ids = byBase[VietSpell.baseKey(v.ls, v.n)] else { continue }
            for s in ids {
                if lets[s].count != v.n { continue }
                let c = cost[s] + v.cost + markCost(v.ls, v.n, s)
                let old = best[s]
                if old == nil { order.append(s) }
                if old == nil || c < old! {
                    best[s] = c
                    bestCase[s] = v.caseOut
                    bestFlag[s] = v.flags | (markLoss(v.ls, v.n, s) ? VietSpell.vLoss : 0)
                }
            }
        }
        var keepCost = t.status == VietSpell.stValid ? cost[t.sid] - VietSpell.keepBonus
            : t.status == VietSpell.stUnknown ? VietSpell.unknownKeep : VietSpell.invalidKeep
        if t.status != VietSpell.stValid && !t.marked && !zero
            && (pat == VietSpell.caseLower || (pat < 0 && (raw[0] & VietSpell.fUpper) != 0)) {
            keepCost = VietSpell.plainKeep
        }
        let m = order.count
        var ids = [Int](repeating: 0, count: m + 1), cs = [Int](repeating: 0, count: m + 1), cc = [Int](repeating: 0, count: m + 1)
        var cf = [Int](repeating: 0, count: m + 1)
        ids[0] = -1
        cs[0] = keepCost
        var k = 1
        for s in order {
            if s == t.sid && t.status == VietSpell.stValid && bestCase[s]! == pat { continue }
            ids[k] = s
            cs[k] = best[s]!
            cc[k] = bestCase[s]!
            cf[k] = bestFlag[s]!
            k += 1
        }
        VietSpell.sortCands(&ids, &cs, &cc, &cf, k)
        let nc = min(k, VietSpell.maxCands)
        // giữ nguyên luôn là một ứng viên
        var hasKeep = false
        for i in 0..<nc where ids[i] == -1 { hasKeep = true }
        if !hasKeep {
            for i in nc..<k where ids[i] == -1 {
                ids[nc - 1] = ids[i]
                cs[nc - 1] = cs[i]
                cc[nc - 1] = cc[i]
                cf[nc - 1] = cf[i]
                VietSpell.sortCands(&ids, &cs, &cc, &cf, nc)
                break
            }
        }
        if nc <= 1 { return }
        t.kind = VietSpell.kViet
        t.nc = nc
        t.cSyl = Array(ids[0..<nc])
        t.cCost = Array(cs[0..<nc])
        t.cCase = Array(cc[0..<nc])
        t.cFlag = Array(cf[0..<nc])
    }

    /// Sắp ứng viên theo chi phí; bằng nhau: giữ nguyên trước, rồi chỉ số âm tiết nhỏ trước (thứ tự toàn phần).
    static func sortCands(_ ids: inout [Int], _ cs: inout [Int], _ cc: inout [Int], _ cf: inout [Int], _ n: Int) {
        if n < 2 { return }
        for i in 1..<n {
            let id = ids[i], c = cs[i], ca = cc[i], fl = cf[i]
            var j = i - 1
            while j >= 0 && (cs[j] > c || (cs[j] == c && ids[j] > id)) {
                ids[j + 1] = ids[j]
                cs[j + 1] = cs[j]
                cc[j + 1] = cc[j]
                cf[j + 1] = cf[j]
                j -= 1
            }
            ids[j + 1] = id
            cs[j + 1] = c
            cc[j + 1] = ca
            cf[j + 1] = fl
        }
    }

    /// stValid: âm tiết có trong từ điển; stUnknown: không có nhưng đúng cấu trúc; stInvalid: sai chính tả; -1: không phải
    /// chữ tiếng Việt (mã, viết tắt, tiếng nước ngoài) -> bỏ qua.
    func classify(_ ls: [Int], _ n: Int, _ raw: [Int], _ broken: Bool) -> Int {
        var tones = 0, tone = 0
        var marks = false, foreign = false, upper = true
        for k in 0..<n {
            let l = ls[k]
            if (l & VietSpell.fForeign) != 0 { foreign = true }
            if VietSpell.toneOf(l) != 0 {
                tones += 1
                tone = VietSpell.toneOf(l)
            }
            if VietSpell.modOf(l) != 0 || VietSpell.toneOf(l) != 0 { marks = true }
        }
        for r in raw where (r & VietSpell.fUpper) == 0 { upper = false }
        let id = !foreign && tones <= 1 ? lookup(ls, n) : -1
        // viết hoa không dấu, ngắn: chữ viết tắt ("EP", "VA", "TOC"), không sửa
        if !marks && !foreign && upper && (n <= 2 || (n == 3 && id < 0)) { return -1 }
        if id >= 0 { return VietSpell.stValid }
        let p = VietSpell.parse(ls, n)
        let shape = p >= 0 && rhymes.contains(VietSpell.rhymeKey(ls, n, p >> 8))
        if !marks && !foreign {
            // chữ không dấu: chỉ coi là tiếng Việt khi đúng hình dạng âm tiết
            if !shape { return -1 }
        }
        if foreign || tones > 1 || !shape || broken { return VietSpell.stInvalid }
        let coda = p & 255
        if let cd = VietSpell.consonants(ls, coda, n), cd == "p" || cd == "t" || cd == "c" || cd == "ch", tone != 2 && tone != 5 {
            return VietSpell.stInvalid
        }
        // ă, â luôn cần âm cuối
        if coda == n && VietSpell.baseOf(ls[n - 1]) == 0 && (VietSpell.modOf(ls[n - 1]) == 1 || VietSpell.modOf(ls[n - 1]) == 2) {
            return VietSpell.stInvalid
        }
        return VietSpell.stUnknown
    }

    /// Chỉ số âm tiết của các chữ (thường, tối đa một thanh) trong từ điển; -1 nếu không có.
    func lookup(_ ls: [Int], _ n: Int) -> Int {
        var tone = 0, tones = 0
        for k in 0..<n {
            if (ls[k] & (VietSpell.fForeign | VietSpell.fFree)) != 0 { return -1 }
            if VietSpell.toneOf(ls[k]) != 0 {
                tones += 1
                tone = VietSpell.toneOf(ls[k])
            }
        }
        if tones > 1 { return -1 }
        return byKey[VietSpell.sylKey(ls, n, tone)] ?? -1
    }

    /// Chữ không dấu, viết thường / hoa chữ đầu, 2-6 chữ cái có nguyên âm mà không có hình dạng âm tiết: có biến thể nhầm chữ
    /// (I -> l, l -> i, m <-> n, r / n -> ư) trùng chữ cái gốc của một âm tiết trong từ điển.
    func rescue(_ v0: Variant, _ raw: [Int], _ pat: Int) -> Bool {
        if (pat != VietSpell.caseLower && pat != VietSpell.caseTitle) || v0.n < 2 || v0.n > 6 { return false }
        var vowel = false
        for k in 0..<v0.n {
            let l = v0.ls[k]
            if (l & VietSpell.fForeign) != 0 || VietSpell.modOf(l) != 0 || VietSpell.toneOf(l) != 0 { return false }
            if VietSpell.vowel(VietSpell.baseOf(l)) { vowel = true }
        }
        if !vowel { return false }
        var tmp = [Variant]()
        addVariants(&tmp, v0, raw, pat, false)
        for v in tmp where byBase[VietSpell.baseKey(v.ls, v.n)] != nil { return true }
        return false
    }

    /// Chữ đọc được đặt dấu thanh kiểu mới ở vần mở oa / oe / uy ("hoà", "thuỷ").
    static func newStyle(_ ls: [Int], _ n: Int) -> Bool {
        let p = parse(ls, n)
        if p < 0 { return false }
        let i = p >> 8, j = p & 255
        if j != n || j - i != 2 || !oaLike(ls, i) { return false }
        for k in i..<j where modOf(ls[k]) != 0 { return false }
        return toneOf(ls[i + 1]) != 0
    }

    /// Thêm các biến thể nhầm chữ của v (chỉ một chỗ thay mỗi biến thể).
    func addVariants(_ vs: inout [Variant], _ v: Variant, _ raw: [Int], _ pat: Int, _ bad: Bool) {
        let n = v.n
        let ls = v.ls
        let F = VietSpell.fLetter | VietSpell.fFree
        // "Iớn": I hoa đầu từ viết thường là chữ l
        if pat == VietSpell.caseTitle && v.caseOut == VietSpell.caseTitle && n >= 2 && raw.count == n && VietSpell.baseOf(raw[0]) == 8
            && VietSpell.modOf(raw[0]) == 0 && VietSpell.toneOf(raw[0]) == 0 && (raw[0] & VietSpell.fForeign) == 0 {
            var c = ls
            c[0] = F | 11
            vs.append(Variant(ls: c, n: n, cost: v.cost + VietSpell.cIL0, caseOut: VietSpell.caseLower, flags: v.flags | VietSpell.vIL))
        }
        for k in 0..<n {
            let b = VietSpell.baseOf(ls[k])
            let foreign = (ls[k] & VietSpell.fForeign) != 0
            // "thlét", "hlệu": i đọc thành l
            if k >= 1 && b == 11 && !foreign {
                var c = ls
                c[k] = F | 8
                vs.append(Variant(ls: c, n: n, cost: v.cost + VietSpell.cLI, caseOut: v.caseOut, flags: v.flags | VietSpell.vSubst))
            }
            // "címg", "nạng", "phín": m <-> n
            if (b == 12 || b == 13) && !foreign {
                var c = ls
                c[k] = F | (b == 12 ? 13 : 12)
                vs.append(Variant(ls: c, n: n, cost: v.cost + VietSpell.cMN, caseOut: v.caseOut, flags: v.flags | VietSpell.vSubst))
            }
            // "tiốn", "kiổm", "Tön": ê đọc thành ô / ơ / ö
            if b == 14 && k >= 1 && (foreign || VietSpell.baseOf(ls[k - 1]) == 8 || VietSpell.baseOf(ls[k - 1]) == 24) {
                var c = ls
                let m = VietSpell.modOf(ls[k])
                c[k] = foreign ? (F | 4)
                    : (VietSpell.fLetter | 4 | ((m == 3 ? 2 : m) << VietSpell.shMod) | (VietSpell.toneOf(ls[k]) << VietSpell.shTone))
                vs.append(Variant(ls: c, n: n, cost: v.cost + VietSpell.cOE, caseOut: v.caseOut, flags: v.flags | VietSpell.vSubst))
            }
            // "lru", "lnu": ư đọc thành r / n
            if k >= 1 && (b == 17 || b == 13) && !foreign && !VietSpell.vowel(VietSpell.baseOf(ls[k - 1]))
                && (k + 1 == n || VietSpell.vowel(VietSpell.baseOf(ls[k + 1]))) {
                var c = ls
                c[k] = F | 20
                vs.append(Variant(ls: c, n: n, cost: v.cost + VietSpell.cRU, caseOut: v.caseOut, flags: v.flags | VietSpell.vSubst))
            }
        }
        if !bad { return }
        // chữ sai chính tả mà không có âm tiết nào cùng chữ cái gốc: bớt một chữ cái ("Hạnth", "Cáải")
        if n >= 3 && byBase[VietSpell.baseKey(ls, n)] == nil {
            for k in 0..<n {
                var c = [Int]()
                for q in 0..<n where q != k { c.append(ls[q]) }
                // chữ cái lặp đôi là lỗi quen thuộc của bộ nhận dạng, tên riêng không có
                let dup = (k > 0 && ls[k - 1] == ls[k]) || (k + 1 < n && ls[k + 1] == ls[k])
                vs.append(Variant(ls: c, n: n - 1, cost: v.cost + VietSpell.cDel, caseOut: v.caseOut, flags: v.flags | (dup ? 0 : VietSpell.vEdit)))
            }
        }
        // vần mở không đứng một mình được (thiếu âm cuối: "tiế" -> "tiếp")
        let p = VietSpell.parse(ls, n)
        if p >= 0 && (p & 255) == n && n + 2 <= VietSpell.maxLetters && !rhymes.contains(VietSpell.rhymeKey(ls, n, p >> 8)) {
            for cd in ["c", "t", "p", "m", "n", "ch", "ng", "nh"] {
                var c = ls
                for u in cd.unicodeScalars { c.append(VietSpell.fLetter | (Int(u.value) - 97)) }
                vs.append(Variant(ls: c, n: c.count, cost: v.cost + VietSpell.cIns, caseOut: v.caseOut, flags: v.flags | VietSpell.vIns))
            }
        }
    }

    /// Chữ đọc được ls có NHIỀU dấu hơn âm tiết s (đếm dấu phụ, gạch đ, dấu thanh; bỏ qua chữ lạ và chữ đã thay): muốn thành
    /// s thì bộ nhận dạng phải đọc thừa dấu ("Nặm" -> "Năm", "Pắc" -> "Pác") — hiếm hơn nhiều so với mất / nhầm dấu.
    func markLoss(_ ls: [Int], _ n: Int, _ s: Int) -> Bool {
        let sl = lets[s]
        var read = 0, cand = tone[s] != 0 ? 1 : 0
        for k in 0..<n {
            let o = ls[k]
            if (o & (VietSpell.fForeign | VietSpell.fFree)) != 0 { continue }
            if VietSpell.modOf(o) != 0 { read += 1 }
            if VietSpell.toneOf(o) != 0 { read += 1 }
            if VietSpell.modOf(sl[k]) != 0 { cand += 1 }
        }
        return read > cand
    }

    /// Chi phí kênh: chữ đọc được ls (thường, cùng chữ gốc với âm tiết s) khi chữ thật là âm tiết s.
    func markCost(_ ls: [Int], _ n: Int, _ s: Int) -> Int {
        let sl = lets[s]
        let T = tone[s], tp = tpos[s]
        var ca = [Int](repeating: 0, count: 7), oa = [Int](repeating: 0, count: 7)
        var hornC = 0, hornO = 0, dotC = 0, dotO = 0, strokeC = 0, strokeO = 0, foreign = 0
        for k in 0..<n {
            let o = ls[k]
            if (o & VietSpell.fForeign) != 0 { foreign += 1 }
            if (o & (VietSpell.fForeign | VietSpell.fFree)) != 0 { continue }
            let mc = VietSpell.modOf(sl[k]), mo = VietSpell.modOf(o)
            if mc == 1 {
                ca[5] += 1
            } else if mc == 2 {
                ca[6] += 1
            } else if mc == 3 {
                hornC += 1
            } else if mc == 4 {
                strokeC += 1
            }
            if mo == 1 {
                oa[5] += 1
            } else if mo == 2 {
                oa[6] += 1
            } else if mo == 3 {
                hornO += 1
            } else if mo == 4 {
                strokeO += 1
            }
            if k == tp {
                if T >= 1 && T <= 4 {
                    ca[T] += 1
                } else if T == 5 {
                    dotC += 1
                }
            }
            let to = VietSpell.toneOf(o)
            if to >= 1 && to <= 4 {
                oa[to] += 1
            } else if to == 5 {
                dotO += 1
            }
        }
        var nC = 0, nO = 0, common = 0
        for i in 1..<7 {
            nC += ca[i]
            nO += oa[i]
            common += min(ca[i], oa[i])
        }
        let missing = nC - common, extra = nO - common
        var c = foreign * VietSpell.cForeign
        if missing != 0 || extra != 0 {
            if nC >= 2 && common == nC - 1 && extra == 0 {
                // mất một trong hai dấu chồng: dấu phụ (hay gặp) hay dấu thanh
                let modLost = ca[5] > oa[5] || ca[6] > oa[6]
                c += modLost ? VietSpell.cStkDropMod : VietSpell.cStkDropTone
            } else if nC >= 2 && common == nC - 1 && extra == 1 {
                c += VietSpell.cStkSub
            } else if nC >= 2 && common == 0 && nO == 1 {
                c += VietSpell.cStkMerge
            } else if nC >= 2 && nO == 0 {
                c += VietSpell.cStkDrop2
            } else if nC == 1 && nO == 0 {
                c += VietSpell.cDrop1
            } else if nC == 1 && common == 0 && nO == 1 {
                c += VietSpell.cSub1
            } else {
                let subs = min(missing, extra)
                c += subs * VietSpell.cSub1 + (missing - subs) * VietSpell.cDrop1 + (extra - subs) * VietSpell.cAdd
            }
        }
        if hornC > hornO {
            c += (hornC - hornO) * VietSpell.cDropHorn
        } else {
            c += (hornO - hornC) * VietSpell.cAddHorn
        }
        if dotC > dotO {
            c += (dotC - dotO) * VietSpell.cDropDot
        } else {
            c += (dotO - dotC) * VietSpell.cAddDot
        }
        if strokeC > strokeO {
            c += (strokeC - strokeO) * VietSpell.cDropStroke
        } else {
            c += (strokeO - strokeC) * VietSpell.cAddStroke
        }
        return c
    }

    /// Số trong từ có chữ I / l / O lẫn vào ("I4" -> "14", "2O26" -> "2026", "Dl2" -> "D12"): phần số (sau tối đa hai chữ hoa không phải
    /// I / O đứng đầu) chỉ gồm chữ số, dấu . , và các chữ I l O; có ít nhất một chữ số thật; mỗi chữ nhầm đứng sát một chữ số
    /// hoặc dấu . ,. Trả về chữ đã sửa; nil nếu không phải trường hợp này.
    static func numericFix(_ t: Tok) -> String? {
        let cps = t.cps
        let a = t.uStart[t.pre], b = t.uStart[t.post]
        var pre = 0
        while a + pre < b && pre < 2 && cps[a + pre] >= 65 && cps[a + pre] <= 90 && cps[a + pre] != 73 && cps[a + pre] != 79 { pre += 1 }
        let from = a + pre
        if from >= b { return nil }
        var real = 0, conf = 0
        for i in from..<b {
            let c = cps[i]
            if c >= 48 && c <= 57 {
                real += 1
            } else if c == 73 || c == 108 || c == 79 {
                conf += 1
            } else if c != 46 && c != 44 {
                return nil
            }
        }
        if real == 0 || conf == 0 || cps[from] == 46 || cps[from] == 44 { return nil }
        for i in from..<b {
            let c = cps[i]
            if c != 73 && c != 108 && c != 79 { continue }
            var near = false
            for d in [-1, 1] {
                let j = i + d
                if j < from || j >= b { continue }
                let e = cps[j]
                if (e >= 48 && e <= 57) || e == 46 || e == 44 { near = true }
            }
            if !near { return nil }
        }
        var sb = String.UnicodeScalarView()
        for i in 0..<cps.count {
            var c = cps[i]
            if i >= from && i < b && (c == 73 || c == 108) {
                c = 49
            } else if i >= from && i < b && c == 79 {
                c = 48
            }
            sb.append(Unicode.Scalar(UInt32(c))!)
        }
        return String(sb)
    }

    // MARK: giải mã một đoạn dòng

    /// 100 log10 x (làm tròn, số nguyên; x >= 1).
    static func log100(_ x0: Int) -> Int {
        var x = x0, add = 0
        while x > 100 {
            x = (x + 5) / 10
            add += 100
        }
        return log100Table[max(x, 1)] + add
    }

    /// Thưởng "bộ nhớ đệm" khi âm tiết s xuất hiện n lần ở chỗ khác trên trang có N từ tiếng Việt: P(c | trang) = 0,9 P(c)
    /// + 0,1 n / N -> 100 log10(0,9 + 0,1 n / (N P(c))).
    func cacheOf(_ s: Int, _ n: Int, _ pageN: Int) -> Int {
        if s < 0 || n <= 0 { return 0 }
        let z = cost[s] - VietSpell.log100(max(pageN, 20)) + VietSpell.log100(n)
        if z <= 0 { return 0 }
        let g: Int
        if z >= 400 {
            g = z - 100
        } else {
            let i = z / 25, r = z - 25 * i
            g = VietSpell.cacheG[i] + ((VietSpell.cacheG[i + 1] - VietSpell.cacheG[i]) * r + 12) / 25
        }
        return min(g, VietSpell.cacheMax)
    }

    func cacheBonus(_ t: Tok, _ k: Int, _ seen: [Int]) -> Int {
        let s = t.cSyl[k] >= 0 ? t.cSyl[k] : t.sid
        if s < 0 { return 0 }
        var c = cacheOf(s, seen[s] - (t.sid == s ? 1 : 0), seen[count])
        // chính chữ đọc được lặp lại ở chỗ khác: thường là cùng một lỗi đọc của bộ nhận dạng trên cùng một chữ in -> thưởng ít
        if s == t.sid { c = min(c, VietSpell.cacheKeepMax) }
        return c
    }

    static func sylOf(_ t: Tok, _ k: Int) -> Int {
        return t.cSyl[k] >= 0 ? t.cSyl[k] : t.sid
    }

    /// Mức từ ghép của hai từ liền nhau với các ứng viên đã chọn (0 nếu có dấu câu ở giữa).
    func edge(_ a: Tok, _ ka: Int, _ b: Tok, _ kb: Int) -> Int {
        if a.puncAfter || b.puncBefore { return 0 }
        return pairLevel(VietSpell.sylOf(a, ka), VietSpell.sylOf(b, kb))
    }

    /// Viterbi trên ts[from, to); lặp lại khi có từ bị buộc giữ nguyên (phương án đổi không đủ chắc chắn). before, after: âm
    /// tiết ở mép dòng trên / dòng dưới (edgeSyl).
    func decode(_ ts: [Tok], _ from: Int, _ to: Int, _ seen: [Int], _ before: Int, _ after: Int) {
        let n = to - from
        let inf = VietSpell.inf
        for _ in 0..<6 {
            var dp = [[Int]](), back = [[Int]]()
            for i in 0..<n {
                let t = ts[from + i]
                var d = [Int](repeating: 0, count: t.nc), bk = [Int](repeating: 0, count: t.nc)
                for k in 0..<t.nc {
                    if t.forced && t.cSyl[k] >= 0 {
                        d[k] = inf
                        continue
                    }
                    let node = t.cCost[k] - cacheBonus(t, k, seen)
                    if i == 0 {
                        d[k] = node
                        bk[k] = -1
                        continue
                    }
                    let p = ts[from + i - 1]
                    var bestV = Int(Int32.max), bestJ = 0
                    for j in 0..<p.nc {
                        if dp[i - 1][j] >= inf { continue }
                        let v = dp[i - 1][j] - VietSpell.pairBonus[edge(p, j, t, k)]
                        if v < bestV {
                            bestV = v
                            bestJ = j
                        }
                    }
                    d[k] = bestV >= inf ? inf : bestV + node
                    bk[k] = bestJ
                }
                dp.append(d)
                back.append(bk)
            }
            var last = 0
            for k in 1..<max(1, ts[to - 1].nc) where dp[n - 1][k] < dp[n - 1][last] { last = k }
            var i = n - 1
            while i >= 0 {
                ts[from + i].choice = last
                if i > 0 { last = back[i][last] }
                i -= 1
            }
            // từ có trong từ điển chỉ đổi khi chắc chắn
            var changed = false
            for i in 0..<n {
                let t = ts[from + i]
                let k = t.choice
                if t.cSyl[k] < 0 || t.forced { continue }
                let keep = VietSpell.keepIndex(t)
                let p: Tok? = i > 0 ? ts[from + i - 1] : nil, q: Tok? = i + 1 < n ? ts[from + i + 1] : nil
                let pv = t.status == VietSpell.stValid ? VietSpell.pairGate : VietSpell.pairBonus
                var pk = p != nil ? pv[edge(p!, p!.choice, t, k)] : 0, qk = q != nil ? pv[edge(t, k, q!, q!.choice)] : 0
                let pKeep = p != nil ? pv[edge(p!, p!.choice, t, keep)] : 0, qKeep = q != nil ? pv[edge(t, keep, q!, q!.choice)] : 0
                if t.status == VietSpell.stValid {
                    // âm tiết bên cạnh đã thuộc từ ghép khác với âm tiết kế tiếp của nó (kể cả qua chỗ xuống dòng) thì không làm
                    // chứng cho phương án mới: hai từ ghép không chồng lên nhau ("dán nhãn tài sản": "tài" thuộc "tài sản",
                    // không phải "nhân tài")
                    if pk > 0 && (i > 1 ? edge(ts[from + i - 2], ts[from + i - 2].choice, p!, p!.choice) >= 2
                        : from + i == 1 && !p!.puncBefore && pairLevel(before, VietSpell.sylOf(p!, p!.choice)) >= 2) { pk = 0 }
                    if qk > 0 && (i + 2 < n ? edge(q!, q!.choice, ts[from + i + 2], ts[from + i + 2].choice) >= 2
                        : from + i + 2 == ts.count && !q!.puncAfter && pairLevel(VietSpell.sylOf(q!, q!.choice), after) >= 2) { qk = 0 }
                }
                let costNew = t.cCost[k] - cacheBonus(t, k, seen) - pk - qk
                let costKeep = t.cCost[keep] - cacheBonus(t, keep, seen) - pKeep - qKeep
                let ok: Bool
                if t.status == VietSpell.stValid {
                    // ngữ cảnh phải nghiêng hẳn về phương án mới; âm tiết đọc được rất hiếm thì chỉ cần lỗi đọc nhẹ; từ viết hoa
                    // chữ đầu đứng cạnh từ viết hoa chữ đầu khác là tên riêng: giữ nguyên
                    let cache = cacheBonus(t, k, seen) - cacheBonus(t, keep, seen)
                    let ctx = pk + qk - pKeep - qKeep + cache
                    let rare = cost[t.sid] >= VietSpell.rare && t.cCost[k] - cost[t.cSyl[k]] <= VietSpell.rareChannel && !t.cap
                    // (kể cả khi từ bên cạnh không có trong từ điển: địa danh "Séo Lủng" trên trang có "LŨNG CÚ")
                    let name = t.casePat == VietSpell.caseTitle
                        && ((p != nil && p!.casePat == VietSpell.caseTitle)
                            || (q != nil && q!.casePat == VietSpell.caseTitle)
                            || VietSpell.besideInitial(ts, from + i))
                    // chữ đọc được đã là TỪ GHÉP (có ở cả hai từ điển) với chữ ĐỌC ĐƯỢC bên cạnh: cả hai đúng chính tả. Không có
                    // phép kiểm này thì hai âm tiết hiếm của một từ láy cùng bị đổi — phương án mới của từ này xoá mất ngữ cảnh
                    // "giữ nguyên" của từ kia ("bụ bẫm" -> "bu bấm", "móm mém" -> "món mềm", "lẫm chẫm" -> "lầm chấm").
                    let pairBeside = (p != nil && edge(p!, VietSpell.keepIndex(p!), t, keep) >= 2)
                        || (q != nil && edge(t, keep, q!, VietSpell.keepIndex(q!)) >= 2)
                    let pairWrapped = (from + i == 0 && !t.puncBefore && pairLevel(before, t.sid) >= 2)
                        || (from + i + 1 == ts.count && !t.puncAfter && pairLevel(t.sid, after) >= 2)
                    let pairOrig = pairBeside || pairWrapped
                    ok = !name && !pairOrig && costKeep - costNew >= VietSpell.marginValid
                        && (ctx >= VietSpell.ctxSupport || cache >= VietSpell.cacheSupport || rare)
                } else {
                    // từ viết hoa đúng hình dạng âm tiết mà từ điển không có thường là tên riêng ("ĐOA" của "ĐẮK ĐOA"): chỉ
                    // đổi thành âm tiết hay gặp ("PHIỆU" -> "PHIẾU"), không thành âm tiết hiếm ("ĐỌA")
                    var good = costNew < costKeep && !(t.cap && t.status == VietSpell.stUnknown && cost[t.cSyl[k]] > VietSpell.capFreq)
                    if good && VietSpell.speculative(t, k) {
                        // phương án phỏng đoán: cần từ ghép với âm tiết bên cạnh mà âm tiết đó không phải cũng do phỏng
                        // đoán mà ra ("Đắk Lắk" không thành "Đã Là" vì hai phương án tự làm ngữ cảnh cho nhau); chữ viết
                        // thường thì có ở chỗ khác trên trang cũng tính. Từ viết hoa đúng hình dạng âm tiết hoặc phải bớt /
                        // thêm chữ cái: từ ghép phải có ở cả hai từ điển (từ điển một phía có cả địa danh: "Bắc An",
                        // "Xuân Yên"). Vừa bớt chữ cái vừa bỏ dấu đã đọc được ("Kạn" -> "An"): không bao giờ.
                        let fl = t.cFlag[k]
                        let g = from + i, sNew = t.cSyl[k]
                        var sup = 0
                        if g > 0 && !ts[g - 1].puncAfter && !t.puncBefore {
                            sup += VietSpell.pairBonus[pairLevel(VietSpell.solidSyl(ts[g - 1]), sNew)]
                        }
                        if g + 1 < ts.count && !t.puncAfter && !ts[g + 1].puncBefore {
                            sup += VietSpell.pairBonus[pairLevel(sNew, VietSpell.solidSyl(ts[g + 1]))]
                        }
                        if t.casePat == VietSpell.caseLower { sup += cacheBonus(t, k, seen) - cacheBonus(t, keep, seen) }
                        let edit = (fl & (VietSpell.vEdit | VietSpell.vIns)) != 0
                        let need = t.cap && (t.status == VietSpell.stUnknown || edit) ? VietSpell.pairBonus[2] : VietSpell.ctxSupport
                        good = sup >= need && !(edit && (fl & VietSpell.vLoss) != 0)
                    }
                    ok = good
                }
                if !ok {
                    t.forced = true
                    changed = true
                }
            }
            if !changed { return }
        }
        // không ổn định sau nhiều vòng: giữ nguyên các từ có trong từ điển
        for i in 0..<n {
            let t = ts[from + i]
            if t.status == VietSpell.stValid || t.forced { t.choice = VietSpell.keepIndex(t) }
        }
    }

    /// Ứng viên k của từ t là phương án PHỎNG ĐOÁN — tên riêng / địa danh / từ nước ngoài ngoài từ điển ("Đắk Lắk", "Bắc
    /// Kạn", "Krông Pắc", "Ia Grai", "Pác Nặm", "Bru") trông y như chữ đọc sai kiểu đó, nên chỉ được chọn khi ngữ cảnh ủng
    /// hộ (xem decode):
    /// chữ đọc được phải "sạch" (không chữ lạ, tối đa một dấu thanh, hoa / thường đúng kiểu, không lẫn chữ số — chữ không
    /// sạch chắc chắn là chữ hỏng: "Cáải", "sQUÁN", "Tön") và:
    ///  - phải bớt một chữ cái ("Kạn" -> "An", "ôtô" -> "tô"), hoặc từ viết hoa phải thêm âm cuối ("Niê" -> "Niên");
    ///  - "I hoa đầu từ là chữ l" ở chữ không dấu ("Ia" -> "là"; chữ có dấu thì không — "Iàm", "Iớn" không phải tên riêng);
    ///  - từ viết hoa toàn bộ mà ứng viên ít dấu hơn chữ đọc được ("NẶM" -> "NĂM", "PẮC" -> "PÁC") hoặc phải thay chữ cái
    ///    (chữ hoa L / I, M / N không giống nhau như chữ thường: "GLƠI" -> "GIỚI");
    ///  - thay chữ cái ở chữ không dấu viết hoa ("Bru" -> "Bưu");
    ///  - từ viết hoa chữ đầu đứng ở vị trí tên riêng ("bà Nặm", "Krông Pắc", "Nghiêm Xuân Yêm").
    /// Giữ nguyên và âm tiết có trong từ điển (đã có điều kiện riêng) không phải phỏng đoán.
    static func speculative(_ t: Tok, _ k: Int) -> Bool {
        if t.cSyl[k] < 0 || t.status == stValid || !t.clean { return false }
        let fl = t.cFlag[k]
        if (fl & vEdit) != 0 || ((fl & vIns) != 0 && t.cap) { return true }
        if (fl & vIL) != 0 { return !t.marked }
        if t.casePat == caseUpper { return (fl & (vLoss | vSubst)) != 0 }
        if (fl & vSubst) != 0 && t.rescued && t.casePat != caseLower { return true }
        return t.casePat == caseTitle && t.nameCtx
    }

    /// Âm tiết "chắc chắn" của một từ làm ngữ cảnh cho phương án phỏng đoán của từ bên cạnh: âm tiết đang chọn nếu nó không
    /// phải cũng do phỏng đoán mà ra; từ có trong từ điển mà không có phương án nào khác thì chính nó; không có: -1.
    static func solidSyl(_ t: Tok) -> Int {
        if t.kind != kViet { return t.sid }
        return speculative(t, t.choice) ? -1 : sylOf(t, t.choice)
    }

    static func keepIndex(_ t: Tok) -> Int {
        for k in 0..<t.nc where t.cSyl[k] < 0 { return k }
        return 0
    }

    /// Chữ của từ khi chọn ứng viên k: dấu câu trước + âm tiết (đúng kiểu chữ, kiểu đặt dấu) + dấu câu sau.
    func render(_ t: Tok, _ k: Int) -> String {
        let s = t.cSyl[k]
        let sl = lets[s]
        let n = sl.count
        let T = tone[s]
        var tp = tpos[s]
        let i = vStart[s], j = vEnd[s]
        if !t.styleNew && j == n && j - i == 2 && VietSpell.oaLike(sl, i) && VietSpell.modOf(sl[i]) == 0 && VietSpell.modOf(sl[i + 1]) == 0 {
            tp = i
        }
        var sb = String.UnicodeScalarView()
        for q in 0..<t.uStart[t.pre] { sb.append(Unicode.Scalar(UInt32(t.cps[q]))!) }
        let cs = t.cCase[k]
        for q in 0..<n {
            let up = cs == VietSpell.caseUpper || (cs == VietSpell.caseTitle && q == 0)
            let g = VietSpell.glyph(VietSpell.baseOf(sl[q]), VietSpell.modOf(sl[q]), q == tp ? T : 0, up)
            sb.append(Unicode.Scalar(UInt32(g))!)
        }
        for q in t.uStart[t.post]..<t.cps.count { sb.append(Unicode.Scalar(UInt32(t.cps[q]))!) }
        return String(sb)
    }
}
