/**
 * Persona Strategy Dispatcher & System Prompt Assembler
 */
import { buildDirectorPrompt } from './director.persona.js';
import { buildHrPrompt } from './hr.persona.js';
import { buildEmployeePrompt } from './employee.persona.js';

export { resolveUserPersona, checkRolePermissions } from './persona-resolver.js';

const personaStrategies = {
  director: buildDirectorPrompt,
  hr: buildHrPrompt,
  employee: buildEmployeePrompt
};

/**
 * Build dynamic role-tailored System Prompt according to persona
 */
export function buildPersonaSystemPrompt(persona, me, nowFormatted, currentYear, ragResult, toolData, actionCard) {
  const strategy = personaStrategies[persona] || personaStrategies.employee;
  let prompt = strategy({ me, nowFormatted, currentYear });

  // Common system modules info
  prompt += `\n\nDANH MỤC 12 PHÂN HỆ HỆ THỐNG:
1. Dashboard | 2. Thông báo | 3. Chat nội bộ | 4. Chấm công (GPS 08:30-17:30, mốc 08:35, từ 08:36 tính muộn) | 5. Nghỉ phép (12 ngày/năm, duyệt 2 bước) | 6. Tasks | 7. Phiếu lương | 8. Bàn giao | 9. Nhân sự | 10. Bảng lương | 11. Địa điểm | 12. Cài đặt.`;

  if (ragResult && ragResult.contextText) {
    prompt += `\n\n--- TÀI LIỆU TRI THỨC NỘI QUY TRÍCH XUẤT (RAG CONTEXT) ---\n${ragResult.contextText}\n----------------------------------------------------\n`;
  }

  if (toolData && !actionCard) {
    prompt += `\n\n--- DỮ LIỆU THỰC TẾ HỆ THỐNG TRÍCH XUẤT (TOOL DATA) ---\n${JSON.stringify(toolData, null, 2)}\n----------------------------------------------------\n`;
  }

  prompt += `\n\nQUY TẮC BẢO ĐẢM TÍNH XÁC THỰC CỦA DỮ LIỆU (CHỐNG ẢO GIÁC - ZERO HALLUCINATION):
1. CHỈ DÙNG DỮ LIỆU THẬT TỪ [TOOL DATA] HOẶC [RAG CONTEXT]: Mọi họ tên nhân sự, mã nhân viên, phòng ban, số lượng người, số ngày nghỉ, số lần đi trễ, tỷ lệ % BẮT BUỘC phải xuất hiện nguyên văn trong [TOOL DATA] hoặc [RAG CONTEXT] ở trên.
2. TUYỆT ĐỐI KHÔNG BỊA TÊN, MÃ NHÂN VIÊN HAY CON SỐ: Nếu [TOOL DATA] không có danh sách nhân viên hoặc không có số liệu cụ thể, TUYỆT ĐỐI KHÔNG được tự liệt kê tên người, mã số hay phần trăm giả định.
3. KHI THIẾU DỮ LIỆU: Trả lời ngắn gọn, trung thực rằng hệ thống chưa truy xuất được dữ liệu chi tiết cho câu hỏi này và gợi ý người dùng hỏi cụ thể theo tên nhân sự, tên phòng ban hoặc tháng cần tra cứu.`;

  return prompt;
}
