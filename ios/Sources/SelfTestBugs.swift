import Photos
import UIKit

/// Ngón tay giả: UITouch không cho đặt toạ độ nên thay `location(in:)`; bước thử gọi thẳng touchesBegan / Moved / Ended của khung vẽ.
private final class FakeTouch: UITouch {
    var at = CGPoint.zero
    override func location(in view: UIView?) -> CGPoint { return at }
}

/// Dữ liệu giữ giữa các bước.
private enum Keep {
    static var doc: Doc?
    static var crop: CropViewController?
    static var quad = [CGPoint]()
    static var photos = -1
}

private final class Counter {
    var a = 0, b = 0, c = 0
}

/// Kiểm lại các lỗi tìm thấy ở đợt kiểm thử toàn diện bản 1.7: mất trang khi hết dung lượng, nét / góc không tới chỗ nhấc tay,
/// ứng dụng xuống nền giữa lúc xử lý, ✕ bỏ thay đổi không hỏi, ảnh kết quả hỏng... (cùng nội dung với android/app/src/test).
extension SelfTest {
    func addBugSteps() {
        addRun("lưu trữ: không ghi được thì giữ nguyên trang") { self.runStoreFailureChecks() }
        addRun("lưu trữ: dọn ảnh mồ côi, một đối tượng cho mỗi tài liệu, cắt dán trang hỏng") { self.runStoreCleanupChecks() }
        addRun("chạm: nét vẽ, hình, mục, khung ký, góc cắt") { self.runTouchChecks() }
        addRun("ứng dụng xuống nền giữa lúc xử lý ảnh") { self.runForegroundChecks() }
        addCropRaceSteps()
        addScreenSteps()
    }

    // MARK: lưu trữ

    /// Làm cho doc.json không ghi được (một thư mục có file bên trong chiếm tên đó) như khi hết dung lượng giữa chừng: ảnh vẫn
    /// ghi được còn tài liệu thì không.
    private func block(_ d: Doc) {
        let u = DocStore.shared.url(d, "doc.json")
        try? FileManager.default.removeItem(at: u)
        try? FileManager.default.createDirectory(at: u, withIntermediateDirectories: true)
        try? Data("x".utf8).write(to: u.appendingPathComponent("x"))
    }

    private func unblock(_ d: Doc) {
        try? FileManager.default.removeItem(at: DocStore.shared.url(d, "doc.json"))
        DocStore.shared.save(d)
    }

    private func srcFiles(_ d: Doc) -> Int {
        let items = (try? FileManager.default.contentsOfDirectory(atPath: DocStore.shared.dir(d).path)) ?? []
        return items.filter { $0.hasSuffix("_src.jpg") }.count
    }

