import UIKit

/// Một trang: ảnh gốc + tứ giác cắt + bộ lọc + góc xoay; ảnh kết quả được sinh lại khi tham số đổi.
struct Page: Codable, Equatable {
    var id: String
    var src: String
    var srcW: Int
    var srcH: Int
    var quad: [Double]?
    var auto: Bool = true
    var rot: Int = 0
    var filter: Int = Enhancer.magic
    var warp: String?
    var out: String?
    /// "Xóa thông minh" (nil nếu không có).
    var erase: [EraseOp]?
    /// "Đánh dấu" (nil nếu không có).
    var marks: [Mark]?
    /// Tiêu đề trang đã điền số trang (DocStore.save đồng bộ từ Doc.header).
    var hdr: String?
    /// Phát hiện ngón tay giữ giấy: nil chưa kiểm tra, 1 có, 2 không.
    var finger: Int?
    /// Tên ảnh nắn phẳng đã kiểm tra ngón tay.
    var fingerKey: String?
    /// Người dùng đã tắt lời nhắc ngón tay cho trang này.
    var fingerOff: Bool?

    /// Nhận kết quả từ bản sao đã chạy qua ImageOps.render (ảnh nắn phẳng, ảnh kết quả, kết quả dò ngón tay).
    mutating func takeResult(_ np: Page) {
        warp = np.warp
        out = np.out
        if let k = np.fingerKey, k != fingerKey {
            finger = np.finger
            fingerKey = k
            fingerOff = nil
        }
    }

    /// Xoá mọi chỉnh sửa gắn với ảnh gốc cũ (khi chụp lại).
    mutating func clearEdits() {
        erase = nil
        marks = nil
        finger = nil
        fingerKey = nil
        fingerOff = nil
    }

    var quadPoints: [CGPoint]? {
        guard let q = quad, q.count == 8 else { return nil }
        return (0..<4).map { CGPoint(x: q[2 * $0], y: q[2 * $0 + 1]) }
    }

    static func pack(_ pts: [CGPoint]) -> [Double] {
        var r = [Double]()
        for p in pts {
            // giá trị không hữu hạn làm JSONEncoder báo lỗi -> tài liệu không lưu được nữa
            r.append(p.x.isFinite ? Double(p.x) : 0)
            r.append(p.y.isFinite ? Double(p.y) : 0)
        }
        return r
    }
}

final class Doc: Codable {
    var id: String
    var title: String
    var created: Date
    var modified: Date
    var draft: Bool
    var pages: [Page]
    /// Tiêu đề trang (dòng chữ lề trên + số trang); nil nếu không dùng.
    var header: PageHeader?
    /// Đã bị xoá: mọi lần lưu sau đó bị bỏ qua (không tạo lại thư mục). Không ghi vào doc.json.
    var deleted = false

    private enum CodingKeys: String, CodingKey {
        case id, title, created, modified, draft, pages, header
    }

    /// Điền tiêu đề trang (kèm số trang) cho từng trang theo `header`. Gọi mỗi lần lưu nên khi thêm/xoá trang
    /// số trang tự đổi; trang nào đổi tiêu đề thì tên ảnh kết quả đổi theo và được xử lý lại.
    func syncHeader() {
        let n = pages.count
        for i in 0..<n {
            let h = header?.resolve(i, n)
            if pages[i].hdr != h { pages[i].hdr = h }
        }
    }

    init(id: String, title: String, draft: Bool) {
        self.id = id
        self.title = title
        self.created = Date()
        self.modified = self.created
        self.draft = draft
        self.pages = []
    }

    func index(of pageId: String) -> Int? {
        return pages.firstIndex { $0.id == pageId }
    }
}

/// Lưu tài liệu: Application Support/docs/<id>/doc.json + ảnh từng trang (không lộ ra ứng dụng Tệp).
final class DocStore {
    static let shared = DocStore()
    let root: URL
    private let fm = FileManager.default

    /// Tài liệu đang có trong bộ nhớ, theo id (xem `shared(_:)`).
    private let live = NSMapTable<NSString, Doc>.strongToWeakObjects()
    private let liveLock = NSLock()

    private init() {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        root = base.appendingPathComponent("docs", isDirectory: true)
        try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }

