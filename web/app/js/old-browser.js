// Trình duyệt không hỗ trợ mô-đun JavaScript (rất cũ): báo cho người dùng thay vì để màn hình chờ mãi.
(function () {
  var t = document.getElementById('boot-text');
  if (t) {
    t.className = 'err';
    t.textContent = 'Trình duyệt này quá cũ để chạy ứng dụng. Hãy cập nhật trình duyệt (Chrome, Edge, Safari hoặc Firefox bản mới) rồi mở lại.';
  }
})();
