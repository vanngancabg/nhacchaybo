# 🎧 Nhạc Của Chúng Mình (3 Tab: Thư viện · Khám phá · Offline & Thêm)

Trang web nghe nhạc PWA cá nhân **0% quảng cáo**, tối ưu cho điện thoại khi chạy bộ:
- **Tab 1 — Thư viện:** Kho nhạc cá nhân lưu trên **Cloudflare R2** (`nhac-chay-bo`), hỗ trợ tìm nhanh, trộn bài, danh sách Yêu thích.
- **Tab 2 — Khám phá:** Tìm nhanh bài hát Remix trên **Zing MP3, NhacCuaTui, YouTube** (mở thẳng trang chính thức) và nghe các kênh **Radio DJ / Remix 24/7** miễn phí, không quảng cáo, tắt màn hình vẫn chạy nền.
- **Tab 3 — Offline & Thêm:** Tải file `.mp3` / `.m4a` từ điện thoại thẳng lên R2 (bảo vệ bằng mã PIN), tải nhạc về bộ nhớ máy nghe Offline và hẹn giờ tắt nhạc.

---

## Thông tin hệ thống đã cấu hình sẵn

- **Worker API:** `https://api-nhac.vanngancabg.workers.dev`
- **R2 Bucket:** `nhac-chay-bo`
- **Mã PIN tải nhạc mặc định:** `686868` *(lưu an toàn dưới dạng Secret trên Cloudflare Worker)*
