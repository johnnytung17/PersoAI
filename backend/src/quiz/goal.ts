import { MAX_TASK_QUESTIONS, namedCount } from './chapters';

/** A score the task asks for, e.g. "Làm đúng ≥ 16/20 câu trắc nghiệm". */
export type QuizGoal = { need: number; total: number };

/**
 * Read from the task's done criterion, only when the task is about a multiple-choice quiz: "4/5 câu SQL" or "3/4 bài"
 * are not something the end-of-session quiz can check. At most MAX_TASK_QUESTIONS, the largest quiz there is.
 */
export function quizGoal(task: { title: string; output: string; criterion: string }): QuizGoal | null {
  const text = `${task.title} ${task.output} ${task.criterion}`.normalize('NFC');
  if (!/trắc nghiệm|quiz|thi thử|đề ôn|mock (exam|test)|practice (exam|test)/i.test(text)) return null;
  const m = /(\d+)\s*\/\s*(\d+)(?!\d)\s*(câu|questions?\b)?/i.exec(task.criterion.normalize('NFC'));
  if (!m) return null;
  // Without a unit ("đạt 24/30") it is this quiz's score only when the task names that many questions.
  if (!m[3] && namedCount(task) !== Number(m[2])) return null;
  const need = Number(m[1]);
  const total = Number(m[2]);
  return need >= 1 && need <= total && total <= MAX_TASK_QUESTIONS ? { need, total } : null;
}
