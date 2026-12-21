export const DEFAULT_CHECKPOINT_PROMPT = `Hãy tổng hợp toàn bộ tiến độ phiên làm việc hiện tại thành một báo cáo **Checkpoint Markdown** ngắn gọn, chính xác và đầy đủ để dùng tiếp trong chat mới (không thêm lời chào thừa). Bắt buộc theo đúng 5 mục sau:

## 1. Công việc đã hoàn thành
- Liệt kê cụ thể các đầu việc, file, tính năng hoặc quyết định đã hoàn tất.

## 2. Trạng thái hiện tại (Current State)
- Mô tả chính xác hệ thống/dự án đang ở trạng thái nào, cái gì đã xác minh và cái gì chưa kiểm chứng.

## 3. Các quyết định đã chốt
- Kiến trúc, quy tắc, ràng buộc kỹ thuật, hoặc lựa chọn thiết kế đã thống nhất (không cần bàn lại).

## 4. Việc còn tồn đọng / Rủi ro
- Các vấn đề mở, hạn chế đã biết, lỗi cần theo dõi hoặc giả định cần kiểm tra.

## 5. Bước tiếp theo chính xác
- Hành động cụ thể tiếp theo cần làm ngay khi mở phiên chat mới.`;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Formats a timestamped Markdown checkpoint filename in local time:
 * CHECKPOINT_YYYY-MM-DD_HHmm.md
 */
export function formatCheckpointFilename(date: Date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = pad2(date.getMonth() + 1);
  const dd = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const min = pad2(date.getMinutes());
  return `CHECKPOINT_${yyyy}-${mm}-${dd}_${hh}${min}.md`;
}

/**
 * Sanitizes an editable checkpoint filename and ensures it ends with `.md`.
 */
export function ensureMarkdownFilename(rawName: string, fallbackDate: Date = new Date()): string {
  const cleaned = rawName
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_');

  if (!cleaned) {
    return formatCheckpointFilename(fallbackDate);
  }
  return /\.md$/i.test(cleaned) ? cleaned : `${cleaned}.md`;
}