    /// Mọi màn hình dùng CHUNG một đối tượng cho mỗi tài liệu: danh sách ở trang chủ nạp lại từ đĩa chậm một nhịp, mở một bản đọc
    /// cũ rồi lưu nó là ghi đè mất trang vừa thêm. Trả về đối tượng đang dùng của tài liệu này, chưa có thì nhận chính `d`.
    func shared(_ d: Doc) -> Doc {
        liveLock.lock()
        defer { liveLock.unlock() }
        let key = d.id as NSString
        if let cur = live.object(forKey: key), !cur.deleted { return cur }
        live.setObject(d, forKey: key)
        return d
    }

    func dir(_ doc: Doc) -> URL {
        return root.appendingPathComponent(doc.id, isDirectory: true)
    }

    func url(_ doc: Doc, _ name: String) -> URL {
        return dir(doc).appendingPathComponent(name)
    }

    func newId(_ prefix: String) -> String {
        let t = Int(Date().timeIntervalSince1970 * 1000)
        return prefix + String(t, radix: 36) + String(Int.random(in: 0..<46656), radix: 36)
    }

    func create(draft: Bool) -> Doc {
        let d = Doc(id: newId("d"), title: Theme.newTitle(Date()), draft: draft)
        try? fm.createDirectory(at: dir(d), withIntermediateDirectories: true)
        save(d)
        return shared(d)
    }

    /// Ghi doc.json; ném lỗi nếu không ghi được (hết dung lượng), bản trước trên đĩa còn nguyên.
    func write(_ doc: Doc) throws {
        // tài liệu đã xoá (hoặc thư mục không còn) thì không ghi lại, tránh "hồi sinh" tài liệu rỗng
        // khi một việc xử lý ảnh ở luồng nền xong muộn
        guard !doc.deleted, fm.fileExists(atPath: dir(doc).path) else { return }
        doc.syncHeader()
        let enc = JSONEncoder()
        enc.dateEncodingStrategy = .millisecondsSince1970
        let data = try enc.encode(doc)
        try data.write(to: url(doc, "doc.json"), options: .atomic)
    }

    /// Như write nhưng chỉ trả về false khi không ghi được. Chỉ dùng cho những lần lưu mà mất cũng không sao (kết quả xử lý
    /// lại được); thay đổi của người dùng thì ghi bằng UIViewController.saveDoc để họ biết là chưa lưu được.
    @discardableResult
    func save(_ doc: Doc) -> Bool {
        return (try? write(doc)) != nil
    }

    /// Bản trên đĩa (đối tượng riêng; màn hình nào định sửa nó thì lấy qua `shared`).
    func load(_ id: String) -> Doc? {
        let u = root.appendingPathComponent(id, isDirectory: true).appendingPathComponent("doc.json")
        guard let data = try? Data(contentsOf: u) else { return nil }
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .millisecondsSince1970
        return try? dec.decode(Doc.self, from: data)
    }

    func list() -> [Doc] {
        guard let items = try? fm.contentsOfDirectory(atPath: root.path) else { return [] }
        var out = [Doc]()
        for id in items {
            if let d = load(id), !d.draft, !d.pages.isEmpty { out.append(d) }
        }
        return out.sorted { $0.modified > $1.modified }
    }

    func delete(_ doc: Doc) {
        doc.deleted = true
        try? fm.removeItem(at: dir(doc))
    }

    /// Gọi một lần lúc mở ứng dụng (chưa màn hình nào dùng tài liệu):
    /// - bản nháp còn trang là do lần trước ứng dụng bị đóng giữa lúc quét -> đưa trở lại danh sách thay vì để mất;
    /// - bản nháp / tài liệu không có trang, thư mục chưa kịp ghi doc.json -> xoá;
    /// - dọn file tạm đã chia sẻ.
    /// Thư mục có doc.json nhưng không đọc được thì để nguyên (không xoá ảnh của người dùng).
    /// Trả về số tài liệu được khôi phục.
    @discardableResult
    func startupMaintenance() -> Int {
        var recovered = 0
        if let items = try? fm.contentsOfDirectory(atPath: root.path) {
            for id in items {
                let dirURL = root.appendingPathComponent(id, isDirectory: true)
                guard let d = load(id) else {
                    // tạo tài liệu bị ngắt trước khi ghi doc.json -> thư mục rác
                    if !fm.fileExists(atPath: dirURL.appendingPathComponent("doc.json").path) {
                        try? fm.removeItem(at: dirURL)
                    }
                    continue
                }
                if d.draft {
                    // bỏ trang mất ảnh gốc (không thể xử lý lại)
                    d.pages.removeAll { !fm.fileExists(atPath: url(d, $0.src).path) }
                }
                if d.pages.isEmpty {
                    delete(d)
                } else if d.draft {
                    d.draft = false
                    if save(d) { recovered += 1 }
                }
            }
        }
        let share = fm.temporaryDirectory.appendingPathComponent("share", isDirectory: true)
        try? fm.removeItem(at: share)
        return recovered
    }

