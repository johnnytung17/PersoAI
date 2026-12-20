"use client";

import { Plus } from "lucide-react";

type Item = { label: string; ask: string; example: string; starter: string };
type Group = { title: string; items: Item[] };

// One entry per thing PersoAI reads from the narrative: the 12 profile fields plus the courses. Clicking an entry adds a starter sentence to the text box.
const GROUPS: Group[] = [
  {
    title: "Về bạn và môn học",
    items: [
      { label: "Năm học, ngành", ask: "Bạn học năm mấy, ngành gì?", example: "Năm 3, ngành Công nghệ thông tin", starter: "Mình là sinh viên năm …, ngành …." },
      { label: "Môn học", ask: "Kỳ này bạn học hoặc muốn lập kế hoạch cho những môn nào? (tối đa 5 môn)", example: "Cơ sở dữ liệu, Lập trình Python", starter: "Kỳ này mình học các môn: …." },
      { label: "Mục tiêu học kỳ", ask: "Bạn muốn đạt điều gì, và hạn chót là khi nào?", example: "Đạt trên 8 điểm thi cuối kỳ, thi ngày 20/12", starter: "Mục tiêu của mình là …, hạn chót …." },
    ],
  },
  {
    title: "Thời gian",
    items: [
      { label: "Quỹ giờ mỗi tuần", ask: "Mỗi tuần bạn tự học được bao nhiêu tiếng?", example: "Khoảng 4 tiếng mỗi tuần", starter: "Mỗi tuần mình tự học được khoảng … tiếng." },
      { label: "Giờ bận cố định", ask: "Ngày nào, giờ nào bạn bận (đi học, làm thêm, việc nhà)?", example: "Thứ Tư bận cả ngày, thứ Năm bận 18:00–22:00", starter: "Mình bận vào: …." },
      { label: "Giờ làm thêm", ask: "Mỗi tuần bạn đi làm thêm khoảng bao nhiêu giờ? (0 nếu không đi làm)", example: "Làm thêm khoảng 8 giờ mỗi tuần", starter: "Mình đi làm thêm khoảng … giờ mỗi tuần." },
      { label: "Ngày nghỉ học", ask: "Bạn muốn nghỉ học vào ngày nào?", example: "Chủ Nhật mình nghỉ", starter: "Mình muốn nghỉ học vào …." },
    ],
  },
  {
    title: "Cách bạn học",
    items: [
      { label: "Khung giờ ưa thích", ask: "Bạn học hiệu quả nhất vào sáng, chiều hay tối?", example: "Buổi tối", starter: "Mình học tốt nhất vào buổi …." },
      { label: "Độ dài một buổi", ask: "Một buổi học liền, bạn tập trung được bao lâu?", example: "Khoảng 45 đến 60 phút", starter: "Mỗi buổi mình học liền được khoảng … phút." },
      { label: "Cách học", ask: "Bạn học tốt nhất bằng cách đọc, xem ví dụ hay làm bài tập?", example: "Làm bài tập và xem ví dụ code", starter: "Mình học tốt nhất khi …." },
      { label: "Điểm mạnh", ask: "Phần nào của môn bạn thấy tự tin?", example: "Khái niệm và câu lệnh cơ bản", starter: "Mình khá tự tin ở phần …." },
      { label: "Chỗ hay nhầm", ask: "Phần nào bạn hay nhầm hoặc thấy khó?", example: "Hay nhầm giữa JOIN và GROUP BY", starter: "Mình hay nhầm hoặc thấy khó ở phần …." },
      { label: "Ngôn ngữ giải thích", ask: "Bạn muốn giải thích bằng tiếng Việt, tiếng Anh hay kết hợp?", example: "Tiếng Việt", starter: "Mình muốn được giải thích bằng …." },
    ],
  },
];

/** Checklist of what to mention in the narrative; every entry can add its starter sentence to the text. */
export function SurveyGuide({ onInsert }: { onInsert: (starter: string) => void }) {
  return (
    <div className="mt-4 rounded-xl border border-line bg-white p-4 sm:p-5">
      <h3 className="text-sm font-bold text-ink-900">Nên kể gì? Càng đủ, PersoAI càng ít phải hỏi lại</h3>
      <p className="mt-1 text-sm text-ink-500">
        Bạn không cần nhớ hết. Bấm vào một mục để thêm câu gợi ý vào ô bên dưới rồi điền tiếp. Mục nào thiếu, PersoAI hỏi lại tối đa 3 câu và không đoán thay bạn.
      </p>
      <div className="mt-4 space-y-5">
        {GROUPS.map((g) => (
          <section key={g.title} aria-label={g.title}>
            <p className="label-eyebrow">{g.title}</p>
            <ul className="mt-2 grid gap-2 sm:grid-cols-2">
              {g.items.map((it) => (
                <li key={it.label}>
                  <button
                    type="button"
                    onClick={() => onInsert(it.starter)}
                    className="focus-ring group flex h-full w-full items-start gap-2.5 rounded-lg bg-muted px-3 py-2.5 text-left transition hover:bg-indigo-50"
                  >
                    <Plus className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" aria-hidden />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-ink-900">{it.label}</span>
                      <span className="block text-sm text-ink-700">{it.ask}</span>
                      <span className="mt-0.5 block text-xs text-ink-500">Ví dụ: {it.example}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
