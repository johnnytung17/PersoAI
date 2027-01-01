import type { Lang } from "./i18n";

/**
 * Fixed sentences the backend writes in Vietnamese (week labels, roadmap rules, the built-in course name), translated for
 * display only: what is stored and compared stays Vietnamese. Text that matches no pattern is shown as it is.
 */
const PATTERNS: [RegExp, string][] = [
  [/^Chưa có kế hoạch đang áp dụng$/, "No active plan yet"],
  [/(^|— )Cơ sở dữ liệu$/, "$1Databases"], // the built-in course, as a name or "CODE — name"
  [/^Không cần$/, "None"],
  [/^(\d+) phút × (\d+) tuần$/, "$1 min × $2 weeks"],
  // Roadmap rules R1–R6 (backend roadmap-rules.ts).
  [/^Lược đồ$/, "Structure"],
  [/^Chân trời$/, "Horizon"],
  [/^Quỹ giờ chung$/, "Weekly time budget"],
  [/^Tiên quyết$/, "Prerequisites"],
  [/^Hạn chót$/, "Deadline"],
  [/^Dự phòng$/, "Buffer"],
  [/^Giảm phạm vi$/, "Reduced scope"],
  [/^Cần dời hạn chót$/, "Move the deadline"],
  [/^Mỗi cột mốc có chủ đề, phút, đầu ra, cách kiểm tra$/, "Every milestone has a topic, minutes, an outcome and a check"],
  [/^Có cột mốc thiếu chủ đề, phút, đầu ra hoặc cách kiểm tra$/, "A milestone is missing its topic, minutes, outcome or check"],
  [/^(\d+)\/(\d+) tuần, mỗi tuần một cột mốc$/, "$1/$2 weeks, one milestone per week"],
  [/^Tối đa (\d+)\/(\d+) phút mỗi tuần$/, "At most $1/$2 minutes a week"],
  [/^Chưa kiểm tra: môn này chưa có sơ đồ chủ đề tiên quyết$/, "Not checked: this course has no prerequisite map"],
  [/^Không chủ đề nào đứng trước chủ đề tiên quyết của nó$/, "No topic comes before its prerequisite"],
  [/"([^"]*)" \(tuần (\d+)\) đứng trước "([^"]*)" \(tuần (\d+)\)/g, '"$1" (week $2) comes before "$3" (week $4)'],
  [/^Cột mốc cuối (.+), hạn chót (\S+)( \(ngày thi không lập việc\))?$/, "Last milestone $1, deadline $2"],
  [/^Mỗi tuần chừa ít nhất 10% quỹ giờ$/, "Every week keeps at least 10% of the time free"],
  [/^Tuần ([\d, ]+) dùng gần hết quỹ giờ \(nên chừa ≥ 10%\)$/, "Week $1 uses almost all the time (keep at least 10% free)"],
  [/^Sau 2 lần sửa vẫn lỗi: code đã cắt bớt.*$/, "Still failing after 2 repairs, so minutes or weeks were cut to fit your time. To keep the workload, move the deadline."],
  [/^Sau 2 lần sửa vẫn lỗi và không giảm phạm vi được.*$/, "Still failing after 2 repairs and the scope cannot be reduced: move the deadline or choose a lighter direction."],
  // How a SQL submission differs from the answer (backend describeDiff in practice/grader.ts), joined with " · ".
  [/số cột chưa đúng \((\d+\/\d+)\)/, "wrong number of columns ($1)"],
  [/số cột đúng \((\d+\/\d+)\)/, "right number of columns ($1)"],
  [/thiếu 1 dòng so với đáp án/, "1 row missing compared with the answer"],
  [/thiếu (\d+) dòng so với đáp án/, "$1 rows missing compared with the answer"],
  [/thừa 1 dòng/, "1 extra row"],
  [/thừa (\d+) dòng/, "$1 extra rows"],
  [/đủ dòng nhưng sai thứ tự \(kiểm tra ORDER BY\)/, "all rows present but in the wrong order (check ORDER BY)"],
  [/đủ dòng nhưng các cột chưa đúng thứ tự đề yêu cầu/, "all rows present but the columns are not in the order asked for"],
  // The review milestone the code adds when it reduces the scope.
  [/^Ôn tập và làm lại câu sai$/, "Review and redo wrong answers"],
  [/^Làm lại đúng các câu đã sai$/, "Answer the previously wrong questions correctly"],
  [/^Hàng đợi làm lại trống$/, "The redo queue is empty"],
];

export const serverText = (text: string, lang: Lang) => (lang === "en" ? PATTERNS.reduce((s, [from, to]) => s.replace(from, to), text) : text);
