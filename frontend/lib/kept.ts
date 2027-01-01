// Work kept in this browser until the server has it, or because the server never stores it. Keys start with "persoai." and carry
// the account's email, so two students on one computer do not see each other's; deleting the account clears them.
import type { QuizResult } from "@/components/today/QuizRunner";

function read<T>(key: string): T | null {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
}
function write(key: string, value: unknown) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage blocked or full: nothing is remembered */
  }
}

/** A confirmed plan version gives its tasks new ids: what the browser kept for the task under its newest earlier id moves to the new one. */
export function takeOverTask(email: string, id: string, earlierIds: string[] = []) {
  const keyOf = (task: string) => `persoai.session.${email}.${task}`;
  try {
    const store = window.localStorage;
    if (store.getItem(keyOf(id)) !== null) return;
    const old = earlierIds.map(keyOf).find((k) => store.getItem(k) !== null);
    if (!old) return;
    for (const k of Object.keys(store)) {
      if (k !== old && !k.startsWith(`${old}.`)) continue;
      store.setItem(keyOf(id) + k.slice(old.length), store.getItem(k)!);
      store.removeItem(k);
    }
  } catch {
    /* storage blocked: nothing was kept either */
  }
}

/** A finished practice round the server has not stored yet. `course` is "all" for a review over every course. */
export type PracticeRound = { id: string; course: string; results: QuizResult[] };
const roundsKey = (email: string) => `persoai.practice.${email}`;
export const unsavedRounds = (email: string): PracticeRound[] => read<PracticeRound[]>(roundsKey(email)) ?? [];
export const keepRound = (email: string, round: PracticeRound) => write(roundsKey(email), [...unsavedRounds(email).filter((r) => r.id !== round.id), round]);
export function forgetRound(email: string, id: string) {
  const left = unsavedRounds(email).filter((r) => r.id !== id);
  write(roundsKey(email), left.length ? left : null);
}

/** The draft of a written exercise and the last AI comments on it (the server stores neither). */
const writtenKey = (email: string, ref: string) => `persoai.written.${email}.${ref}`;
export const readWritten = <T,>(email: string, ref: string): T | null => read<T>(writtenKey(email, ref));
export const keepWritten = (email: string, ref: string, entry: unknown) => write(writtenKey(email, ref), entry);

/** SQL and code typed in the Lab, per exercise (and language). Nothing is sent until the student runs it. */
const labKey = (email: string, ref: string) => `persoai.lab.${email}.${ref}`;
export const readLab = (email: string, ref: string): string | null => read<string>(labKey(email, ref));
export const keepLab = (email: string, ref: string, text: string | null) => write(labKey(email, ref), text);

/** Profile fields changed on screen but not saved, with the profile version they were changed from. */
export type ProfileEdits = { version: number; values: Record<string, string> };
const profileKey = (email: string) => `persoai.profile.${email}`;
export const readProfileEdits = (email: string): ProfileEdits | null => read<ProfileEdits>(profileKey(email));
export const keepProfileEdits = (email: string, edits: ProfileEdits | null) => write(profileKey(email), edits);
