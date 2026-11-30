# 🎧 Nhạc Của Chúng Mình — Hướng dẫn sử dụng & đưa lên GitHub

Trang web nghe nhạc cá nhân được thiết kế riêng cho **điện thoại và chạy bộ**:
- **Không quảng cáo**, không bị ngắt quãng giữa chừng.
- **Nghe Offline 100%:** Tải trước nhạc về bộ nhớ điện thoại khi ở nhà, ra đường mất 4G vẫn nghe mượt.
- **Tự động cập nhật:** Chỉ cần kéo thả file `.mp3` / `.m4a` vào thư mục `music/` trên GitHub, hệ thống tự đọc tên bài hát, ca sĩ, ảnh bìa và cập nhật lên web.
- **Tối ưu chạy bộ:** Nút bấm to, khóa cảm ứng chống chạm nhầm trong túi quần, điều khiển được từ tai nghe Bluetooth & màn hình khóa.

---

## Phần 1: Đưa trang web lên GitHub (chỉ làm 1 lần đầu)

1. Đăng nhập tài khoản **GitHub** (tại github.com).
2. Bấm nút **New** để tạo một Repository mới:
   - Đặt tên tùy ý, ví dụ: `nhac-cua-chung-minh`.
   - Chọn chế độ **Public** *(Lưu ý: tài khoản GitHub miễn phí chỉ bật được GitHub Pages cho repo Public)*.
   - Bấm **Create repository**.
3. Tải toàn bộ các file/thư mục trong dự án này lên repo vừa tạo:
   - Cách dễ nhất nếu chưa cài Git: dùng **GitHub Desktop** (tải về miễn phí trên Windows), chọn *Add existing repository* / kéo toàn bộ file vào thư mục repo rồi bấm **Commit** → **Push origin**.
   - Hoặc kéo thả trực tiếp trên web GitHub (*Add file → Upload files*), nhớ giữ nguyên các thư mục `css/`, `js/`, `icons/`, `data/`, `music/`, `scripts/`, `.github/`.
4. Bật **GitHub Pages** để lấy link mở trên điện thoại:
   - Vào **Settings** của repo → mục **Pages** (thanh bên trái).
   - Ở phần **Build and deployment → Source**, chọn **GitHub Actions**.
   - Chờ khoảng 30 giây, vào tab **Actions** thấy dấu tick xanh ✅ là xong. Link web của bạn sẽ có dạng:
     `https://<ten-tai-khoan>.github.io/<ten-repo>/`

---

## Phần 2: Cách thêm hoặc bớt nhạc cực nhàn

### Cách đặt tên thư mục Playlist
Bên trong thư mục `music/`, mỗi thư mục con sẽ tự động thành **1 Playlist**:
- `music/01 - Chạy bộ/` → Hiện tên **Chạy bộ**
- `music/02 - Nhạc của Vợ/` → Hiện tên **Nhạc của Vợ**
- `music/03 - Nhạc của Chồng/` → Hiện tên **Nhạc của Chồng**
- `music/04 - Thư giãn/` → Hiện tên **Thư giãn**

Bạn có thể tạo thêm thư mục mới thoải mái (ví dụ `05 - Nhạc 8x 9x/`). Số `01 -`, `02 -` ở đầu chỉ dùng để sắp xếp thứ tự, khi lên web sẽ tự động ẩn số cho đẹp.

### Cách đặt tên bài hát
- Hệ thống tự đọc thông tin tên bài, ca sĩ và ảnh bìa có sẵn bên trong file `.mp3`.
- Nếu file nhạc chưa có thông tin bên trong, chỉ cần đặt tên file theo dạng:
  `Tên Ca Sĩ - Tên Bài Hát.mp3` (ví dụ: `Mỹ Tâm - Đừng Hỏi Em.mp3`), web sẽ tự tách đẹp.

### Thêm / Xóa bài trực tiếp trên trình duyệt (không cần mở máy tính code)
1. Mở repo trên github.com → vào thư mục `music/01 - Chạy bộ/`.
2. Bấm **Add file → Upload files** → kéo thả các bài hát mới vào → bấm **Commit changes**.
3. Chờ khoảng **20–30 giây** để GitHub tự chạy công cụ cập nhật danh sách (`Actions`).
4. Trên điện thoại, mở app nhạc và bấm nút **Làm mới (↻)** ở góc trên bên phải là thấy bài mới ngay!

> **Mẹo dự phòng trên Windows:** Nếu bạn thêm nhiều nhạc ở máy tính trước khi đẩy lên GitHub, chỉ cần bấm đúp file **`CapNhatDanhSachNhac.bat`** để cập nhật ngay file `data/catalog.json` tại chỗ. Ngoài ra, nếu bạn bật Pages ở chế độ **GitHub Actions** (`Settings → Pages → Source: GitHub Actions`), mọi thay đổi sẽ tự động cập nhật hoàn toàn.

---

## Phần 3: Cài lên điện thoại để chạy bộ không bị ngắt

### Trên iPhone (dùng Safari)
1. Mở link web bằng trình duyệt **Safari**.
2. Bấm nút **Chia sẻ** (hình ô vuông có mũi tên hướng lên ở thanh dưới).
3. Chọn **Thêm vào MH chính (Add to Home Screen)** → bấm **Thêm**.
4. Từ nay hãy mở bằng biểu tượng **Nhạc Chạy Bộ** trên màn hình chính.

### Trên Android (dùng Chrome)
1. Mở link web bằng **Google Chrome**.
2. Bấm dấu **⋮** góc trên bên phải → chọn **Cài đặt ứng dụng** (hoặc *Thêm vào màn hình chính*).
3. *Mẹo tránh bị tắt nhạc khi khóa màn hình:* Vào **Cài đặt điện thoại → Ứng dụng → Chrome → Pin → chọn Không hạn chế**.

### Tải nhạc Offline trước khi ra đường
- Mở app → chọn Playlist bạn thích → bấm **⬇ Tải Offline** (hoặc vào tab **Offline → Tải tất cả về máy**).
- Sau khi tải xong, bạn có thể tắt 4G/Wi-Fi khi chạy bộ mà nhạc vẫn phát liên tục, chuyển bài tức thì.
