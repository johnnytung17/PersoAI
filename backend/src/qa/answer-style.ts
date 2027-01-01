/** How the assistant should answer, from two free-text fields of the profile; the values are those ai-service accepts (POST /qa). */
export type AnswerStyle = { learning_style: 'read' | 'examples' | 'practice' | 'mixed'; explain_language: 'vi' | 'en' | 'mixed' };

/** Nothing said, or several ways at once, gives "mixed"; no language said means Vietnamese. */
export function answerStyle(profile: Record<string, string | null> | null | undefined): AnswerStyle {
  const style = (profile?.learning_style ?? '').normalize('NFC').toLowerCase();
  const ways = (
    [
      ['read', /đọc|lý thuyết|read/],
      ['examples', /ví dụ|example/],
      ['practice', /làm bài|bài tập|luyện|thực hành|exercise|practi[cs]e/],
    ] as const
  ).filter(([, rx]) => rx.test(style));
  const tongue = (profile?.explain_language ?? '').normalize('NFC').toLowerCase();
  const vi = /việt|vietnamese/.test(tongue);
  const en = /tiếng anh|english/.test(tongue);
  return {
    learning_style: ways.length === 1 ? ways[0][0] : 'mixed',
    explain_language: /kết hợp|cả hai|both|song ngữ/.test(tongue) || (vi && en) ? 'mixed' : en ? 'en' : 'vi',
  };
}