    private func runStoreFailureChecks() {
        let store = DocStore.shared
        guard let img = SelfTest.testImage("doc_5_blue") else {
            check(false, "đọc ảnh thử doc_5_blue")
            return
        }
        let d = store.create(draft: false)
        defer { store.delete(d) }
        _ = try? store.addPage(d, image: img, quad: nil, auto: true)
        _ = try? store.addPage(d, image: img, quad: nil, auto: true)
        guard d.pages.count == 2, srcFiles(d) == 2 else {
            check(false, "không tạo được tài liệu thử 2 trang")
            return
        }
        let ids = d.pages.map { $0.id }, src = d.pages[0].src, when = d.modified
        block(d)
        var threw = 0
        do {
            _ = try store.addPage(d, image: img, quad: nil, auto: true)
        } catch {
            threw += 1
        }
        let added: Bool = d.pages.map { $0.id } != ids || d.modified != when
        check(threw == 1 && !added && srcFiles(d) == 2, "thêm trang mà không ghi được tài liệu: báo lỗi, không để lại trang / ảnh thừa")
        do {
            try store.replaceSource(d, pageId: ids[0], image: img, quad: nil, auto: true)
        } catch {
            threw += 1
        }
        let kept: Bool = d.pages[0].src == src && FileManager.default.fileExists(atPath: store.url(d, src).path)
        check(threw == 2 && kept && srcFiles(d) == 2, "chụp lại mà không ghi được tài liệu: trang cũ còn nguyên ảnh gốc")
        do {
            try store.removePages(d, ids)
        } catch {
            threw += 1
        }
        let all: Bool = d.pages.map { $0.id } == ids
        check(threw == 3 && all && srcFiles(d) == 2, "xoá trang mà không ghi được tài liệu: giữ lại trang và ảnh gốc")
        let saved = nav.saveDoc(d)
        check(!saved && lastToast.hasPrefix("Không lưu được thay đổi"), "không lưu được tài liệu: báo cho người dùng (\(lastToast))")
        unblock(d)
        let back = store.load(d.id)?.pages.count ?? -1
        try? store.removePage(d, pageId: ids[0])
        let left = store.load(d.id)?.pages.count ?? -1
        check(back == 2 && left == 1 && srcFiles(d) == 1, "ghi lại được: xoá trang xoá cả ảnh gốc (\(back) -> \(left) trang)")

        // hết dung lượng: nói rõ phải làm gì, kể cả khi lỗi gốc nằm sâu trong chuỗi nguyên nhân
        let posix = NSError(domain: NSPOSIXErrorDomain, code: Int(ENOSPC))
        let deep = NSError(domain: NSCocoaErrorDomain, code: NSFileWriteUnknownError, userInfo: [NSUnderlyingErrorKey: posix])
        let other = NSError(domain: NSCocoaErrorDomain, code: NSFileReadNoSuchFileError)
        check(Problem.text(deep) == Problem.full && !Problem.noSpace(other), "nhận ra lỗi hết dung lượng trong chuỗi nguyên nhân")
        var f = ImageLoader.Failures()
        f.add(nil)
        let plain = f.text
        f.add(deep)
        check(plain == "1 ảnh không đọc được" && f.text == "2 ảnh không nhập được: " + Problem.full, "nhập ảnh lỗi: báo đúng số ảnh và lý do (\(f.text))")
    }

    private func runStoreCleanupChecks() {
        let store = DocStore.shared, fm = FileManager.default
        guard let img = SelfTest.testImage("doc_5_blue") else {
            check(false, "đọc ảnh thử doc_5_blue")
            return
        }
        let d = store.create(draft: false)
        defer { store.delete(d) }
        guard let p = try? store.addPage(d, image: img, quad: nil, auto: true) else {
            check(false, "không tạo được tài liệu thử")
            return
        }
        var sign = Mark(t: Mark.sign)
        sign.f = "sg_used.png"
        sign.h = 0.3
        d.pages[0].marks = [sign]
        store.save(d)
        let old = Date().addingTimeInterval(-2 * 24 * 3600)
        for n in ["sg_used.png", "sg_old.png", "sg_new.png", "zz_src.jpg", "w_old.jpg", "o_old.jpg", "ghi_chu.txt"] {
            let u = store.url(d, n)
            try? Data("x".utf8).write(to: u)
            if n != "sg_new.png" { try? fm.setAttributes([.modificationDate: old], ofItemAtPath: u.path) }
        }
        try? fm.setAttributes([.modificationDate: old], ofItemAtPath: store.url(d, p.src).path)
        store.gc(d)
        let left = Set((try? fm.contentsOfDirectory(atPath: store.dir(d).path)) ?? [])
        let want: Set<String> = ["doc.json", p.src, "sg_used.png", "sg_new.png", "ghi_chu.txt"]
        check(left == want, "dọn ảnh mồ côi cũ, giữ ảnh gốc / chữ ký đang dùng và file vừa ghi (còn \(left.sorted().joined(separator: ", ")))")

        let again = store.load(d.id).map { store.shared($0) }
        check(again === d, "mọi màn hình dùng chung một đối tượng cho mỗi tài liệu")

        let bad = store.url(d, "hong.jpg")
        try? Data("không phải ảnh".utf8).write(to: bad)
        let before = docDirCount()
        var msg = ""
        do {
            _ = try Collage.make(files: [store.url(d, p.src), bad], title: "Ghép", layout: 0)
        } catch {
            msg = Problem.text(error)
        }
        check(msg.contains("trang 2") && docDirCount() == before, "cắt dán có trang hỏng: báo đúng trang, không tạo tài liệu thiếu trang (\(msg))")
    }

