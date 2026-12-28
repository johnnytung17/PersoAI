"use client";

import { Check, Plus } from "lucide-react";
import { useLang, type Pair } from "@/lib/i18n";

type Item = { label: Pair; ask: Pair; example: Pair; starter: Pair };
// One entry per thing PersoAI reads from the narrative: the 12 profile fields plus the courses. Clicking an entry adds a starter sentence to the text box.
const ITEMS: Item[] = [
  { label: ["Năm học, ngành", "Year and major"], ask: ["Bạn học năm mấy, ngành gì?", "Which year and major are you in?"], example: ["Năm 3, ngành Công nghệ thông tin", "Third year, Information Technology"], starter: ["Mình là sinh viên năm …, ngành ….", "I am a year … student majoring in …."] },
  { label: ["Môn học", "Courses"], ask: ["Kỳ này bạn học hoặc muốn lập kế hoạch cho những môn nào? (tối đa 5 môn)", "Which courses do you take or want to plan this term? (up to 5)"], example: ["Cơ sở dữ liệu, Lập trình Python", "Databases, Python Programming"], starter: ["Kỳ này mình học các môn: ….", "This term I take: …."] },
  { label: ["Mục tiêu học kỳ", "Term goal"], ask: ["Bạn muốn đạt điều gì, và hạn chót là khi nào?", "What do you want to achieve, and by when?"], example: ["Đạt trên 8 điểm thi cuối kỳ, thi ngày 20/12", "Score above 8 in the final exam on 20/12"], starter: ["Mục tiêu của mình là …, hạn chót ….", "My goal is …, due …."] },
  { label: ["Quỹ giờ mỗi tuần", "Hours per week"], ask: ["Mỗi tuần bạn tự học được bao nhiêu tiếng?", "How many hours can you study on your own each week?"], example: ["Khoảng 4 tiếng mỗi tuần", "About 4 hours a week"], starter: ["Mỗi tuần mình tự học được khoảng … tiếng.", "Each week I can study about … hours."] },
  { label: ["Giờ bận cố định", "Fixed busy hours"], ask: ["Ngày nào, giờ nào bạn bận (đi học, làm thêm, việc nhà)?", "Which days and times are you busy (class, work, chores)?"], example: ["Thứ Tư bận cả ngày, thứ Năm bận 18:00–22:00", "Busy all Wednesday, Thursday 18:00–22:00"], starter: ["Mình bận vào: ….", "I am busy on: …."] },
  { label: ["Giờ làm thêm", "Part-time work"], ask: ["Mỗi tuần bạn đi làm thêm khoảng bao nhiêu giờ? (0 nếu không đi làm)", "How many hours a week do you work part-time? (0 if none)"], example: ["Làm thêm khoảng 8 giờ mỗi tuần", "About 8 hours of work a week"], starter: ["Mình đi làm thêm khoảng … giờ mỗi tuần.", "I work part-time about … hours a week."] },
  { label: ["Ngày nghỉ học", "Rest day"], ask: ["Bạn muốn nghỉ học vào ngày nào?", "Which day do you want off?"], example: ["Chủ Nhật mình nghỉ", "I rest on Sunday"], starter: ["Mình muốn nghỉ học vào ….", "I want to rest on …."] },
  { label: ["Khung giờ ưa thích", "Preferred time"], ask: ["Bạn học hiệu quả nhất vào sáng, chiều hay tối?", "Do you study best in the morning, afternoon or evening?"], example: ["Buổi tối", "Evening"], starter: ["Mình học tốt nhất vào buổi ….", "I study best in the …."] },
  { label: ["Độ dài một buổi", "Session length"], ask: ["Một buổi học liền, bạn tập trung được bao lâu?", "How long can you focus in one sitting?"], example: ["Khoảng 45 đến 60 phút", "About 45 to 60 minutes"], starter: ["Mỗi buổi mình học liền được khoảng … phút.", "I can study about … minutes per sitting."] },
  { label: ["Cách học", "Learning style"], ask: ["Bạn học tốt nhất bằng cách đọc, xem ví dụ hay làm bài tập?", "Do you learn best by reading, examples or exercises?"], example: ["Làm bài tập và xem ví dụ code", "Doing exercises and reading code examples"], starter: ["Mình học tốt nhất khi ….", "I learn best when …."] },
  { label: ["Điểm mạnh", "Strengths"], ask: ["Phần nào của môn bạn thấy tự tin?", "Which parts do you feel confident in?"], example: ["Khái niệm và câu lệnh cơ bản", "Concepts and basic statements"], starter: ["Mình khá tự tin ở phần ….", "I am fairly confident with …."] },
  { label: ["Chỗ hay nhầm", "Common mistakes"], ask: ["Phần nào bạn hay nhầm hoặc thấy khó?", "Which parts do you often get wrong or find hard?"], example: ["Hay nhầm giữa JOIN và GROUP BY", "Often mixing up JOIN and GROUP BY"], starter: ["Mình hay nhầm hoặc thấy khó ở phần ….", "I often get wrong or struggle with …."] },
  { label: ["Ngôn ngữ giải thích", "Explanation language"], ask: ["Bạn muốn giải thích bằng tiếng Việt, tiếng Anh hay kết hợp?", "Explanations in Vietnamese, English or both?"], example: ["Tiếng Việt", "English"], starter: ["Mình muốn được giải thích bằng ….", "I want explanations in …."] },
];

/** What to mention in the narrative. A chip adds its starter sentence to the text and is ticked while that sentence is there. */
export function SurveyGuide({ text, onInsert }: { text: string; onInsert: (starter: string) => void }) {
  const { tr } = useLang();
  return (
    <section aria-labelledby="guide-heading" className="mt-4">
      <h2 id="guide-heading" className="text-[15px] font-semibold text-ink-900">
        {tr("Nên kể thêm", "Worth mentioning")}
      </h2>
      <p className="text-sm text-ink-500">{tr("Bấm một mục để chèn câu gợi ý vào ô trên.", "Tap an item to add a starter sentence above.")}</p>
      <ul className="mt-3 flex flex-wrap gap-2">
        {ITEMS.map((it) => {
          const added = it.starter.some((s) => text.includes(s.slice(0, s.indexOf("…")).trim()));
          return (
            <li key={it.label[0]}>
              <button
                type="button"
                aria-pressed={added}
                disabled={added}
                title={`${tr(...it.ask)} ${tr("Ví dụ:", "E.g.")} ${tr(...it.example)}`}
                onClick={() => onInsert(tr(...it.starter))}
                className={`focus-ring inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-4 text-sm font-semibold transition-colors ${added ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-line-strong text-ink-700 hover:border-indigo-600 hover:text-indigo-600"}`}
              >
                {added ? <Check className="h-4 w-4" aria-hidden /> : <Plus className="h-4 w-4" aria-hidden />}
                {tr(...it.label)}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
