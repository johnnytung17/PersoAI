import { addDays } from '../common/dates';

/**
 * Spaced review of wrong answers: 1 day after the mistake, then 3, 7 and 16 days after each right answer.
 * A wrong answer starts again from the first step; four right answers in a row finish the card. Pure, no database.
 */
export const INTERVALS = [1, 3, 7, 16];

export type Card = { step: number; due: string; lapses: number; done: boolean };

/** The card after one answer. null in and null out: a question answered right the first time needs no review. */
export function nextCard(card: Card | null, correct: boolean, day: string): Card | null {
  if (!correct) return { step: 0, due: addDays(day, INTERVALS[0]), lapses: (card?.lapses ?? 0) + 1, done: false };
  if (!card || card.done || card.due > day) return card; // answering before the due day proves nothing about remembering
  const step = card.step + 1;
  return step >= INTERVALS.length ? { ...card, step, done: true } : { ...card, step, due: addDays(day, INTERVALS[step]) };
}

/** SQL exercises due for review (`$1` user, `$2` day): shared by the practice list, the coach, the bell and the study page. */
export const DUE_EXERCISES = `FROM exercise_review r JOIN exercise e ON e.id = r.exercise_id
  WHERE r.user_id = $1 AND NOT r.done AND r.due_on <= $2 AND e.status = 'active' AND e.kind IN ('sql_select', 'sql_dml')`;
export const MAX_SQL_REVIEWS = 5;
