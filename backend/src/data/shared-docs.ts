/**
 * Sync of the built-in documents of a course (document rows with owner_id NULL, shared by every account)
 * with the base corpus of ai-service (GET /corpus/base). Pure function: no database, no network.
 *
 * Rules:
 * - a (course, doc) of the base corpus with no row → add it, status indexed;
 * - its original PDF is in data/raw/ → page count kept, no error; missing → still indexed (Q&A works on the
 *   chunks) but with an error telling that the slides cannot be shown;
 * - a built-in row no longer in the base corpus → failed with a reason (kept, not deleted: tasks may link to it);
 *   it becomes indexed again if the document comes back;
 * - only courses that exist as built-in courses (course.owner_id NULL) are touched; other courses are reported.
 */

export type BaseDoc = { course: string; doc: string; chunks: number; has_file: boolean; pages: number | null };
export type SharedRow = { id: number; course_id: string; name: string; pages: number | null; status: string; error: string | null };
type Fields = { pages: number | null; status: 'indexed' | 'failed'; error: string | null };

export const MISSING_FILE = 'Thiếu bản gốc PDF trong data/raw nên chưa xem được slide; hỏi đáp vẫn dùng được.';
export const REMOVED = 'Tài liệu không còn trong kho tài liệu gốc nên không dùng được để hỏi đáp.';

export type SyncPlan = {
  inserts: ({ course: string; name: string } & Fields)[];
  updates: ({ id: number } & Fields)[];
  unknownCourses: string[];
};

export function planSharedSync(rows: SharedRow[], docs: BaseDoc[], builtInCourses: string[]): SyncPlan {
  const courses = new Set(builtInCourses);
  const key = (course: string, name: string) => `${course}\0${name}`;
  const byKey = new Map(rows.map((r) => [key(r.course_id, r.name), r]));
  const plan: SyncPlan = { inserts: [], updates: [], unknownCourses: [] };
  const seen = new Set<string>();

  for (const d of docs) {
    if (!courses.has(d.course)) {
      if (!plan.unknownCourses.includes(d.course)) plan.unknownCourses.push(d.course);
      continue;
    }
    const k = key(d.course, d.doc);
    seen.add(k);
    const want: Fields = d.has_file
      ? { pages: d.pages, status: 'indexed', error: null }
      : { pages: null, status: 'indexed', error: MISSING_FILE };
    const row = byKey.get(k);
    if (!row) plan.inserts.push({ course: d.course, name: d.doc, ...want });
    else if (row.pages !== want.pages || row.status !== want.status || row.error !== want.error) plan.updates.push({ id: row.id, ...want });
  }

  for (const r of rows) {
    // A built-in row that the base corpus no longer has (rows of non-built-in courses cannot exist: owner_id NULL).
    if (seen.has(key(r.course_id, r.name)) || !courses.has(r.course_id)) continue;
    if (r.status !== 'failed' || r.error !== REMOVED) plan.updates.push({ id: r.id, pages: r.pages, status: 'failed', error: REMOVED });
  }
  return plan;
}
