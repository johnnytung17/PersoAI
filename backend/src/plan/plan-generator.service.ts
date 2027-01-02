import { BadGatewayException, BadRequestException, Injectable, Logger } from '@nestjs/common';
import { addDays, appNow, ddmm, isIsoDate, today, weekStartOf, WEEKDAY } from '../common/dates';
import { DataService } from '../data/data.service';
import { Once } from '../common/once';
import { DbService } from '../db/db.service';
import { LlmClient } from '../llm/llm-client.service';
import { draftWeek, type DraftTask } from './plan-draft';
import { FIT_RULE, fitMinutes, tooLong, tooShort, weekSize } from './plan-fit';
import { addMissing, chapterMistakes, COVER_RULE, milestoneFiles, outlineOf, outsideMilestone, rightChapters, rightMilestone, weakInside, weekSlots, type CoverChapter } from './plan-chapters';
import { PlanValidatorService } from './plan-validator.service';
import { chapterDocs, chapterNumbers, chaptersIn, courseChapters, withoutChapters } from '../quiz/chapters';
import { courseSections, documentTopics, materialFor, subjectsOf, type CourseSection } from '../lessons/section-match';
import { StudyService } from '../study/study.service';
import { InsightsService } from '../insights/insights.service';
import { ScheduleService } from '../schedule/schedule.service';
import { findStart, freeRanges, placeTasks, subtract, toMin, toTime, totalMinutes } from '../schedule/slots';


/** Added to PLAN_SYSTEM by the app only, so the prompt measured in RQ3 stays as it was. */
const MATERIAL_RULE = '\n- "documentTopics" cho biết mỗi file trong "documents" nói về gì. Chọn material theo nội dung đó, không đoán theo tên file; không đặt nhiệm vụ về nội dung mà không file nào có.';

/** Only when the week already has work the student did. */
const KEPT_RULE = '\n- "kept" là các nhiệm vụ được giữ nguyên trong kế hoạch tuần này ("done": đã làm xong). KHÔNG đưa chúng vào "tasks" và không xếp lại nội dung đã xong; chỉ xếp phần còn lại của cột mốc.';

@Injectable()
export class PlanGeneratorService {
  private readonly logger = new Logger('PlanGenerator');
  private readonly once = new Once();

  constructor(
    private readonly db: DbService,
    private readonly data: DataService,
    private readonly llm: LlmClient,
    private readonly validator: PlanValidatorService,
    private readonly schedule: ScheduleService,
    private readonly insights: InsightsService,
    private readonly study: StudyService,
  ) {}

  /** The course, week and roadmap milestone a new plan would be written for. */
  private async target(userId: string, courseId?: string, week?: string) {
    const course = await this.data.resolveCourse(userId, courseId);
    const now = today();
    const thisWeek = weekStartOf(now);
    // `week` (a Monday, YYYY-MM-DD) asks for a later week of the roadmap; without it the current week is planned.
    if (week && (!isIsoDate(week) || weekStartOf(week) !== week || week < thisWeek)) throw new BadRequestException('Tuần không hợp lệ: cần là ngày Thứ Hai của tuần hiện tại hoặc tuần sau.');
    let weekStart = week ?? thisWeek;

    const [goal] = await this.db.query<{ id: number; output: string; deadline: string }>(
      `SELECT id, output, deadline FROM goal WHERE user_id = $1 AND course_id = $2 AND status = 'active' ORDER BY deadline, id LIMIT 1`,
      [userId, course],
    );
    if (!goal) throw new BadRequestException('Hãy thêm mục tiêu cho môn này trước.');
    const [roadmap] = await this.db.query<{ id: number; version: number }>(`SELECT id, version FROM roadmap WHERE goal_id = $1 AND status = 'active'`, [goal.id]);
    if (!roadmap) throw new BadRequestException('Hãy chọn hướng học và xác nhận lộ trình trước.');
    const findMilestone = (ws: string) =>
      this.db.query<{ week_index: number; target_minutes: number; output: string; verify_method: string | null; topic: string | null }>(
        `SELECT week_index, target_minutes, output, verify_method, topic FROM milestone WHERE roadmap_id = $1 AND week_start = $2`,
        [roadmap.id, ws],
      );
    let [ms] = await findMilestone(weekStart);
    // A roadmap made on a weekend starts next Monday (roadmapStartOf), so with no week asked for, plan that first week.
    if (!ms && !week) {
      const next = addDays(thisWeek, 7);
      [ms] = await findMilestone(next);
      if (ms) weekStart = next;
    }
    if (!ms) throw new BadRequestException('Lộ trình không có cột mốc cho tuần này.');
    return { course, now, thisWeek, weekStart, goal, roadmap, ms };
  }