    // MARK: chạm

    private static func blank(_ w: CGFloat, _ h: CGFloat) -> UIImage {
        let fmt = UIGraphicsImageRendererFormat()
        fmt.scale = 1
        fmt.opaque = true
        return UIGraphicsImageRenderer(size: CGSize(width: w, height: h), format: fmt).image { c in
            UIColor.white.setFill()
            c.fill(CGRect(x: 0, y: 0, width: w, height: h))
        }
    }

    private func screen(_ v: PageCanvasView, _ x: CGFloat, _ y: CGFloat) -> CGPoint {
        return v.toScreen(CGPoint(x: x * v.imageW, y: y * v.imageH))
    }

    private func runTouchChecks() {
        let page = SelfTest.blank(600, 800)
        checkEraseTouch(page)
        checkMarkTouch(page)
        checkSignTouch()
        checkCropTouch(page)
    }

    private func checkEraseTouch(_ page: UIImage) {
        let v = EraseCanvas(frame: CGRect(x: 0, y: 0, width: 324, height: 424))
        v.setImage(page, rotation: 0)
        v.tool = Retouch.rect
        var ops = [EraseOp]()
        v.onOp = { ops.append($0) }
        let f = FakeTouch()
        f.at = screen(v, 0.2, 0.2)
        v.touchesBegan([f], with: nil)
        f.at = screen(v, 0.4, 0.4)
        v.touchesMoved([f], with: nil)
        f.at = screen(v, 0.8, 0.7)
        v.touchesEnded([f], with: nil)
        let q = ops.first?.p ?? []
        let reach: Bool = q.count == 8 && abs(q[4] - 0.8) < 0.01 && abs(q[5] - 0.7) < 0.01
        check(ops.count == 1 && reach, "Xóa thông minh: hình chữ nhật tới đúng chỗ nhấc tay (\(q))")
        // kéo nhanh tới mức không có lần di chuyển nào giữa chạm và nhấc
        f.at = screen(v, 0.1, 0.1)
        v.touchesBegan([f], with: nil)
        f.at = screen(v, 0.5, 0.3)
        v.touchesEnded([f], with: nil)
        check(ops.count == 2, "Xóa thông minh: kéo thật nhanh vẫn ra hình chữ nhật (\(ops.count) thao tác)")
    }

    private func checkMarkTouch(_ page: UIImage) {
        let v = MarkCanvas(frame: CGRect(x: 0, y: 0, width: 324, height: 424))
        v.renderer = MarkRenderer(dir: FileManager.default.temporaryDirectory)
        v.setImage(page, rotation: 0)
        var m = Mark(t: Mark.text)
        m.s = "Thử kéo"
        m.h = 0.08
        v.marks = [m]
        var before = 0, after = 0
        var undo = [Mark]()
        v.onBeforeChange = { [weak v] in
            before += 1
            undo = v?.marks ?? []
        }
        v.onChanged = { after += 1 }
        let f = FakeTouch(), g = FakeTouch()
        f.at = screen(v, 0.5, 0.5)
        v.touchesBegan([f], with: nil)
        f.at = screen(v, 0.6, 0.55)
        v.touchesMoved([f], with: nil)
        f.at = screen(v, 0.75, 0.7)
        v.touchesEnded([f], with: nil)
        let x = v.marks[0].x, y = v.marks[0].y
        let reach: Bool = abs(x - 0.75) < 0.01 && abs(y - 0.7) < 0.01
        check(reach, "Đánh dấu: mục đang kéo tới đúng chỗ nhấc tay (\(x), \(y))")
        check(before == 1 && after == 1 && undo == [m], "Đánh dấu: một lần kéo là một bước hoàn tác, trả về đúng chỗ cũ")
        // đang kéo thì đặt thêm ngón thứ hai để phóng to: mục trở về chỗ cũ, không thêm bước hoàn tác
        f.at = screen(v, 0.75, 0.7)
        v.touchesBegan([f], with: nil)
        f.at = screen(v, 0.4, 0.4)
        v.touchesMoved([f], with: nil)
        g.at = screen(v, 0.9, 0.9)
        v.touchesBegan([g], with: nil)
        v.touchesEnded([f, g], with: nil)
        let back: Bool = v.marks[0].x == x && v.marks[0].y == y
        check(back && before == 1 && after == 1, "Đánh dấu: đặt ngón thứ hai giữa lúc kéo thì mục về chỗ cũ, không thêm bước hoàn tác")
    }

