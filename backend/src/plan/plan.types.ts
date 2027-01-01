export interface BusySlot {
  label: string;
  allDay?: boolean;
  start?: string;
  end?: string;
}

export interface PlanTaskInput {
  id: string;
  title: string;
  minutes: number;
  time?: string;
  output?: string;
  criterion?: string;
  /** Name of the document the task uses (V7). */
  material?: string | null;
  /** Missed (status 'skipped'): shown, but its minutes are not counted; the make-up task counts instead. */
  missed?: boolean;
  /** Finished: its hour is in the past, so busy time entered later does not clash with it. */
  done?: boolean;
}

export interface PlanDayInput {
  key: string;
  short: string;
  full: string;
  /** "YYYY-MM-DD" of this day; needed for the deadline rule (V6). */
  iso?: string;
  /** Rest day from the profile: no study time (V4). */
  rest?: boolean;
  /** Rest day from the profile that holds tasks the student put there: allowed, but warned about. */
  restDay?: boolean;
  /** Free minutes of the day when the caller knows them; otherwise computed from 07:00–22:30 minus busy slots (V4). */
  capacityMin?: number;
  busy: BusySlot[];
  /** Hours the student can study that day (drawn on the Schedule page); undefined = not set, [] = no study time. */
  free?: { start: string; end: string }[];
  tasks: PlanTaskInput[];
}

export interface RuleCheck {
  id: string;
  /** SDD rule code (V1–V10, R1–R6). */
  rule?: string;
  /** The rule could not run for lack of input; shown as "chưa kiểm tra", never counted as passed. */
  skipped?: boolean;
  ok: boolean;
  blocking: boolean;
  label: string;
  detail?: string;
}

export interface ValidationReport {
  checks: RuleCheck[];
  canConfirm: boolean;
  totalMinutes: number;
}