  /** Minutes this week still has for the course, against what its milestone asks for (to offer adding some). */
  async budgetInfo(userId: string, courseId?: string, week?: string) {
    const { goal, weekStart, ms } = await this.target(userId, courseId, week);
    const budget = await this.schedule.budget(userId, weekStart);
    const { otherMinutes } = await this.data.validationContext(userId, { id: 0, goal_id: goal.id, week_start: weekStart });
    const keep = await this.data.tasksToKeep(goal.id, weekStart);
    const used = (otherMinutes ?? 0) + (keep?.tasks ?? []).reduce((s, t) => s + (t.status === 'skipped' ? 0 : t.minutes), 0);
    return { weekStart, budget, used, left: Math.max(0, budget - used), needed: ms.target_minutes };
  }

  /** "Add budget" for the week of the next plan only; the profile is not changed. */
  async addBudget(userId: string, extra: unknown, courseId?: string, week?: string) {
    const minutes = Number(extra);
    if (!Number.isInteger(minutes) || minutes < 15 || minutes > 2400) throw new BadRequestException('Số phút thêm phải là số nguyên từ 15 đến 2400.');
    const { weekStart } = await this.target(userId, courseId, week);
    await this.schedule.addBudget(userId, weekStart, minutes);
    return this.budgetInfo(userId, courseId, week);
  }

  /** Creates the first (or a new) draft of this week's plan from the active roadmap. Nothing is applied until the student confirms. */
  generate(userId: string, courseId?: string, week?: string, useValidator?: boolean) {
    return this.once.run(JSON.stringify([userId, courseId, week, useValidator]), () => this.write(userId, courseId, week, useValidator));
  }

