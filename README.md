# Gemini Projects (Chrome Extension)

**Gemini Projects** là Chrome Extension (Manifest V3 + Side Panel API) chạy **100% cục bộ (local)**, mang trải nghiệm **Projects** thiết kế đồng điệu theo ngôn ngữ của **Google Gemini** (`#131314` / `#1e1f20` Dark và `#ffffff` / `#f0f4f9` Light) trực tiếp vào `https://gemini.google.com` — giữ nguyên gói cước web và bộ chọn model gốc của Gemini.

- **Không cần API key, không cần backend / cloud server**
- **Dữ liệu lưu hoàn toàn trên máy bằng `IndexedDB` (`Dexie.js`)**
- **Không gây lag gõ phím** (observer giới hạn đúng vùng lịch sử chat, có typing guard 800ms, debounce 450ms, `requestIdleCallback`, không `setInterval`)
- **Sao lưu / Khôi phục JSON đầy đủ (kèm file nhị phân Base64)**

---

## 1. Cài đặt & Build

### Yêu cầu
- Node.js & `npm`
- Google Chrome (hoặc trình duyệt Chromium hỗ trợ Side Panel API)

```powershell
cd D:\AI-Workspace\Gemini-Project
npm install
npm run build
```

### Nạp Extension vào Chrome (`Load unpacked`)
1. Mở `chrome://extensions`.
2. Bật **Chế độ dành cho nhà phát triển (Developer mode)**.
3. Bấm **Tải tiện ích đã giải nén (Load unpacked)** và chọn **`D:\AI-Workspace\Gemini-Project\dist`**.
4. Ghim biểu tượng **Gemini Projects** lên thanh công cụ Chrome và mở `https://gemini.google.com`.

*(Sau mỗi lần `npm run build`, bấm nút **Reload (↻)** trên `chrome://extensions` và tải lại tab Gemini.)*

---

## 2. Giao diện & Quy trình sử dụng

- **Thanh đầu trang (48px):**
  - Bên trái: **Project Switcher** (mở popover danh sách tất cả Project, tự có ô tìm kiếm khi >5 project và nút `+ Tạo project mới` ghim cuối).
  - Bên phải: 2 nút icon tối giản — **Cài đặt project** (đổi tên, `Instructions`, xóa project) và **Cài đặt ứng dụng**.
- **Tab `Chats`:**
  - Nút **`+ Cuộc trò chuyện mới`**: đóng gói `Instructions` + checkpoint hiện tại + tài liệu nền đang bật thành `PROJECT_CONTEXT_BUNDLE.md` (tự động chia thành `PROJECT_CONTEXT_01.md`, `PROJECT_CONTEXT_02.md`, ... khi vượt ngưỡng `250 KB` UTF-8; tách riêng ảnh/PDF), đính kèm vào Gemini mà **không bao giờ tự gửi**.
  - Thanh trạng thái gọn bên dưới: `N nguồn · 1 bundle` (bấm để sang `Sources`) và `Instructions` (chấm xanh khi đã cấu hình).
  - Danh sách cuộc trò chuyện phẳng giống sidebar Gemini (làm nổi bật chat đang mở, menu `⋯` khi hover để `Đổi tên` hoặc `Gỡ khỏi project`, nút `+ Gắn chat này` hiện gọn khi tab hiện tại chưa gắn).
  - Thanh **Checkpoint** ghim đáy (`48px`): **`Chèn lệnh`**, **`Lưu mới nhất`** và menu `⋯` (`Dán nội dung thủ công`, `Chỉnh mẫu lệnh`).
- **Tab `Sources`:**
  - Thanh thống kê gọn (`bật · token · tệp`) + `Xem bundle` + `+ Thêm tệp`. Hỗ trợ kéo thả tệp trực tiếp lên toàn bộ tab (overlay chỉ hiện khi đang kéo tệp).
  - 2 nhóm phẳng: **`Tài liệu nền`** và **`Checkpoints`** (gắn nhãn `Hiện tại` cho bản đang bật mới nhất; tự gom gọn **`Đã lưu trữ (n)`** khi có hơn 2 bản cũ).
  - Hover mỗi dòng để xem nhanh (`Eye`) hoặc mở menu `⋯` (`Xem nội dung`, `Chuyển nhóm`, `Xóa`).
- **Nút Checkpoint inline trên Gemini:**
  - Nút icon tròn đơn sắc (`32×32px`) đặt ngay **trong hàng `buttons-container-v2`** dưới phản hồi Gemini (trước nút `⋮`), có tooltip `Lưu làm Checkpoint` và dấu tích xác nhận khi bấm.
- **Cài đặt ứng dụng (`← Quay lại`):**
  - **Giao diện:** `Sáng` | `Tối` | `Hệ thống` (chống nhấp nháy theme trước khi React render qua `theme-init.js`).
  - **Mẫu lệnh Checkpoint** & **Giới hạn tệp đính kèm** (mặc định 10).
  - **Sao lưu & Khôi phục JSON:** `Xuất toàn bộ`, `Xuất project này`, `Nhập bản sao lưu (.json)` (kiểm tra schema chặt chẽ, chế độ **Gộp** hoặc **Ghi đè** có xác nhận rủi ro).
  - **Chẩn đoán kết nối Gemini:** Kiểm tra chỉ đọc sức khỏe selector, `Copy DOM Diagnostic`, và nhật ký hoạt động.

---

## 3. Lệnh phát triển & kiểm thử

```powershell
npm run typecheck   # Kiểm tra TypeScript (tsc --noEmit)
npm test            # Chạy toàn bộ unit tests (Vitest)
npm run build       # Build production sạch ra dist/
```

*(Preview harness phục vụ kiểm tra giao diện ở `src/dev/preview.html` chỉ chạy qua `npx vite` và được tách biệt hoàn toàn, không bao giờ đi vào `dist/`.)*

## Kiến trúc cô lập DOM
Toàn bộ selector, duyệt DOM, bơm file, phát hiện chip, trích xuất phản hồi, đọc font chữ và nút Checkpoint inline của `gemini.google.com` nằm gọn trong `src/adapters/geminiAdapter.ts`.
