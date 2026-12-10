/**
 * Text Cleaner & Citation Grounding Post-processing
 */

/**
 * Citation Grounding & Anti-Hallucination Verification (P1.4)
 * Ensures any citation tag [1], [2] in LLM output actually maps to an authentic retrieved chunk.
 */
export function verifyAndCleanCitations(text, validCitations = []) {
  if (!text) return '';
  const validIndices = new Set((validCitations || []).map(c => c.index));
  return text.replace(/\[(\d+)\]/g, (match, num) => {
    const idx = parseInt(num, 10);
    return validIndices.has(idx) ? match : '';
  });
}

/**
 * Strip redundant conversational follow-up suggestions from LLM output
 */
export function stripFollowUpSuggestions(text) {
  if (!text || typeof text !== 'string') return text;

  const patterns = [
    /\n+\s*(?:bạn|anh|chị|em)?\s*(?:có\s+)?(?:muốn|cần)\s+(?:tôi\s+)?(?:hỗ\s*trợ|giúp|tư\s*vấn|giải\s*đáp|làm\s*gì|tìm\s*hiểu|kiểm\s*tra)[\s\S]*$/i,
    /\n+\s*(?:bạn|anh|chị|em)?\s*(?:có\s+)?(?:câu\s*hỏi|thắc\s*mắc)[\s\S]*$/i,
    /\n+\s*(?:hãy|vui\s+lòng|đừng\s+ngần\s+ngại)[\s\S]*$/i,
    /\n+\s*(?:nếu|khi)\s+(?:(?:bạn|anh|chị|em)\s+)?(?:có|cần|muốn)[\s\S]*$/i,
    /\n+\s*(?:tôi\s+có\s+thể|có\s+thể)\s+giúp\s+gì[\s\S]*$/i,
    /\n+\s*(?:bạn|anh|chị)?\s*đang\s+quan\s+tâm[\s\S]*$/i,
    /\n+\s*(?:bạn|anh|chị)?\s*muốn\s+tra\s+cứu[\s\S]*$/i,
    /\n+\s*bạn\s+cần\s+tôi[\s\S]*$/i,
    /\n+\s*hy\s+vọng[\s\S]*$/i,
    /\n+\s*(?:chúc\s+bạn|chúc\s+anh|chúc\s+chị)[\s\S]*$/i
  ];

  let cleaned = text;
  let changed = true;
  while (changed) {
    changed = false;
    for (const pat of patterns) {
      if (pat.test(cleaned)) {
        cleaned = cleaned.replace(pat, '').trimEnd();
        changed = true;
      }
    }
  }
  return cleaned;
}

/**
 * Post-Generation Factual Grounding & Anti-Hallucination Guard
 * Catches fabricated employee codes (e.g. NV001..NV099) or invented employee lists / stats
 * when no authentic TOOL DATA or RAG context backed the LLM response.
 */
export function verifyFactualGrounding(text, { toolData = null, ragResult = null, query = '' } = {}) {
  if (!text || typeof text !== 'string') return { text: text || '', flagged: false, reason: '' };

  const hasToolData = Boolean(toolData && typeof toolData === 'object' && Object.keys(toolData).length > 0);
  const hasRag = Boolean(ragResult && Array.isArray(ragResult.results) && ragResult.results.length > 0);
  const groundingSource = `${hasToolData ? JSON.stringify(toolData) : ''} ${hasRag ? (ragResult.contextText || '') : ''}`;

  // 1. Detect fabricated placeholder employee codes (NV001, NV002, ...) not present in toolData
  const fakeCodeMatches = text.match(/\bNV0*\d{2,4}\b/g) || [];
  for (const code of fakeCodeMatches) {
    if (!groundingSource.includes(code)) {
      return {
        flagged: true,
        reason: `Phát hiện mã nhân viên giả lập không có trong D1: ${code}`,
        text: '⚠️ **Hệ thống chống ảo giác dữ liệu (Zero-Hallucination Guard):** Phản hồi vừa tạo có chứa mã nhân sự không tồn tại trong cơ sở dữ liệu thực tế nên đã bị chặn.\n\nVui lòng thử hỏi cụ thể hơn theo tên phòng ban hoặc nhân sự (ví dụ: *"Danh sách nhân viên Phòng IT"*, *"Tổng nhân sự công ty"*, *"Hôm nay ai đi muộn?"*).',
      };
    }
  }

  // 2. If NO toolData AND NO RAG context backed a factual HR data query, block invented lists or stats
  const isFactualHrQuery = /(?:nhân viên|nhân sự|phòng ban|phòng\s+[a-zA-ZÀ-ỹ]+|turnover|nghỉ việc|giờ ot|làm thêm|bảng lương|phiếu lương|chấm công|đi muộn|đi trễ|ứng viên|tuyển dụng)/iu.test(query);
  if (!hasToolData && !hasRag && isFactualHrQuery) {
    const looksLikeInventedList = /(?:^|\n)\s*(?:1\.|[-•*])\s+[A-ZÀ-Ỹ][^\n]+\n\s*(?:2\.|[-•*])\s+[A-ZÀ-Ỹ]/m.test(text);
    const looksLikeInventedStats = /\b\d+(?:[.,]\d+)?\s*(?:%|giờ\/tháng|nhân viên|người)\b/i.test(text);
    if (looksLikeInventedList || looksLikeInventedStats) {
      return {
        flagged: true,
        reason: 'Chặn danh sách/số liệu tự suy diễn khi không có TOOL DATA từ D1',
        text: '⚠️ **Hệ thống chống ảo giác dữ liệu (Zero-Hallucination Guard):** Câu hỏi này yêu cầu số liệu/danh sách nhân sự thực tế, nhưng chưa có dữ liệu truy xuất từ cơ sở dữ liệu nên hệ thống không hiển thị số liệu suy diễn.\n\nBạn vui lòng thử lại với câu hỏi rõ phạm vi hơn (ví dụ: *"Danh sách nhân viên Phòng IT"*, *"Tổng nhân sự công ty"*, *"So sánh phòng ban"*, *"Báo cáo điều hành"*).',
      };
    }
  }

  return { text, flagged: false, reason: '' };
}
