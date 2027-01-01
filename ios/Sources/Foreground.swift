import UIKit

/// Ứng dụng đang ở phía trước hay đã chuyển xuống nền. Ở nền, iOS từ chối mọi lệnh GPU: Vision báo lỗi (trang vào Word thành ảnh,
/// không có chữ), CoreImage trả về ảnh rỗng (ảnh nắn phẳng hỏng được ghi ra đĩa rồi dùng lại mãi). Các bước đó chạy ở luồng
/// nền nên phải đợi người dùng quay lại; rời ứng dụng giữa chừng thì làm lại.
final class Foreground {
    static let shared = Foreground()
    private let cond = NSCondition()
    private var background = false
    /// Số lần ứng dụng đã chuyển xuống nền (việc nào chạy vắt qua một lần như vậy thì kết quả không đáng tin).
    private var drops = 0

    private init() {
        let nc = NotificationCenter.default
        nc.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: nil) { [weak self] _ in
            self?.set(background: true)
        }
        nc.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: nil) { [weak self] _ in
            self?.set(background: false)
        }
    }

    /// Cũng dùng cho tự kiểm thử (giả lập người dùng chuyển qua ứng dụng khác).
    func set(background on: Bool) {
        cond.lock()
        if on && !background { drops += 1 }
        background = on
        cond.broadcast()
        cond.unlock()
    }

    /// Chạy `work` lúc ứng dụng ở phía trước (gọi trên luồng nền; trên luồng chính thì chạy ngay — đợi ở đó là treo ứng dụng).
    /// Rời ứng dụng giữa chừng: lỗi thì làm lại; redo = true thì làm lại cả khi có kết quả (CoreImage không báo lỗi).
    /// stop: hỏi lại trong lúc đợi (người dùng bấm Huỷ).
    func run<T>(redo: Bool, stop: () -> Bool = { false }, _ work: () throws -> T) throws -> T {
        if Thread.isMainThread { return try work() }
        while true {
            cond.lock()
            while background && !stop() { _ = cond.wait(until: Date().addingTimeInterval(0.5)) }
            let start = drops
            cond.unlock()
            let r = Result<T, Error> { try work() }
            cond.lock()
            let left = drops != start
            cond.unlock()
            var bad = redo
            if case .failure = r { bad = true }
            if !left || !bad || stop() { return try r.get() }
        }
    }
}

/// Xin thêm thời gian chạy nền (khoảng 30 giây) cho một việc đang dở: ghé qua ứng dụng khác một lát không làm việc đó đứng lại.
final class BackgroundTime {
    private var id = UIBackgroundTaskIdentifier.invalid

    /// Gọi trên luồng chính, `end()` cũng vậy.
    init(_ name: String) {
        id = UIApplication.shared.beginBackgroundTask(withName: name) { [weak self] in self?.end() }
    }

    func end() {
        if id == .invalid { return }
        UIApplication.shared.endBackgroundTask(id)
        id = .invalid
    }
}