    /// Thêm trang mới từ ảnh (đã xoay đúng chiều). Trả về trang vừa thêm.
    @discardableResult
    func addPage(_ doc: Doc, image: UIImage, quad: [CGPoint]?, auto: Bool) throws -> Page {
        let img = ImageOps.normalized(image, maxDim: ImageOps.maxSrc)
        guard let cg = img.cgImage, let data = UIImage(cgImage: cg).jpegData(compressionQuality: 0.92) else {
            throw NSError(domain: "DocStore", code: 1, userInfo: [NSLocalizedDescriptionKey: "Không lưu được ảnh"])
        }
        let pid = newId("p")
        let name = pid + "_src.jpg"
        // thư mục chưa tạo được lúc mở tài liệu mới (hết dung lượng): thử lại để báo đúng nguyên nhân
        if !doc.deleted { try fm.createDirectory(at: dir(doc), withIntermediateDirectories: true) }
        try data.write(to: url(doc, name), options: .atomic)
        let sx = CGFloat(cg.width) / max(1, img.size.width * img.scale)
        let sy = CGFloat(cg.height) / max(1, img.size.height * img.scale)
        var q: [Double]? = nil
        if let quad = quad { q = Page.pack(Geom.scale(quad, sx, sy)) }
        let p = Page(id: pid, src: name, srcW: cg.width, srcH: cg.height, quad: q, auto: auto)
        let before = doc.modified
        doc.pages.append(p)
        doc.modified = Date()
        do {
            try write(doc)
        } catch {
            // không ghi được tài liệu (hết dung lượng): bỏ trang vừa thêm, nếu không nó mất lặng lẽ khi đóng ứng dụng
            doc.pages.removeAll { $0.id == pid }
            doc.modified = before
            doc.syncHeader()
            try? fm.removeItem(at: url(doc, name))
            throw error
        }
        return p
    }

    /// Chụp lại: thay ảnh gốc của trang.
    func replaceSource(_ doc: Doc, pageId: String, image: UIImage, quad: [CGPoint]?, auto: Bool) throws {
        guard let i = doc.index(of: pageId) else { return }
        let img = ImageOps.normalized(image, maxDim: ImageOps.maxSrc)
        guard let cg = img.cgImage, let data = UIImage(cgImage: cg).jpegData(compressionQuality: 0.92) else {
            throw NSError(domain: "DocStore", code: 1, userInfo: [NSLocalizedDescriptionKey: "Không lưu được ảnh"])
        }
        // ghi được ảnh mới + doc.json rồi mới xoá ảnh cũ: lỗi ở bước nào (hết dung lượng) thì trang cũ vẫn còn nguyên
        let name = newId("s") + "_src.jpg"
        try data.write(to: url(doc, name), options: .atomic)
        let old = doc.pages[i], before = doc.modified
        var p = old
        p.src = name
        p.srcW = cg.width
        p.srcH = cg.height
        p.quad = quad.map { Page.pack($0) }
        p.auto = auto
        p.rot = 0
        p.warp = nil
        p.out = nil
        // nét xoá / đánh dấu thuộc về ảnh cũ
        p.clearEdits()
        doc.pages[i] = p
        doc.modified = Date()
        do {
            try write(doc)
        } catch {
            doc.pages[i] = old
            doc.modified = before
            try? fm.removeItem(at: url(doc, name))
            throw error
        }
        removeFiles(doc, old)
    }

    func removePage(_ doc: Doc, pageId: String) throws {
        try removePages(doc, [pageId])
    }

