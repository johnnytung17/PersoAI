// How the 12 profile fields read on screen. The keys and the saved values stay as the server knows them (values are Vietnamese text or plain numbers).
import { dayText, type Pair } from "./i18n";

export type ProfileText = {
  label: Pair;
  question: Pair;
  /** Why PersoAI asks, in one line. */
  hint: Pair;
  placeholder: Pair;
  /** Ready answers: the value that is saved and how it is shown. */
  choices?: { value: string; text: Pair }[];
  /** Unit of a field that must be a plain number. */
  unit?: Pair;
};

const MIN: Pair = ["phút", "min"];
const minutes = (...values: number[]) => values.map((v) => ({ value: String(v), text: [`${v} phút`, `${v} min`] as Pair }));

export const PROFILE_TEXT: Record<string, ProfileText> = {
  busy_slots: { label: ["Giờ bận", "Busy hours"], question: ["Bạn bận cố định vào lúc nào?", "When are you always busy?"], hint: ["PersoAI không xếp nhiệm vụ vào các giờ này.", "PersoAI places no tasks in these hours."], placeholder: ["Ví dụ: T4 cả ngày; T5 18:00–22:00", "E.g. T4 cả ngày; T5 18:00–22:00"] },
  weekly_budget_min: { label: ["Tự học mỗi tuần", "Study time per week"], question: ["Mỗi tuần bạn tự học được bao nhiêu phút?", "How many minutes can you study each week?"], hint: ["Kế hoạch tuần không vượt quá số phút này.", "The weekly plan never goes over this."], placeholder: ["Ví dụ: 200", "E.g. 200"], choices: minutes(120, 180, 240, 360), unit: MIN },
  preferred_times: { label: ["Khung giờ ưa thích", "Preferred time"], question: ["Bạn học hiệu quả nhất vào buổi nào?", "When do you study best?"], hint: ["PersoAI ưu tiên xếp nhiệm vụ vào buổi này.", "PersoAI places tasks there first."], placeholder: ["Ví dụ: tối sau 20:00", "E.g. tối sau 20:00"], choices: [{ value: "Sáng", text: ["Sáng", "Morning"] }, { value: "Chiều", text: ["Chiều", "Afternoon"] }, { value: "Tối", text: ["Tối", "Evening"] }, { value: "Không cố định", text: ["Không cố định", "It varies"] }] },
  session_length_min: { label: ["Độ dài một buổi", "Session length"], question: ["Một buổi học của bạn kéo dài bao lâu?", "How long is one study session?"], hint: ["Dùng để chia nhiệm vụ vừa sức một buổi.", "Used to size each task."], placeholder: ["Ví dụ: 50", "E.g. 50"], choices: minutes(30, 45, 60, 90), unit: MIN },
  rest_days: { label: ["Ngày nghỉ", "Rest days"], question: ["Bạn muốn nghỉ học vào ngày nào?", "Which day do you want off?"], hint: ["Ngày nghỉ không có nhiệm vụ.", "Rest days have no tasks."], placeholder: ["Ví dụ: T4, CN", "E.g. T4, CN"], choices: [{ value: "Chủ Nhật", text: ["Chủ Nhật", "Sunday"] }, { value: "Thứ Bảy", text: ["Thứ Bảy", "Saturday"] }, { value: "Thứ Bảy, Chủ Nhật", text: ["Thứ Bảy và Chủ Nhật", "Saturday and Sunday"] }, { value: "Không nghỉ", text: ["Không nghỉ ngày nào", "No rest day"] }] },
  work_hours_week: { label: ["Làm thêm mỗi tuần", "Part-time work per week"], question: ["Mỗi tuần bạn làm thêm bao nhiêu giờ?", "How many hours a week do you work part-time?"], hint: ["Dùng để ước tính thời gian rảnh của bạn.", "Used to estimate your free time."], placeholder: ["Ví dụ: 10", "E.g. 10"], choices: [{ value: "0", text: ["Không làm thêm", "I do not work"] }, ...[8, 16, 24].map((h) => ({ value: String(h), text: [`${h} giờ`, `${h} hours`] as Pair }))], unit: ["giờ", "hours"] },
  semester_goal: { label: ["Mục tiêu học kỳ", "Term goal"], question: ["Mục tiêu của bạn trong học kỳ này là gì?", "What is your goal this term?"], hint: ["Lộ trình được soạn theo mục tiêu này.", "The roadmap is written towards it."], placeholder: ["Ví dụ: thi cuối kỳ đạt trên 8 điểm", "E.g. score above 8 in the final exam"] },
  weaknesses: { label: ["Chỗ hay nhầm", "Common mistakes"], question: ["Bạn hay nhầm hoặc thấy khó ở phần nào?", "What do you often get wrong or find hard?"], hint: ["PersoAI dành thêm thời gian cho phần này.", "PersoAI gives it more time."], placeholder: ["Ví dụ: JOIN với GROUP BY", "E.g. JOIN and GROUP BY"] },
  strengths: { label: ["Điểm mạnh", "Strengths"], question: ["Bạn tự tin nhất ở phần nào?", "What are you most confident in?"], hint: ["Phần đã vững sẽ được xếp ít thời gian hơn.", "Strong topics get less time."], placeholder: ["Ví dụ: câu lệnh SELECT cơ bản", "E.g. basic SELECT statements"] },
  learning_style: { label: ["Cách học", "Learning style"], question: ["Bạn học tốt nhất bằng cách nào?", "How do you learn best?"], hint: ["Dùng để chọn cách giải thích và loại bài tập.", "Used to choose explanations and exercises."], placeholder: ["Ví dụ: vẽ sơ đồ", "E.g. drawing diagrams"], choices: [{ value: "Đọc tài liệu", text: ["Đọc tài liệu", "Reading"] }, { value: "Xem ví dụ", text: ["Xem ví dụ", "Examples"] }, { value: "Làm bài tập", text: ["Làm bài tập", "Exercises"] }] },
  study_year_major: { label: ["Năm học, ngành", "Year and major"], question: ["Bạn học năm mấy, ngành gì?", "Which year and major are you in?"], hint: ["Giúp chọn ví dụ hợp với ngành của bạn.", "Helps choose examples from your field."], placeholder: ["Ví dụ: năm 3, Công nghệ thông tin", "E.g. third year, Information Technology"] },
  explain_language: { label: ["Ngôn ngữ giải thích", "Explanation language"], question: ["Bạn muốn được giải thích bằng ngôn ngữ nào?", "Which language should explanations use?"], hint: ["Áp dụng cho phần giải thích của Trợ lý.", "Applies to the assistant's explanations."], placeholder: ["Ví dụ: tiếng Việt, giữ thuật ngữ tiếng Anh", "E.g. Vietnamese with English terms"], choices: [{ value: "Tiếng Việt", text: ["Tiếng Việt", "Vietnamese"] }, { value: "Tiếng Anh", text: ["Tiếng Anh", "English"] }, { value: "Kết hợp", text: ["Kết hợp", "Both"] }] },
};

