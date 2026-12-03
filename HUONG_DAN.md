# 🎧 Nhạc Của Chúng Mình (3 Tab: Thư viện · Nhạc Online · Offline & Thêm)

Trang web nghe nhạc PWA cá nhân **0% quảng cáo**, tối ưu cho điện thoại khi chạy bộ:
- **Tab 1 — Thư viện:** Kho nhạc cá nhân lưu trên **Cloudflare R2** (`nhac-chay-bo`), hỗ trợ tìm nhanh, trộn bài, danh sách Yêu thích.
- **Tab 2 — Nhạc Online:** Tìm và nghe trực tiếp kho nhạc mở **Audius** (Workout, EDM, Remix, Lofi...), không quảng cáo và phát nền được khi tắt màn hình.
- **Tab 3 — Offline & Thêm:** Chọn file `.mp3` / `.m4a` trên điện thoại tải thẳng lên R2 (bảo vệ bằng mã PIN), tải nhạc về bộ nhớ máy nghe Offline và hẹn giờ tắt nhạc.

---

## Thông tin hệ thống đã cấu hình sẵn

- **Worker API:** `https://api-nhac.vanngancabg.workers.dev`
- **R2 Bucket:** `nhac-chay-bo`
- **Mã PIN tải nhạc mặc định:** `686868` *(lưu an toàn dưới dạng Secret trên Cloudflare Worker)*

---

## Cách thêm nhạc ngay từ điện thoại (không cần mở Cloudflare)

1. Mở app → chọn tab **Offline & Thêm** ở góc dưới bên phải.
2. Chọn Playlist có sẵn (hoặc chọn **+ Tạo thư mục Playlist mới...**).
3. Chọn 1 hoặc nhiều file `.mp3` / `.m4a` trong máy.
4. Nhập mã PIN (`686868`, có thể tích **Ghi nhớ mã PIN** cho những lần sau).
5. Bấm **📤 Tải nhạc lên kho ngay** — tải xong bài hát hiện ngay ở tab **Thư viện**!

---

## Đưa giao diện lên GitHub Pages (khi có cập nhật giao diện)

Tải toàn bộ file giao diện (`index.html`, `manifest.json`, `sw.js`, `README.md`, `HUONG_DAN.md`, `css/`, `js/`, `icons/`) lên thư mục gốc repo GitHub (nhánh `main`, bật **Settings → Pages → Deploy from a branch `main` / `(root)`**).
