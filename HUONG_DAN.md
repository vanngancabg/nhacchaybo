# 🎧 Nhạc Của Chúng Mình (GitHub Pages + Cloudflare R2)

Trang web nghe nhạc cá nhân **không quảng cáo**, tối ưu cho điện thoại khi chạy bộ:
- **Kho nhạc trên Cloudflare R2** (`nhac-chay-bo` — miễn phí 10 GB/tháng, miễn phí 100% băng thông).
- **API cầu nối đã triển khai sẵn:** `https://api-nhac.vanngancabg.workers.dev`
- **Giao diện web chạy trên GitHub Pages** (đẩy lên **1 lần duy nhất**, không cần đụng lại GitHub khi thêm/bớt nhạc).

---

## Phần 1: Đưa giao diện web lên GitHub Pages (chỉ làm 1 lần)

1. Tạo một repository mới trên GitHub (chế độ **Public**, ví dụ `nhac-chay-bo`), hoặc xóa sạch repo cũ làm lại từ đầu.
2. Tải các file giao diện của dự án lên thư mục gốc của repo gồm:
   - `index.html`, `manifest.json`, `sw.js`, `README.md`, `HUONG_DAN.md`
   - Thư mục `css/`, `js/`, `icons/`
   *(Không cần đưa thư mục `music/` hay `cloudflare/` lên GitHub vì nhạc lưu bên Cloudflare R2).*
3. Vào **Settings → Pages** trên GitHub:
   - Ở mục **Source**, chọn **`Deploy from a branch`**.
   - Chọn nhánh **`main`** và thư mục **`/ (root)`** → bấm **Save**.
4. Chờ khoảng 30 giây là web hoạt động tại `https://<ten-tai-khoan>.github.io/<ten-repo>/`.

---

## Phần 2: Thêm / Bớt nhạc trên Cloudflare R2 (cực nhàn)

1. Mở trang **Cloudflare Dashboard → R2 Object Storage → `nhac-chay-bo`**.
2. Mở một thư mục playlist bất kỳ (`01 - Chạy bộ/`, `02 - Nhạc của Vợ/`, `03 - Nhạc của Chồng/`, `04 - Thư giãn/`, hoặc bấm **Create directory** tạo thêm thư mục mới).
3. Bấm **Upload** → kéo thả các file `.mp3` hoặc `.m4a` vào.
   - *Mẹo đặt tên đẹp:* Đặt tên file theo dạng `Tên Ca Sĩ - Tên Bài Hát.mp3` (ví dụ: `Dangrangto, Donal - Để Dành Cho Em.mp3`) để app hiển thị rõ tên bài và ca sĩ.
4. Mở app trên điện thoại và bấm nút **Làm mới (`↻`)** góc trên phải — bài hát mới sẽ xuất hiện **ngay lập tức**!

---

## Phần 3: Cài thành App & nghe Offline khi chạy bộ

* **iPhone (Safari):** Mở link web → bấm nút **Chia sẻ** → **Thêm vào MH chính**.
* **Android (Chrome):** Mở link web → menu **⋮** → **Cài đặt ứng dụng**. *(Mẹo: Vào Cài đặt máy → Ứng dụng → Chrome → Pin → chọn Không hạn chế để không bị tắt nhạc khi khóa màn hình).*
* **Nghe Offline 100%:** Trước khi chạy bộ, bấm **⬇ Tải Offline** trong từng playlist (hoặc tab **Offline → Tải tất cả về máy**) để chạy ngoài đường không sợ yếu sóng 4G.