export const PROFILE_GROUPS: { title: Pair; keys: string[] }[] = [
  { title: ["Thời gian", "Time"], keys: ["busy_slots", "weekly_budget_min", "preferred_times", "session_length_min", "rest_days", "work_hours_week"] },
  { title: ["Việc học", "Studies"], keys: ["semester_goal", "weaknesses", "strengths", "learning_style", "study_year_major", "explain_language"] },
];

// Words of the time fields ("T4 cả ngày; T5 18:00–22:00", "tối sau 20:00"). The stored text stays Vietnamese: the plan rules read it.
const TIME_FIELDS = new Set(["busy_slots", "preferred_times", "rest_days"]);
const TIME_WORDS: [RegExp, string][] = [
  [/cả ngày/gi, "all day"],
  [/không có/gi, "none"],
  [/buổi\s*/gi, ""],
  [/sáng/gi, "morning"],
  [/chiều/gi, "afternoon"],
  [/tối/gi, "evening"],
  [/trước/gi, "before"],
  [/sau/gi, "after"],
  [/từ/gi, "from"],
  [/đến|tới/gi, "to"],
  [/và/gi, "and"],
];

/** A time field in English, or the text as saved when a word in it is not known (never half translated). */
function timeText(value: string): string {
  const shown = TIME_WORDS.reduce((s, [from, to]) => s.replace(from, to), dayText(value, "en"));
  return /\p{L}/u.test(shown.replace(/[a-z]/gi, "")) ? value : shown;
}

/** A saved value as shown to the student: a ready answer in their language, a number with its unit, or the text itself. */
export function profileValue(key: string, value: string): Pair {
  const text = PROFILE_TEXT[key];
  // Older profiles saved the preferred time as "Buổi tối".
  const saved = key === "preferred_times" ? value.replace(/^buổi\s+(\S)/i, (_, first: string) => first.toUpperCase()) : value;
  const choice = text?.choices?.find((c) => c.value === saved);
  if (choice) return choice.text;
  if (text?.unit && /^\d+$/.test(value)) return [`${value} ${text.unit[0]}`, `${value} ${text.unit[1]}`];
  if (text?.unit && value.endsWith(` ${text.unit[0]}`) && /^\d+ \S+$/.test(value)) return [value, value.replace(text.unit[0], text.unit[1])];
  return [value, TIME_FIELDS.has(key) ? timeText(value) : value];
}