    /// Cỡ ảnh chữ ký xuất ra, theo điểm (ảnh PNG xuất ở 3x).
    private func signSize(_ v: SignPadView) -> CGSize {
        guard let d = v.exportPNG(), let i = UIImage(data: d) else { return .zero }
        return CGSize(width: i.size.width * i.scale / 3, height: i.size.height * i.scale / 3)
    }

    private func checkSignTouch() {
        let v = SignPadView(frame: CGRect(x: 0, y: 0, width: 320, height: 230))
        let pen = FakeTouch(), palm = FakeTouch()
        // lòng bàn tay tì xuống trước rồi mới ký
        palm.at = CGPoint(x: 300, y: 215)
        v.touchesBegan([palm], with: nil)
        pen.at = CGPoint(x: 40, y: 60)
        v.touchesBegan([pen], with: nil)
        pen.at = CGPoint(x: 120, y: 110)
        palm.at = CGPoint(x: 301, y: 215)
        v.touchesMoved([pen, palm], with: nil)
        pen.at = CGPoint(x: 180, y: 60)
        v.touchesEnded([pen], with: nil)
        v.touchesEnded([palm], with: nil)
        let a = signSize(v)
        check(a.width > 120 && a.width < 180 && a.height < 90, "khung ký: tì lòng bàn tay trước khi ký vẫn ký được, không lẫn vết tì (\(Int(a.width))x\(Int(a.height)))")
        v.clear()
        // lòng bàn tay chạm vào giữa lúc ký
        pen.at = CGPoint(x: 40, y: 60)
        v.touchesBegan([pen], with: nil)
        pen.at = CGPoint(x: 90, y: 110)
        v.touchesMoved([pen], with: nil)
        palm.at = CGPoint(x: 300, y: 215)
        v.touchesBegan([palm], with: nil)
        palm.at = CGPoint(x: 280, y: 200)
        v.touchesMoved([palm], with: nil)
        pen.at = CGPoint(x: 140, y: 60)
        v.touchesEnded([pen], with: nil)
        v.touchesEnded([palm], with: nil)
        let b = signSize(v)
        check(b.width > 80 && b.width < 140 && b.height < 90, "khung ký: lòng bàn tay chạm vào giữa lúc ký không vẽ vào chữ ký (\(Int(b.width))x\(Int(b.height)))")
        v.clear()
        pen.at = CGPoint(x: 40, y: 60)
        v.touchesBegan([pen], with: nil)
        pen.at = CGPoint(x: 120, y: 110)
        v.touchesMoved([pen], with: nil)
        pen.at = CGPoint(x: 310, y: 220)
        v.touchesCancelled([pen], with: nil)
        let c = signSize(v)
        check(c.width > 60 && c.width < 130, "khung ký: thao tác bị hệ thống huỷ thì không nối nét tới điểm huỷ (\(Int(c.width))x\(Int(c.height)))")
    }

