# Gemini Projects

![Chrome Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![React + Vite](https://img.shields.io/badge/React%20%2B%20Vite-Side%20Panel-646CFF?logo=vite&logoColor=white)
![Local-First](https://img.shields.io/badge/Storage-100%25%20Local-34A853)

**Gemini Projects** là Chrome Extension (Manifest V3 + Side Panel API) mang quy trình quản lý **Projects, Sources và Rolling Checkpoints** trực tiếp lên giao diện gốc `https://gemini.google.com` — chạy **100% cục bộ**, không cần API Key, không qua máy chủ trung gian và giữ nguyên bộ chọn model gốc cùng gói đăng ký web của Google Gemini.

---

## Tính năng chính

### 1. Không gian làm việc theo Project (Projects & Sources)
- **Thiết lập một lần, dùng xuyên suốt:** Lưu tên Project, `Instructions` cố định và kho tài liệu `Sources` riêng biệt cho từng dự án.
- **Đa định dạng tài liệu:** Hỗ trợ tải lên hoặc kéo-thả `.md`, `.txt`, `.docx` (tự động trích xuất văn bản tiếng Việt ngay trên trình duyệt), mã nguồn, `.json`, `.csv`, `.pdf` và hình ảnh.
- **Kiểm soát ngữ cảnh chủ động:** Bật/tắt từng tài liệu cho mỗi phiên chat, xem trước nội dung gói ngữ cảnh, theo dõi dung lượng (KB), ước lượng token và giới hạn tệp đính kèm theo thời gian thực.

### 2. Đóng gói & Tự động chia gói thông minh (Smart Auto-Sharding)
- **Ưu tiên ngữ cảnh (Priority-First):** Luôn sắp xếp theo thứ tự `Instructions` → `Checkpoint hiện tại` → `Tài liệu nền`, đảm bảo các quy tắc và trạng thái mới nhất luôn được AI tiếp nhận trước tiên.
- **Tự động chia tệp theo ngưỡng `250 KB` UTF-8:** Tự động gom tài liệu văn bản thành `PROJECT_CONTEXT_BUNDLE.md`, hoặc tách thông minh thành `PROJECT_CONTEXT_01.md`, `PROJECT_CONTEXT_02.md`... khi dung lượng vượt `250 KB` (cắt theo ranh giới tài liệu/heading, không cắt gãy code block) nhằm tránh giới hạn cắt đuôi tệp đơn trên giao diện Gemini Web.
- **Không bao giờ tự động gửi:** Tệp ngữ cảnh (cùng ảnh/PDF đính kèm riêng) được bơm thẳng vào ô soạn thảo để bạn tự do chọn model Gemini gốc và gõ câu lệnh đầu tiên.

### 3. Quản lý hội thoại & Đồng bộ tên tự động
- Tự động nhận diện và liên kết cuộc trò chuyện mới (`/app/<chat_id>`) vào đúng Project.
- **Tự động đồng bộ tiêu đề:** Cập nhật tên đoạn chat theo tiêu đề do Gemini sinh ra, đồng thời tôn trọng tên tùy chỉnh nếu bạn tự đổi tên trong Extension.
- Hỗ trợ gắn thủ công đoạn chat hiện tại vào Project, đánh dấu cuộc trò chuyện đang mở và tự động chuyển đúng Project khi mở lại đoạn chat cũ.

### 4. Vòng lặp Rolling Checkpoint khép kín
- **Chèn lệnh nhanh 1 chạm:** Điền sẵn mẫu prompt tạo Checkpoint cấu trúc Markdown vào ô nhập liệu (có thể tùy chỉnh mẫu trong Cài đặt).
- **Lưu phản hồi thành Markdown sạch:** Tích hợp nút `Lưu làm Checkpoint` đồng bộ ngay trên thanh công cụ phản hồi của Gemini, kèm 2 cơ chế dự phòng trong Side Panel (*Lưu phản hồi mới nhất* và *Dán nội dung thủ công*). Bộ chuyển đổi HTML → Markdown tự động giữ nguyên heading, bảng biểu, code block và lọc bỏ rác UI/chip trích dẫn nguồn.
- **Rolling Auto-Archive:** Khi lưu Checkpoint mới, bản mới tự động trở thành `Hiện tại` (`Current State`) và các Checkpoint cũ tự động chuyển sang trạng thái `Đã lưu trữ` (bỏ tick nhưng vẫn giữ lịch sử) để tránh loãng hoặc xung đột ngữ cảnh.

### 5. Giao diện Native & Vòng đời Side Panel thông minh
- **Đồng bộ ngôn ngữ thiết kế Google Gemini:** Hỗ trợ chế độ `Sáng`, `Tối` và `Theo hệ thống` không nhấp nháy, đồng bộ bảng màu, kiểu chữ và bộ biểu tượng đơn sắc tối giản, tương thích linh hoạt nhiều độ rộng Side Panel (`320px–600px`).
- **Tự ẩn theo ngữ cảnh:** Side Panel chỉ hoạt động trên `gemini.google.com` (tự động ẩn khi chuyển sang tab web khác) và hỗ trợ tùy chọn tự đóng khi chuyển sang cuộc trò chuyện không thuộc Project.
- **Hiệu năng tối ưu:** Cô lập phạm vi quan sát DOM vào vùng lịch sử chat, có cơ chế tạm hoãn khi đang gõ phím và tự dọn dẹp tài nguyên, không gây ảnh hưởng đến tốc độ nhập liệu trên Gemini.

---

## Quy trình sử dụng hằng ngày

1. **Tạo Project:** Mở Side Panel trên `gemini.google.com`, tạo Project mới, nhập `Instructions` và thêm các tài liệu nền vào tab `Sources`.
2. **Bắt đầu phiên làm việc:** Bấm **`+ Cuộc trò chuyện mới`** → Extension tự động đóng gói và đính kèm ngữ cảnh → Chọn model Gemini mong muốn và bắt đầu trao đổi.
3. **Chốt phiên (Checkpoint):** Khi kết thúc một chặng công việc, bấm **`Chèn lệnh`** ở thanh đáy Side Panel để yêu cầu Gemini tổng kết trạng thái, sau đó bấm nút **Lưu làm Checkpoint** ngay dưới câu trả lời.
4. **Tiếp tục mạch công việc:** Ở phiên sau, mở cuộc trò chuyện mới — Extension sẽ tự động mang theo tài liệu nền cùng bản Checkpoint mới nhất.

---

## Cài đặt & Build

### Yêu cầu hệ thống
- [Node.js](https://nodejs.org/) (khuyến nghị bản LTS) & `npm`
- Google Chrome hoặc trình duyệt nền tảng Chromium hỗ trợ **Side Panel API**

### Bước 1: Clone và Build
```bash
git clone [https://github.com/nguyenthanhtrung220906-cyber/Gemini-Project.git](https://github.com/nguyenthanhtrung220906-cyber/Gemini-Project.git)
cd Gemini-Project
npm install
npm run build

### Bước 2: Nạp Extension vào Chrome
Truy cập chrome://extensions.

Bật Chế độ dành cho nhà phát triển (Developer mode) ở góc trên bên phải.

Chọn Tải tiện ích đã giải nén (Load unpacked) và trỏ tới thư mục dist/ vừa build.

Ghim biểu tượng Gemini Projects lên thanh công cụ và mở https://gemini.google.com.

Cập nhật phiên bản mới: Sau mỗi lần chạy npm run build, hãy bấm nút Reload (↻) trên thẻ Extension tại chrome://extensions và tải lại (F5) các tab Gemini đang mở.