  private async write(userId: string, courseId?: string, week?: string, useValidator?: boolean) {
    const { course, now, thisWeek, weekStart, goal, roadmap, ms } = await this.target(userId, courseId, week);
    const profile = await this.data.profileContext(userId);
    if (!profile) throw new BadRequestException('Hãy làm khảo sát hồ sơ học tập trước.');
    const docs = await this.db.query<{ id: number; name: string }>(`SELECT id, name FROM document WHERE (owner_id = $1 OR owner_id IS NULL) AND course_id = $2 AND status = 'indexed' ORDER BY id`, [userId, course]);

    const budget = await this.schedule.budget(userId, weekStart);
    // The week with busy hours, drawn free hours and the tasks of the student's other courses.
    const baseDays = await this.schedule.week(userId, weekStart, { goalId: goal.id });
    // What the student already did this week (and make-up sessions they chose) stays in the new plan; its hours are taken.
    const keep = await this.data.tasksToKeep(goal.id, weekStart);
    const kept = (keep?.tasks ?? []).filter((t) => t.status !== 'skipped');
    const keptMinutes = kept.reduce((s, t) => s + t.minutes, 0);
    for (const t of kept) {
      const day = baseDays.find((d) => d.iso === t.date);
      const at = !day || t.status === 'done' ? null : t.start_time ? toMin(t.start_time) : findStart(freeRanges(day), t.minutes, null);
      if (at !== null) day!.busy.push({ label: t.title, start: toTime(at), end: toTime(Math.min(at + t.minutes, 24 * 60 - 1)) });
    }
    // Days the plan may use: from today to Sunday, before the goal deadline, not a rest day, with some free time.
    // The model gets every hour outside the free time as busy, so it needs no extra rule for the hours the student drew.
    const dayInfos = baseDays.map((d, i) => {
      const free = freeRanges(d);
      return {
        date: d.iso!,
        weekday: WEEKDAY[i + 1],
        usable: d.iso! >= now && d.iso! < goal.deadline && totalMinutes(free) >= 15,
        busy: subtract([[0, 24 * 60 - 1]], free).map(([s, e]) => ({ start: toTime(s), end: toTime(e) })),
      };
    });
    const usable = new Set(dayInfos.filter((d) => d.usable).map((d) => d.date));
    if (!usable.size) throw new BadRequestException('Tuần này không còn ngày nào để xếp nhiệm vụ (hết tuần, qua hạn chót, toàn ngày nghỉ hoặc không có giờ rảnh). Bạn có thể sửa ở trang Giờ rảnh.');

    const context = await this.data.validationContext(userId, { id: 0, goal_id: goal.id, week_start: weekStart });
    // V3 counts the minutes of the student's other courses this week, so the model gets only what is left of the budget.
    const left = Math.max(0, budget - (context.otherMinutes ?? 0) - keptMinutes);
    if (left < 15 && keptMinutes)
      throw new BadRequestException(`Quỹ giờ tuần này đã dùng hết (${(context.otherMinutes ?? 0) + keptMinutes}/${budget} phút, gồm ${keptMinutes} phút nhiệm vụ đã làm hoặc đã hẹn làm bù của môn này). Hãy thêm quỹ giờ cho tuần này.`);
    if (left < 15) throw new BadRequestException(`Quỹ giờ tuần này đã dùng hết cho môn khác (${context.otherMinutes}/${budget} phút). Hãy thêm quỹ giờ cho tuần này hoặc bớt nhiệm vụ môn khác.`);
    // With several courses being studied, each gets its share of the budget (priority, deadline), so the first one planned does not take it all.
    const shares = await this.schedule.shares(userId, budget);
    // When the student added minutes to this week, the course may use all that is left.
    const added = (await this.schedule.weekBudget(userId, weekStart)) !== null;
    const share = shares.size > 1 && !added ? Math.max(30, (shares.get(course) ?? left + keptMinutes) - keptMinutes) : left;
    const target = Math.min(Math.max(30, ms.target_minutes - keptMinutes), left, share);
    await this.study.learnTopics(userId, course);
    const sections = await courseSections(this.db, userId, course);
    const keptDrafts = kept.map((t) => ({ date: t.date, time: null, minutes: t.minutes, title: t.title, output: '', criteria: '', material: t.material ?? '' }));
    // A roadmap can name the wrong chapter too ("Chương 3: JOIN"): the plan follows the subject.
    const { topic, output } = rightMilestone(ms, sections, docs);
    const wanted = `${topic ?? ''}. ${output}`;
    const chapters = milestoneChapters(wanted, docs);
    // Chapters the student already worked on this week are still part of the week, but need no new task.
    const cover = chapters.filter((c) => !kept.length || missingChapters([c.chapter], keptDrafts, sections, docs).length);
    const named = chapters.map((c) => c.chapter);
    const about = chapters.length ? milestoneFiles(wanted, chapters, sections) : null;
    // A week about chapters only needs what those chapters teach.
    const topics = documentTopics(about ? sections.filter((s) => about.includes(s.doc)) : sections);
    const told = weakInside(String(profile.values.weaknesses ?? '').split(/[,;\n]/).map((w) => w.trim()).filter(Boolean), about, sections);
    const weak = [
      told.join(', '),
      await this.measuredWeaknesses(userId, course, (names) => weakInside(names, about, sections)),
    ];

    const missing = (list: DraftTask[]) => missingChapters(cover.map((c) => c.chapter), list, sections, docs);

    // PLN-04: the first draft plus at most 2 repairs, then code reduces the scope (plan-draft.ts, shared with the RQ3 harness).
    // With the validator switched off (RQ3 baseline) the first draft is kept as it is; its checks are still logged.
    const validate = useValidator ?? process.env.PLAN_VALIDATOR !== 'off';
    const size = weekSize(target, profile.values.session_length_min, cover.length);
    const slots = weekSlots(cover, size, told, sections);
    const uncovered = (list: DraftTask[]) => cover.map((c) => c.chapter).filter((n) => missingChapters([n], list, sections, docs).length);
    let filledIn: number[] = [];
    const draft = await draftWeek(this.validator, {
      baseDays,
      usable,
      budget: budget - keptMinutes,
      deadline: goal.deadline,
      docs: docs.map((d) => d.name),
      opts: { ...context, milestone: context.milestone && { ...context.milestone, minutes: Math.max(0, context.milestone.minutes - keptMinutes) }, strictFields: true, strictFree: true },
      validate,
      // Code has the last word on the hours: every task is moved into free time (the RQ3 harness does not pass this step).
      place: validate ? (tasks) => placeTasks(baseDays, usable, withMaterials(tasks, sections, docs), { date: now, minute: toMin(appNow().slice(11, 16)) }) : undefined,
      // The week also has to match the minutes of its milestone: asked for once, then cut by code.
      gaps: (tasks) => [...missing(tasks), ...(validate ? [...chapterMistakes(tasks, named, sections, docs), ...outsideMilestone(tasks, about, chapters, sections), tooLong(tasks, target), tooShort(tasks)].filter((x): x is string => x !== null) : [])],
      hints: (tasks) => (validate && missing(tasks).length ? [outlineOf(slots)] : []),
      fit: validate
        ? (drafted) => {
            const fixed = rightChapters(drafted, named, sections, docs);
            const filled = addMissing(fixed, cover, uncovered, told, sections);
            filledIn = filled.added;
            const tasks = filled.tasks.some((t, i) => t !== drafted[i]) ? filled.tasks : drafted;
            return tooLong(tasks, target) || tooShort(tasks) ? fitMinutes(tasks, target, wanted, (list) => missing(list).length <= missing(tasks).length) : tasks;
          }
        : undefined,
      payload: {
        course: course,
        goal: { output: goal.output, deadline: goal.deadline },
        milestone: { week: ms.week_index, topic, output, check: ms.verify_method },
        targetMinutes: target,
        ...(validate ? size : {}),
        budgetMinutes: left,
        sessionLengthMin: profile.values.session_length_min,
        preferredTimes: profile.values.preferred_times,
        weaknesses: weak.filter(Boolean).join('; ') || null,
        learningStyle: profile.values.learning_style,
        documents: docs.map((d) => d.name),
        ...(topics ? { documentTopics: topics } : {}),
        ...(cover.length ? { mustCover: cover, slots } : {}),
        ...(kept.length ? { kept: kept.map((t) => ({ date: t.date, title: t.title, minutes: t.minutes, done: t.status === 'done' })) } : {}),
        days: dayInfos.filter((d) => d.usable).map((d) => ({ date: d.date, weekday: d.weekday, busy: d.busy })),
      },
      callLlm: async (system, user) => (await this.llm.json(userId, 'plan_week', system + (validate ? FIT_RULE : '') + (topics ? MATERIAL_RULE : '') + (cover.length ? COVER_RULE : '') + (kept.length ? KEPT_RULE : ''), user, 3500)).data,
    });
    const { tasks, attempts, problems, fallbackNote } = draft;
    if (!tasks.length) throw new BadGatewayException('AI chưa xếp được nhiệm vụ hợp lệ. Bạn thử lại nhé.');
    const filled = filledIn.filter((n) => !uncovered(tasks).includes(n)); // only what is really in the plan
    if (validate) await this.findMaterials(userId, course, tasks, sections, docs);

    await this.db.tx(async (q) => {
      await q('SELECT pg_advisory_xact_lock(hashtext($1))', [`plan:${goal.id}`]); // as DataService.cloneAsDraft
      await q(`UPDATE plan SET status = 'discarded' WHERE goal_id = $1 AND week_start = $2 AND status = 'draft'`, [goal.id, weekStart]);
      const [{ max }] = await q<{ max: number | null }>(`SELECT MAX(version) AS max FROM plan WHERE goal_id = $1 AND week_start = $2`, [goal.id, weekStart]);
      const [plan] = await q<{ id: number }>(
        `INSERT INTO plan (goal_id, version, profile_version_id, status, week_start, budget_minutes, note) VALUES ($1, $2, $3, 'draft', $4, $5, $6) RETURNING id`,
        [goal.id, (max ?? 0) + 1, profile.id, weekStart, budget, `AI soạn từ cột mốc tuần ${ms.week_index} của lộ trình (${ddmm(weekStart)})${keep ? ` · Giữ lại ${keep.tasks.length} nhiệm vụ đã làm, đã bỏ lỡ hoặc đã hẹn làm bù` : ''}${validate ? '' : ' · validator tắt (thí nghiệm RQ3)'}${fallbackNote}${filled.length ? ` · AI bỏ sót chương ${filled.join(', ')}, code đã thêm nhiệm vụ ôn chương đó` : ''}`],
      );
      for (const t of tasks) {
        const [row] = await q<{ id: number }>(
          `INSERT INTO task (plan_id, date, start_time, minutes, title, output, done_criterion, material) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [plan.id, t.date, t.time, Math.max(0, t.minutes), t.title || 'Nhiệm vụ', t.output, t.criteria, t.material || null],
        );
        const doc = docs.find((d) => d.name === t.material);
        if (doc) await q(`INSERT INTO task_document (task_id, document_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [row.id, doc.id]);
      }
      if (keep) await this.data.copyTasks(q, { id: keep.planId, status: 'active' }, plan.id, keep.tasks.map((t) => t.id));
      for (const a of attempts) {
        await q(
          `INSERT INTO plan_validation_run (user_id, plan_id, draft_kind, attempt, results, passed) VALUES ($1, $2, 'plan', $3, $4, $5)`,
          [userId, plan.id, a.attempt, JSON.stringify(a.checks), a.checks.every((c) => !c.blocking || c.ok)],
        );
      }
    });
    this.logger.log(`plan draft: ${tasks.length} nhiệm vụ, ${attempts.length} lần kiểm tra, còn vi phạm chặn=${problems.length}`);
    // With a `week` asked for, the multi-week calendar is returned; otherwise the current plan (which, on a weekend, is next week's).
    return week && week !== thisWeek ? this.data.planWeeks(userId, course) : this.data.currentPlan(userId, course);
  }

  /**
   * Tasks about documents nobody has split into topics yet (new uploads): the passage closest to the task says which file
   * it is; the same for a task left without any document. Only a clear hit replaces the model's choice. Without ai-service the plan keeps what the model chose.
   */
  private async findMaterials(userId: string, course: string, tasks: DraftTask[], sections: CourseSection[], docs: { name: string }[]): Promise<void> {
    const known = new Set(sections.map((s) => s.doc));
    if (docs.length < 2 || (docs.every((d) => known.has(d.name)) && tasks.every((t) => t.material))) return;
    try {
      const hits = await this.study.closestDocuments(userId, course, tasks.map((t) => `${t.title}. ${t.output}`));
      for (const [i, t] of tasks.entries()) {
        const hit = hits[i];
        if (hit && docs.some((d) => d.name === hit.doc) && (!t.material || (hit.score >= CLEAR_HIT && !chapterNumbers(t.title).length))) t.material = hit.doc;
      }
    } catch (e) {
      this.logger.warn(`plan materials: ${(e as Error).message}`);
    }
  }

  /** Topics the student answers badly (last 28 days), so the plan gives them time. Text for the prompt; null when there is none. */
  private async measuredWeaknesses(userId: string, course: string, only: (names: string[]) => string[]): Promise<string | null> {
    const all = (await this.insights.topics(userId, course)).filter((t) => t.level === 'weak');
    const inside = new Set(only(all.map((t) => t.topic)));
    const weak = all.filter((t) => inside.has(t.topic)).slice(0, 5);
    return weak.length ? `Kết quả làm bài cho thấy cần ôn: ${weak.map((t) => `${t.topic} (đúng ${t.quiz.correct}/${t.quiz.total} câu)`).join(', ')}` : null;
  }
}

/** Re-rank score from which a passage is clearly about the task. */
const CLEAR_HIT = 0.5;

/** The file each task really is about, decided by code: the sections its words match, or the chapter its title names. */
export function withMaterials(tasks: DraftTask[], sections: CourseSection[], docs: { id: number; name: string }[]): DraftTask[] {
  return tasks.map((t) => {
    const numbers = chaptersIn(t.title, courseChapters(docs));
    const files = numbers.length ? chapterDocs(numbers, docs).found.map((d) => d.name) : [];
    if (numbers.length > 1) return { ...t, material: files.includes(t.material) || !files.length ? t.material : files[0] };
    return { ...t, material: materialFor(t, sections, files) || (docs.length === 1 ? docs[0].name : '') }; // a course with one document has nothing to choose
  });
}

/** The chapters a milestone names, with their files; only those the course has documents for. */
export function milestoneChapters(milestone: string, docs: { id: number; name: string }[]): CoverChapter[] {
  const available = courseChapters(docs);
  return chaptersIn(milestone, available)
    .filter((n) => available.includes(n))
    .map((n) => ({ chapter: n, files: chapterDocs([n], docs).found.map((d) => d.name) }));
}

/** "Cột mốc ôn chương 1, 2, 3" without a task on chapter 1: says which of the chapters no task covers. */
export function missingChapters(wanted: number[], tasks: DraftTask[], sections: CourseSection[], docs: { id: number; name: string }[]): string[] {
  const available = courseChapters(docs);
  const covered = new Set<number>();
  for (const t of tasks) {
    const files = [t.material, ...subjectsOf({ title: withoutChapters(t.title), material: t.material }, sections).map((s) => s.doc)].filter(Boolean);
    for (const n of [...chaptersIn(t.title, available), ...courseChapters(files.map((name) => ({ name })))]) covered.add(n);
  }
  const left = wanted.filter((n) => !covered.has(n));
  return left.length ? [`Cột mốc có chương ${wanted.join(', ')} nhưng chưa có nhiệm vụ nào cho chương ${left.join(', ')}`] : [];
}