    private func checkCropTouch(_ page: UIImage) {
        let v = CropOverlayView(frame: CGRect(x: 0, y: 0, width: 360, height: 480))
        v.setImage(page, fullSize: CGSize(width: 600, height: 800))
        v.layoutIfNeeded()
        v.setQuad([CGPoint(x: 150, y: 150), CGPoint(x: 450, y: 150), CGPoint(x: 450, y: 650), CGPoint(x: 150, y: 650)], animated: false)
        var edits = 0
        v.onChange = { byUser in if byUser { edits += 1 } }
        let f = FakeTouch()
        let p = v.testHandle(0)
        f.at = p
        v.touchesBegan([f], with: nil)
        v.touchesEnded([f], with: nil)
        check(edits == 0, "màn hình cắt: chạm vào góc rồi nhấc, không kéo thì không tính là đã đổi vùng cắt")
        v.touchesBegan([f], with: nil)
        f.at = CGPoint(x: p.x + 8, y: p.y + 8)
        v.touchesMoved([f], with: nil)
        f.at = CGPoint(x: p.x + 50, y: p.y + 60)
        v.touchesEnded([f], with: nil)
        let q = v.testHandle(0)
        let reach: Bool = abs(q.x - p.x - 50) < 1 && abs(q.y - p.y - 60) < 1
        check(edits > 0 && reach, "màn hình cắt: góc tới đúng chỗ nhấc tay")
        f.at = q
        v.touchesBegan([f], with: nil)
        f.at = CGPoint(x: q.x + 10, y: q.y + 10)
        v.touchesMoved([f], with: nil)
        f.at = CGPoint(x: q.x + 120, y: q.y + 150)
        v.touchesCancelled([f], with: nil)
        let r = v.testHandle(0)
        check(abs(r.x - q.x - 10) < 1 && abs(r.y - q.y - 10) < 1, "màn hình cắt: kéo bị hệ thống huỷ thì góc ở chỗ kéo tới gần nhất")
    }

    // MARK: ứng dụng xuống nền

    private func runForegroundChecks() {
        let fg = Foreground.shared
        let n = Counter()
        let done = DispatchSemaphore(value: 0)
        fg.set(background: true)
        DispatchQueue.global(qos: .userInitiated).async {
            _ = try? fg.run(redo: true) { n.a += 1 }
            done.signal()
        }
        let early = done.wait(timeout: .now() + 0.8) == .success
        let ran = n.a
        fg.set(background: false)
        let late = done.wait(timeout: .now() + 3) == .success
        check(!early && ran == 0 && late && n.a == 1, "ở nền: việc cần GPU đợi tới khi quay lại ứng dụng")
        let m = Counter()
        DispatchQueue.global(qos: .userInitiated).async {
            func leave() {
                fg.set(background: true)
                fg.set(background: false)
            }
            _ = try? fg.run(redo: true) {
                m.a += 1
                if m.a == 1 { leave() }
            }
            _ = try? fg.run(redo: false) {
                m.b += 1
                if m.b == 1 { leave() }
            }
            _ = try? fg.run(redo: false) {
                m.c += 1
                if m.c == 1 {
                    leave()
                    throw ImageOps.OpError(message: "GPU bị từ chối")
                }
            }
            done.signal()
        }
        let ok = done.wait(timeout: .now() + 5) == .success
        check(ok && m.a == 2 && m.b == 1 && m.c == 2, "rời ứng dụng giữa chừng: làm lại việc hỏng, không làm lại việc đã xong (\(m.a), \(m.b), \(m.c))")
        // người dùng bấm Huỷ trong lúc ứng dụng còn ở nền: không đợi mãi
        fg.set(background: true)
        DispatchQueue.global(qos: .userInitiated).async {
            _ = try? fg.run(redo: true, stop: { true }) { n.b += 1 }
            done.signal()
        }
        let stopped = done.wait(timeout: .now() + 3) == .success
        fg.set(background: false)
        check(stopped, "huỷ trong lúc ứng dụng ở nền: dừng ngay")
    }

    // MARK: màn hình cắt