    /// Bỏ các trang khỏi tài liệu và lưu; ảnh của trang chỉ bị xoá khi đã ghi được doc.json (nếu không, tài liệu trên đĩa còn
    /// trang mà ảnh gốc đã mất). Không ghi được thì giữ lại tất cả các trang và ném lỗi.
    func removePages(_ doc: Doc, _ ids: [String]) throws {
        let all = doc.pages, before = doc.modified
        let drop = all.filter { ids.contains($0.id) }
        if drop.isEmpty { return }
        doc.pages.removeAll { ids.contains($0.id) }
        doc.modified = Date()
        do {
            do {
                try write(doc)
            } catch {
                // hết dung lượng mà người dùng đang xoá để lấy chỗ: bỏ trước các ảnh dựng lại được rồi thử lại
                for p in drop {
                    for n in [p.warp, p.out].compactMap({ $0 }) { try? fm.removeItem(at: url(doc, n)) }
                }
                try write(doc)
            }
        } catch {
            doc.pages = all
            doc.modified = before
            // write đã đánh số lại các trang còn lại: trả về như cũ
            doc.syncHeader()
            throw error
        }
        for p in drop { removeFiles(doc, p) }
    }

    private func removeFiles(_ doc: Doc, _ p: Page) {
        for n in [p.src, p.warp, p.out].compactMap({ $0 }) {
            try? fm.removeItem(at: url(doc, n))
        }
    }

    func outReady(_ doc: Doc, _ p: Page) -> Bool {
        guard let o = p.out else { return false }
        return fm.fileExists(atPath: url(doc, o).path)
    }

    /// Các file mà tài liệu đang dùng (kể cả chữ ký đặt trên trang).
    private func referenced(_ doc: Doc) -> Set<String> {
        var keep: Set<String> = ["doc.json"]
        for p in doc.pages {
            keep.insert(p.src)
            if let w = p.warp { keep.insert(w) }
            if let o = p.out { keep.insert(o) }
            for m in p.marks ?? [] {
                if let f = m.f { keep.insert(f) }
            }
        }
        return keep
    }

    /// Xoá ảnh trung gian không còn dùng. Ảnh gốc / chữ ký / file tạm mồ côi (ứng dụng bị tắt giữa lúc chụp lại, đặt chữ ký
    /// rồi bỏ...) chỉ dọn khi đã cũ hơn một ngày, phòng khi màn hình khác vừa ghi xong mà chưa kịp lưu tài liệu.
    func gc(_ doc: Doc) {
        let keep = referenced(doc)
        guard let items = try? fm.contentsOfDirectory(atPath: dir(doc).path) else { return }
        let old = Date().addingTimeInterval(-24 * 3600)
        for n in items where !keep.contains(n) {
            let u = url(doc, n)
            var drop = n.hasPrefix("w_") || n.hasPrefix("o_")
            if !drop && (n.hasSuffix("_src.jpg") || n.hasPrefix("sg_") || n.hasPrefix(".dat.nosync")) {
                let t = (try? fm.attributesOfItem(atPath: u.path))?[.modificationDate] as? Date
                drop = t.map { $0 < old } ?? false
            }
            if drop { try? fm.removeItem(at: u) }
        }
    }

    /// Thư viện chữ ký đã lưu (PNG nền trong suốt), dùng chung cho mọi tài liệu.
    var signDir: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let d = base.appendingPathComponent("signs", isDirectory: true)
        try? fm.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }

    /// Các chữ ký đã lưu, mới nhất trước.
    func signLibrary() -> [URL] {
        let keys: [URLResourceKey] = [.contentModificationDateKey]
        guard let items = try? fm.contentsOfDirectory(at: signDir, includingPropertiesForKeys: keys) else { return [] }
        let pngs = items.filter { $0.pathExtension.lowercased() == "png" }
        func date(_ u: URL) -> Date {
            return (try? u.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? Date.distantPast
        }
        return pngs.sorted { date($0) > date($1) }
    }

    static let prefsPdfSize = "pdf_size"

    var pdfSize: Int {
        get { UserDefaults.standard.integer(forKey: DocStore.prefsPdfSize) }
        set { UserDefaults.standard.set(newValue, forKey: DocStore.prefsPdfSize) }
    }

    static func pdfSizeName(_ v: Int) -> String {
        switch v {
        case PdfWriter.sizeLetter: return "Letter"
        case PdfWriter.sizeFit: return "Theo ảnh"
        default: return "A4"
        }
    }
}
