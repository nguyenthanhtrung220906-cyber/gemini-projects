export const SAMPLE_CONTEXT_BUNDLE_FILENAME = 'PROJECT_CONTEXT_BUNDLE.md';

export const SAMPLE_CONTEXT_BUNDLE = `<project_instructions>
Bạn là trợ lý kỹ thuật cấp cao đồng hành trong dự án này.
- Trả lời ngắn gọn, thực tế và bằng tiếng Việt tự nhiên.
- Giữ nguyên thuật ngữ kỹ thuật quen thuộc (Projects, Sources, Chats, Instructions, Checkpoint).
- Khi đọc xong file ngữ cảnh này, hãy xác nhận ngắn gọn bạn đã thấy 3 phần: instructions, core_document và checkpoint.
</project_instructions>

<core_document name="PRODUCT_OVERVIEW.md">
# Gemini Projects (PoC Milestone 1)
Đây là file mẫu PROJECT_CONTEXT_BUNDLE.md dùng để kiểm chứng khả năng:
1. Bơm file tự động vào ô nhập liệu của https://gemini.google.com mà KHÔNG tự động gửi.
2. Phát hiện attachment chip sau khi bơm file.
3. Tự động bắt URL /app/<chat_id> khi người dùng gửi tin nhắn đầu tiên.
</core_document>

<checkpoint name="CHECKPOINT_2026-12-21_PoC.md" status="current_state">
- Trạng thái hiện tại: Đang chạy bài kiểm tra Milestone 1 trên Chrome thật.
- Mã xác nhận PoC: GP-M1-READY
</checkpoint>
`;