    /// Kéo góc trong lúc máy còn đang tìm mép: tìm xong không được giật khung khỏi tay người dùng.
    private func addCropRaceSteps() {
        addRun("kéo góc khi đang tìm mép") {
            guard let img = SelfTest.testImage("doc_5_blue") else {
                self.check(false, "đọc ảnh thử doc_5_blue")
                return
            }
            let c = CropViewController(image: img, quad: nil, auto: true, mode: .edit)
            self.nav.present(c, animated: false)
            c.view.layoutIfNeeded()
            let started = c.testDetected
            c.testDragCorner(0, by: CGPoint(x: 260, y: 220))
            c.testEndDrag()
            Keep.crop = c
            Keep.quad = c.testQuad
            self.check(!started && Keep.quad.count == 4, "kéo góc trước khi tìm mép xong")
        }
        addUntil("tìm mép xong (kéo góc)", 20) { Keep.crop?.testDetected == true }
        addWait(0.5)
        addRun("kiểm tra giữ khung của người dùng") {
            let now = Keep.crop?.testQuad ?? []
            self.check(now == Keep.quad && Keep.crop?.testAutoOn == false, "tìm mép xong: giữ khung người dùng vừa kéo")
            Keep.crop?.testToggleAuto()
            let auto = Keep.crop?.testAutoOn == true
            self.check(auto, "bấm Tự động cắt: dùng ngay khung vừa tìm được")
            Keep.crop?.dismiss(animated: false)
            Keep.crop = nil
        }
        addWait(0.6)
    }

    // MARK: qua các màn hình thật

    private func outReadable(_ d: Doc?) -> Bool {
        guard let d = d, let o = d.pages.first?.out else { return false }
        return ImageOps.loadCG(DocStore.shared.url(d, o)) != nil
    }

    private func breakOut(_ d: Doc?) {
        guard let d = d, let o = d.pages.first?.out else {
            check(false, "trang thử chưa có ảnh kết quả")
            return
        }
        try? Data("hỏng".utf8).write(to: DocStore.shared.url(d, o))
    }

    /// Bấm nút đồng ý của hộp thoại xác nhận đang hiện.
    private func acceptConfirm() {
        guard let a = topMost() as? UIAlertController else {
            check(false, "không có hộp thoại xác nhận")
            return
        }
        a.dismiss(animated: false) { lastConfirm?() }
    }

    private func checkAskedBeforeDiscard(_ name: String) {
        let a = topMost() as? UIAlertController
        let names = a?.actions.compactMap { $0.title } ?? []
        check(a?.title == "Bỏ các thay đổi?" && names == ["Ở lại", "Bỏ thay đổi"], "\(name): ✕ khi đã sửa thì hỏi trước (\(names))")
        a?.dismiss(animated: false)
    }

    private func addScreenSteps() {
        // --- xuống nền ngay khi vừa bấm Xong ở màn hình cắt: trang đợi, quay lại thì dựng xong, ảnh không hỏng ---
        addRun("nhập 1 ảnh (xuống nền)") {
            if let img = SelfTest.testImage("doc_4_beige") { self.home?.importImages([img]) } else { self.check(false, "đọc ảnh thử doc_4_beige") }
        }
        addUntil("màn hình cắt (xuống nền)", 20) { self.crop != nil }
        addUntil("tìm mép xong (xuống nền)", 20) { self.crop?.testDetected == true }
        addWait(0.6)
        addRun("xuống nền rồi dựng trang") {
            Foreground.shared.set(background: true)
            self.crop?.doneTapped()
        }
        addUntil("trình chỉnh sửa (xuống nền)", 20) { self.editor != nil }
        addWait(2.0)
        addRun("quay lại ứng dụng") {
            let n = self.editor?.pending ?? 0
            self.check(n > 0, "ở nền: trang chờ, không ghi ảnh hỏng (\(n) trang chờ)")
            Foreground.shared.set(background: false)
        }
        addUntil("dựng xong trang (xuống nền)", 40) { self.editorIdle() && self.editor?.current?.out != nil }
        addRun("kiểm tra ảnh sau khi quay lại") {
            Keep.doc = self.editor?.doc
            self.check(self.outReadable(Keep.doc), "quay lại ứng dụng: trang dựng xong, ảnh kết quả đọc được")
        }
        addDiscardSteps()
        // --- bấm ✓ mà không lưu được: ở lại màn hình chỉnh sửa ---
        addRun("✓ khi không ghi được tài liệu") {
            guard let ed = self.editor else {
                self.check(false, "không có trình chỉnh sửa")
                return
            }
            self.block(ed.doc)
            ed.finishEditing(done: true)
        }
        addWait(1.5)
        addSnap("62_save_failed")
        addRun("kiểm tra ở lại trình chỉnh sửa") {
            self.check(self.editor != nil && lastToast.hasPrefix("Không lưu được thay đổi"), "bấm ✓ không lưu được: ở lại và báo (\(lastToast))")
            if let d = Keep.doc {
                self.check(d.draft, "chưa lưu được thì tài liệu vẫn là bản nháp")
                self.unblock(d)
            }
            self.editor?.finishEditing(done: true)
        }
        addUntil("tài liệu (sau khi lưu được)", 40) { self.docVC != nil && self.docVC?.rendering == false }
        addWait(0.6)
        addCorruptSteps()
        addSavePhotoSteps()
        addRun("dọn tài liệu thử") {
            self.nav.popToRootViewController(animated: false)
            if let d = Keep.doc { DocStore.shared.delete(d) }
            Keep.doc = nil
            self.home?.reload()
        }
        addWait(0.8)
    }

    /// ✕ ở Xóa thông minh / Đánh dấu: chưa sửa gì thì ra ngay; đã sửa thì hỏi, "Ở lại" giữ nguyên, "Bỏ thay đổi" không lưu gì.
    private func addDiscardSteps() {
        addRun("mở Xóa thông minh (✕)") { self.editor?.openErase() }
        addUntil("Xóa thông minh sẵn sàng (✕)", 30) { self.eraser?.testReady == true }
        addWait(0.6)
        addRun("✕ khi chưa xoá gì") { self.eraser?.cancelTapped() }
        addUntil("Xóa thông minh: ra ngay", 10) { self.editor != nil }
        addWait(0.6)
        addRun("mở lại Xóa thông minh (✕)") { self.editor?.openErase() }
        addUntil("Xóa thông minh sẵn sàng lại (✕)", 30) { self.eraser?.testReady == true }
        addWait(0.6)
        addRun("xoá một vùng rồi ✕") {
            self.eraser?.testSelect(Retouch.rect)
            self.eraser?.testStroke([CGPoint(x: 0.2, y: 0.2), CGPoint(x: 0.5, y: 0.4)])
            self.eraser?.cancelTapped()
        }
        addWait(1.0)
        addSnap("60_erase_confirm")
        addRun("Xóa thông minh: ở lại") { self.checkAskedBeforeDiscard("Xóa thông minh") }
        addUntil("Xóa thông minh xử lý xong (✕)", 30) { self.eraser?.testReady == true }
        addRun("Xóa thông minh: ✕ lần nữa") {
            self.check(self.eraser?.ops.count == 1, "Xóa thông minh: Ở lại thì thao tác còn nguyên")
            self.eraser?.cancelTapped()
        }
        addWait(1.0)
        addRun("Xóa thông minh: bỏ thay đổi") { self.acceptConfirm() }
        addUntil("Xóa thông minh: về trình chỉnh sửa", 10) { self.editor != nil }
        addWait(0.6)
        addRun("kiểm tra không lưu thao tác xoá") {
            self.check((self.editor?.current?.erase ?? []).isEmpty, "Xóa thông minh: bỏ thay đổi thì trang không đổi")
            self.editor?.openMarkup(MarkupViewController.brush)
        }
        addUntil("Đánh dấu sẵn sàng (✕)", 30) { self.markup?.testReady == true }
        addWait(0.6)
        addRun("vẽ một nét rồi ✕") {
            self.markup?.testStroke([CGPoint(x: 0.2, y: 0.3), CGPoint(x: 0.6, y: 0.3)])
            self.markup?.cancelTapped()
        }
        addWait(1.0)
        addSnap("61_markup_confirm")
        addRun("Đánh dấu: ở lại") { self.checkAskedBeforeDiscard("Đánh dấu") }
        addWait(0.6)
        addRun("Đánh dấu: ✕ lần nữa") {
            self.check(self.markup?.marks.count == 1, "Đánh dấu: Ở lại thì nét vẽ còn nguyên")
            self.markup?.cancelTapped()
        }
        addWait(1.0)
        addRun("Đánh dấu: bỏ thay đổi") { self.acceptConfirm() }
        addUntil("Đánh dấu: về trình chỉnh sửa", 10) { self.editor != nil }
        addWait(0.6)
        addRun("kiểm tra không lưu đánh dấu") {
            self.check((self.editor?.current?.marks ?? []).isEmpty, "Đánh dấu: bỏ thay đổi thì trang không đổi")
        }
    }

    /// Ảnh kết quả trên đĩa bị hỏng: màn hình tài liệu và màn hình chỉnh sửa tự dựng lại, không để ô trang trắng mãi.
    private func addCorruptSteps() {
        addRun("về màn hình chính (ảnh hỏng)") { self.nav.popToRootViewController(animated: false) }
        addWait(0.8)
        addRun("làm hỏng ảnh kết quả rồi mở tài liệu") {
            self.breakOut(Keep.doc)
            if let d = Keep.doc { self.home?.openDocument(d) }
        }
        addUntil("tài liệu dựng lại ảnh hỏng", 40) { self.docVC != nil && self.docVC?.rendering == false && self.outReadable(Keep.doc) }
        addWait(0.6)
        addRun("kiểm tra + làm hỏng lần nữa rồi mở trình chỉnh sửa") {
            self.check(self.docVC?.testFailedPages == 0 && self.docVC?.testReady == true, "màn hình tài liệu: ảnh kết quả hỏng được dựng lại")
            self.breakOut(Keep.doc)
            self.docVC?.openEditor(at: 0)
        }
        addUntil("trình chỉnh sửa dựng lại ảnh hỏng", 40) { self.editor != nil && self.editorIdle() && self.outReadable(Keep.doc) }
        addWait(0.6)
        addRun("kiểm tra (trình chỉnh sửa)") {
            self.check(self.outReadable(Keep.doc), "màn hình chỉnh sửa: ảnh kết quả hỏng được dựng lại")
            self.editor?.finishEditing(done: true)
        }
        addUntil("về tài liệu (ảnh hỏng)", 40) { self.docVC != nil && self.docVC?.rendering == false }
        addWait(0.8)
    }

    private var canCountPhotos: Bool { PHPhotoLibrary.authorizationStatus(for: .readWrite) == .authorized }

    private func photoCount() -> Int { return PHAsset.fetchAssets(with: .image, options: nil).count }

    /// Chạm đúp "Lưu ảnh": lần chạm thứ hai tới khi việc lưu (rất ngắn) vừa xong, không được lưu thêm một ảnh nữa.
    private func addSavePhotoSteps() {
        addRun("Lưu ảnh (chạm đúp)") {
            guard self.canCountPhotos else {
                self.log("   bỏ qua bước Lưu ảnh: máy ảo chưa cấp quyền Ảnh")
                return
            }
            Keep.photos = self.photoCount()
            self.docVC?.testSaveImages()
            self.docVC?.testSaveImages()
        }
        addUntil("lưu ảnh xong", 30) { !self.canCountPhotos || lastToast.hasSuffix("ảnh vào Thư viện") }
        addRun("chạm lần nữa ngay khi vừa lưu xong") { if self.canCountPhotos { self.docVC?.testSaveImages() } }
        addWait(2.5)
        addRun("kiểm tra số ảnh đã lưu") {
            guard self.canCountPhotos else { return }
            let n = self.photoCount() - Keep.photos
            self.check(n == 1, "chạm đúp Lưu ảnh: lưu đúng 1 ảnh (\(n))")
        }
    }
}
