-- PersoAI — PostgreSQL schema: 30 tables of SDD v0.4 §6 and Class diagram v0.4 (13 core tables at the top, 17 additional tables at the end of the file).
-- Safe to run repeatedly: only creates missing tables.

CREATE TABLE IF NOT EXISTS app_user (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name  TEXT NOT NULL,
  class_name    TEXT,
  consent_at    TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS profile_version (
  id           SERIAL PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  version      INT  NOT NULL,
  data         JSONB NOT NULL,          -- {key: value|null}
  origins      JSONB NOT NULL,          -- {key: "typed"|"extracted"|"confirmed"}
  source_text  TEXT,
  confirmed_at TIMESTAMPTZ,
  UNIQUE (user_id, version)
);

CREATE TABLE IF NOT EXISTS busy_slot (
  id       SERIAL PRIMARY KEY,
  user_id  TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  weekday  INT  NOT NULL CHECK (weekday BETWEEN 1 AND 7),   -- 1 = Monday … 7 = Sunday
  label    TEXT NOT NULL,
  all_day  BOOLEAN NOT NULL DEFAULT FALSE,
  start_at TIME,
  end_at   TIME
);

CREATE TABLE IF NOT EXISTS course (
  id     TEXT PRIMARY KEY,
  code   TEXT NOT NULL,
  name   TEXT NOT NULL,
  topics TEXT[] NOT NULL DEFAULT '{}'
);
-- owner_id NULL = built-in course (seeded, has a corpus); a value = a course the student added for themselves (visible only to them).
ALTER TABLE course ADD COLUMN IF NOT EXISTS owner_id TEXT REFERENCES app_user(id) ON DELETE CASCADE;
-- Every code is 2-4 letters + 3-4 digits (src/data/course-code.ts). Rewrites older codes once; matching rows are left alone.
UPDATE course SET code = 'CSDL101' WHERE id = 'csdl' AND code = 'CSDL';
UPDATE course c SET code = old.letters || (100 + old.rn)
  FROM (SELECT id, letters, ROW_NUMBER() OVER (PARTITION BY owner_id, letters ORDER BY id) AS rn
          FROM (SELECT id, owner_id,
                       CASE WHEN length(regexp_replace(code, '[^A-Z]', '', 'g')) >= 2
                            THEN left(regexp_replace(code, '[^A-Z]', '', 'g'), 4) ELSE 'MON' END AS letters
                  FROM course WHERE owner_id IS NOT NULL AND code !~ '^[A-Z]{2,4}[0-9]{3,4}$') bad) old
 WHERE c.id = old.id;

CREATE TABLE IF NOT EXISTS goal (
  id        SERIAL PRIMARY KEY,
  user_id   TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES course(id),
  output    TEXT NOT NULL,
  deadline  DATE NOT NULL,
  priority  TEXT NOT NULL CHECK (priority IN ('high', 'medium', 'low')),
  status    TEXT NOT NULL DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS document (
  id         SERIAL PRIMARY KEY,
  owner_id   TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  course_id  TEXT NOT NULL REFERENCES course(id),
  name       TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('course', 'reference', 'own_work')),
  version    INT  NOT NULL DEFAULT 1,
  sha256     TEXT,
  pages      INT,
  status     TEXT NOT NULL CHECK (status IN ('processing', 'indexed', 'failed')),
  error      TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chunk (
  id          SERIAL PRIMARY KEY,
  document_id INT  NOT NULL REFERENCES document(id) ON DELETE CASCADE,
  ordinal     INT  NOT NULL,
  tokens      INT,
  page        TEXT,
  section     TEXT,
  text        TEXT NOT NULL,
  vector_id   INT
);

CREATE TABLE IF NOT EXISTS plan (
  id                 SERIAL PRIMARY KEY,
  goal_id            INT  NOT NULL REFERENCES goal(id) ON DELETE CASCADE,
  version            INT  NOT NULL,
  profile_version_id INT  REFERENCES profile_version(id),
  parent_id          INT  REFERENCES plan(id),
  status             TEXT NOT NULL CHECK (status IN ('draft', 'active', 'superseded', 'discarded')),
  week_start         DATE NOT NULL,
  budget_minutes     INT  NOT NULL,
  note               TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS task (
  id             SERIAL PRIMARY KEY,
  plan_id        INT  NOT NULL REFERENCES plan(id) ON DELETE CASCADE,
  date           DATE NOT NULL,
  start_time     TIME,
  minutes        INT  NOT NULL CHECK (minutes >= 0),
  title          TEXT NOT NULL,
  output         TEXT NOT NULL,
  done_criterion TEXT NOT NULL,
  material       TEXT,
  status         TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'in_progress', 'done', 'skipped'))
  -- "overdue" is not stored: computed at read time based on the Asia/Ho_Chi_Minh date
);

CREATE TABLE IF NOT EXISTS study_log (
  id      SERIAL PRIMARY KEY,
  task_id INT  NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  date    DATE NOT NULL,
  minutes INT  NOT NULL CHECK (minutes BETWEEN 0 AND 600),
  status  TEXT NOT NULL CHECK (status IN ('in_progress', 'done', 'skipped')),
  note    TEXT
);

CREATE TABLE IF NOT EXISTS interaction (
  id              SERIAL PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  task_id         INT  REFERENCES task(id) ON DELETE SET NULL,
  question        TEXT NOT NULL,
  answer          TEXT NOT NULL,
  cited_chunk_ids TEXT[] NOT NULL DEFAULT '{}',
  config          JSONB NOT NULL,
  latency_ms      REAL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS report (
  id         SERIAL PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  course_id  TEXT NOT NULL REFERENCES course(id),
  period_start DATE NOT NULL,
  period_end   DATE NOT NULL,
  plan_id    INT  REFERENCES plan(id),
  snapshot   JSONB,
  narrative  TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, course_id, period_start)
);

CREATE TABLE IF NOT EXISTS suggestion (
  id           SERIAL PRIMARY KEY,
  report_id    INT  NOT NULL REFERENCES report(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  reason       TEXT NOT NULL,
  evidence_ids TEXT[] NOT NULL,
  diff         JSONB NOT NULL,          -- {from, to}
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
  new_plan_id  INT  REFERENCES plan(id)
);

/* ====================================================================
   Phần bổ sung cho đủ 30 bảng (SDD v0.4 §6, Class diagram 2.1).
   Chạy lặp lại an toàn: chỉ tạo bảng/cột còn thiếu.
   ==================================================================== */

-- Course topics (Topic): owner_id NULL = built-in topic (seeded), a value = confirmed by the user
CREATE TABLE IF NOT EXISTS topic (
  id               SERIAL PRIMARY KEY,
  course_id        TEXT NOT NULL REFERENCES course(id) ON DELETE CASCADE,
  owner_id         TEXT REFERENCES app_user(id) ON DELETE CASCADE,
  name             TEXT NOT NULL,
  prerequisite_ids INT[] NOT NULL DEFAULT '{}',
  source           TEXT NOT NULL DEFAULT 'seeded' CHECK (source IN ('seeded', 'confirmed'))
);

-- Extra columns for existing tables
ALTER TABLE goal       ADD COLUMN IF NOT EXISTS horizon  TEXT CHECK (horizon IN ('short', 'semester'));   -- short = 1–4 weeks, semester = 5–20 weeks
ALTER TABLE goal       ADD COLUMN IF NOT EXISTS share_pct INT CHECK (share_pct BETWEEN 0 AND 100);
ALTER TABLE document   ADD COLUMN IF NOT EXISTS usage    TEXT NOT NULL DEFAULT 'used' CHECK (usage IN ('used', 'to_use'));
ALTER TABLE task       ADD COLUMN IF NOT EXISTS topic_id INT REFERENCES topic(id);
ALTER TABLE study_log  ADD COLUMN IF NOT EXISTS output_submitted BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE report     ADD COLUMN IF NOT EXISTS version  INT NOT NULL DEFAULT 1;

-- Roadmap and milestones
CREATE TABLE IF NOT EXISTS direction_session (
  id           SERIAL PRIMARY KEY,
  goal_id      INT  NOT NULL REFERENCES goal(id) ON DELETE CASCADE,
  questions    JSONB NOT NULL DEFAULT '[]',     -- ≤ 3 clarifying questions
  options      JSONB NOT NULL DEFAULT '[]',     -- 2–3 directions, flagged for feasibility
  chosen_index INT,                             -- NULL → no roadmap
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS roadmap (
  id                 SERIAL PRIMARY KEY,
  goal_id            INT  NOT NULL REFERENCES goal(id) ON DELETE CASCADE,
  direction_id       INT  REFERENCES direction_session(id),
  profile_version_id INT  REFERENCES profile_version(id),
  version            INT  NOT NULL,
  status             TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'superseded', 'discarded')),
  start_date         DATE NOT NULL,
  end_date           DATE NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (goal_id, version)
);
-- One active roadmap per goal
CREATE UNIQUE INDEX IF NOT EXISTS roadmap_one_active ON roadmap (goal_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS milestone (
  id             SERIAL PRIMARY KEY,
  roadmap_id     INT  NOT NULL REFERENCES roadmap(id) ON DELETE CASCADE,
  week_index     INT  NOT NULL CHECK (week_index >= 1),
  week_start     DATE NOT NULL,
  topic_ids      INT[] NOT NULL DEFAULT '{}',
  target_minutes INT  NOT NULL CHECK (target_minutes > 0),
  output         TEXT NOT NULL,
  verify_method  TEXT,                          -- R1: verification method
  status         TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'done', 'behind')),
  UNIQUE (roadmap_id, week_index)
);

-- Milestone topic as text: courses the student adds have no rows in the topic table, so topic_ids alone cannot name the week's topic.
ALTER TABLE milestone ADD COLUMN IF NOT EXISTS topic TEXT;
-- Which of the proposed directions (0-based index into direction_session.options) a roadmap was drafted from.
ALTER TABLE roadmap ADD COLUMN IF NOT EXISTS direction_index INT;
-- Deleting a user cascades to both profile_version and goal → roadmap/plan; without a delete rule the profile branch
-- can run first and the delete fails. The profile link is history only, so it is cleared instead.
ALTER TABLE roadmap DROP CONSTRAINT IF EXISTS roadmap_profile_version_id_fkey;
ALTER TABLE roadmap ADD CONSTRAINT roadmap_profile_version_id_fkey FOREIGN KEY (profile_version_id) REFERENCES profile_version(id) ON DELETE SET NULL;
ALTER TABLE plan DROP CONSTRAINT IF EXISTS plan_profile_version_id_fkey;
ALTER TABLE plan ADD CONSTRAINT plan_profile_version_id_fkey FOREIGN KEY (profile_version_id) REFERENCES profile_version(id) ON DELETE SET NULL;

-- A weekly report stays readable from its own snapshot after the goal (and so its plans) is deleted: the link is cleared.
ALTER TABLE report DROP CONSTRAINT IF EXISTS report_plan_id_fkey;
ALTER TABLE report ADD CONSTRAINT report_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES plan(id) ON DELETE SET NULL;
ALTER TABLE suggestion DROP CONSTRAINT IF EXISTS suggestion_new_plan_id_fkey;
ALTER TABLE suggestion ADD CONSTRAINT suggestion_new_plan_id_fkey FOREIGN KEY (new_plan_id) REFERENCES plan(id) ON DELETE SET NULL;

-- One row per roadmap/plan check (measures RQ3)
CREATE TABLE IF NOT EXISTS plan_validation_run (
  id         SERIAL PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  roadmap_id INT  REFERENCES roadmap(id) ON DELETE CASCADE,
  plan_id    INT  REFERENCES plan(id) ON DELETE CASCADE,
  draft_kind TEXT NOT NULL CHECK (draft_kind IN ('roadmap', 'plan')),
  attempt    INT  NOT NULL CHECK (attempt BETWEEN 0 AND 3),
  results    JSONB NOT NULL,
  passed     BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Suggestions linked to a plan or roadmap; suggestions can expire
ALTER TABLE suggestion ADD COLUMN IF NOT EXISTS target TEXT NOT NULL DEFAULT 'plan' CHECK (target IN ('plan', 'roadmap'));
ALTER TABLE suggestion ADD COLUMN IF NOT EXISTS base_version_id INT;     -- id of the original plan/roadmap (by target)
ALTER TABLE suggestion ADD COLUMN IF NOT EXISTS decision_reason TEXT;
ALTER TABLE suggestion DROP CONSTRAINT IF EXISTS suggestion_status_check;
ALTER TABLE suggestion ADD CONSTRAINT suggestion_status_check CHECK (status IN ('pending', 'accepted', 'rejected', 'expired'));

-- Documents linked to tasks
CREATE TABLE IF NOT EXISTS task_document (
  task_id     INT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  document_id INT NOT NULL REFERENCES document(id) ON DELETE CASCADE,
  section     TEXT,
  PRIMARY KEY (task_id, document_id)
);

-- Study chat
CREATE TABLE IF NOT EXISTS chat_thread (
  id           SERIAL PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  course_id    TEXT REFERENCES course(id),
  page_context JSONB,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE interaction ADD COLUMN IF NOT EXISTS thread_id  INT REFERENCES chat_thread(id) ON DELETE SET NULL;
ALTER TABLE interaction ADD COLUMN IF NOT EXISTS mode       TEXT NOT NULL DEFAULT 'rag' CHECK (mode IN ('rag', 'agent', 'fallback', 'web'));
ALTER TABLE interaction ADD COLUMN IF NOT EXISTS word_count INT;
ALTER TABLE interaction ADD COLUMN IF NOT EXISTS style_ok   BOOLEAN;

CREATE TABLE IF NOT EXISTS tool_call (
  id             SERIAL PRIMARY KEY,
  interaction_id INT  NOT NULL REFERENCES interaction(id) ON DELETE CASCADE,
  call_index     INT  NOT NULL CHECK (call_index BETWEEN 1 AND 3),
  tool           TEXT NOT NULL,                 -- view_plan, read_report_snapshot, propose_plan_change…
  args           JSONB,
  result_summary TEXT,
  error          TEXT,
  UNIQUE (interaction_id, call_index)
);

CREATE TABLE IF NOT EXISTS web_search_log (
  id             SERIAL PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  interaction_id INT  REFERENCES interaction(id) ON DELETE SET NULL,
  query_text     TEXT NOT NULL,                 -- question text only
  provider       TEXT,
  result_urls    TEXT[] NOT NULL DEFAULT '{}',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS llm_call_log (
  id         SERIAL PRIMARY KEY,
  user_id    TEXT REFERENCES app_user(id) ON DELETE SET NULL,
  purpose    TEXT NOT NULL,
  model      TEXT,
  tokens_in  INT,
  tokens_out INT,
  cost_usd   NUMERIC(10, 6),
  cache_hit  BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Multiple-choice practice
CREATE TABLE IF NOT EXISTS quiz_item (
  id          SERIAL PRIMARY KEY,
  user_id     TEXT REFERENCES app_user(id) ON DELETE CASCADE,   -- NULL = approved question shared by all users
  course_id   TEXT REFERENCES course(id),
  chunk_id    INT  REFERENCES chunk(id) ON DELETE SET NULL,
  topic_id    INT  REFERENCES topic(id),
  origin      TEXT NOT NULL DEFAULT 'generated' CHECK (origin IN ('generated', 'reviewed')),
  stem        TEXT NOT NULL,
  options     JSONB NOT NULL,                   -- exactly 4 options
  key         INT  NOT NULL CHECK (key BETWEEN 0 AND 3),
  hint        TEXT,
  why_correct TEXT,
  why_wrong   JSONB,                            -- 3 explanations for the wrong options
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'flagged', 'retired')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS quiz_session (
  id            SERIAL PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  task_id       INT  NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('end_of_session', 'retest')),
  planned_items INT  NOT NULL CHECK (planned_items BETWEEN 1 AND 10),
  started_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at   TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS quiz_attempt (
  id         SERIAL PRIMARY KEY,
  session_id INT  NOT NULL REFERENCES quiz_session(id) ON DELETE CASCADE,
  item_id    INT  NOT NULL REFERENCES quiz_item(id) ON DELETE CASCADE,
  choice     INT  NOT NULL CHECK (choice BETWEEN 0 AND 3),
  correct    BOOLEAN NOT NULL,
  hint_used  BOOLEAN NOT NULL DEFAULT FALSE,
  seconds    INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- First answer the student locked in for a question on a given day (Vietnam time). The answer key and explanations
-- reach the browser only through /quiz/check, after this row exists, and /quiz/finish grades this choice, so asking
-- for feedback and then sending a different answer does not change the result.
CREATE TABLE IF NOT EXISTS quiz_check (
  user_id    TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  item_id    INT  NOT NULL REFERENCES quiz_item(id) ON DELETE CASCADE,
  day        DATE NOT NULL,
  choice     INT  NOT NULL CHECK (choice BETWEEN 0 AND 3),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, item_id, day)
);

-- SQL practice / text submissions (v0.3)
CREATE TABLE IF NOT EXISTS exercise (
  id            SERIAL PRIMARY KEY,
  course_id     TEXT NOT NULL REFERENCES course(id),
  topic_id      INT  REFERENCES topic(id),
  parent_id     INT  REFERENCES exercise(id),   -- variant generated from a standard exercise
  owner_id      TEXT REFERENCES app_user(id) ON DELETE CASCADE,   -- NULL = shared standard exercise
  kind          TEXT NOT NULL CHECK (kind IN ('sql_select', 'sql_dml', 'submission')),
  level         TEXT,
  prompt        TEXT NOT NULL,
  reference_sql TEXT,
  check_sql     TEXT,                           -- DML exercise: SELECT on the target table
  order_matters BOOLEAN NOT NULL DEFAULT FALSE,
  hint_concept  TEXT,                           -- level-2 hint
  criteria      JSONB,                          -- submission: 2–4 criteria
  origin        TEXT NOT NULL DEFAULT 'authored' CHECK (origin IN ('authored', 'generated')),
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'rejected', 'retired')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS task_exercise (
  task_id     INT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  exercise_id INT NOT NULL REFERENCES exercise(id) ON DELETE CASCADE,
  position    INT NOT NULL CHECK (position BETWEEN 1 AND 5),
  PRIMARY KEY (task_id, exercise_id)
);

CREATE TABLE IF NOT EXISTS exercise_attempt (
  id          SERIAL PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  task_id     INT  REFERENCES task(id) ON DELETE CASCADE,   -- NULL = practised without a task
  exercise_id INT  NOT NULL REFERENCES exercise(id) ON DELETE CASCADE,
  action      TEXT NOT NULL CHECK (action IN ('run', 'submit')),
  content     TEXT NOT NULL,
  passed      BOOLEAN,
  diff        JSONB,
  hint_level  INT  NOT NULL DEFAULT 0 CHECK (hint_level BETWEEN 0 AND 3),
  ms          INT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Redo queue (quiz or practice exercise)
CREATE TABLE IF NOT EXISTS retest_item (
  id                        SERIAL PRIMARY KEY,
  user_id                   TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  course_id                 TEXT NOT NULL REFERENCES course(id),
  kind                      TEXT NOT NULL CHECK (kind IN ('quiz', 'exercise')),
  quiz_item_id              INT  REFERENCES quiz_item(id) ON DELETE CASCADE,
  exercise_id               INT  REFERENCES exercise(id) ON DELETE CASCADE,
  first_quiz_attempt_id     INT  REFERENCES quiz_attempt(id) ON DELETE SET NULL,       -- first wrong attempt
  first_exercise_attempt_id INT  REFERENCES exercise_attempt(id) ON DELETE SET NULL,
  wrong_count               INT  NOT NULL DEFAULT 0 CHECK (wrong_count BETWEEN 0 AND 3),
  status                    TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'cleared', 'escalated')),
  skip_reason               TEXT,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((kind = 'quiz' AND quiz_item_id IS NOT NULL) OR (kind = 'exercise' AND exercise_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS retest_pending ON retest_item (user_id, course_id, created_at) WHERE status = 'pending';

-- Standard SQL exercises are loaded from tests/fixtures/sql-exercises.json by their stable code (L5).
ALTER TABLE exercise ADD COLUMN IF NOT EXISTS code TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS exercise_code_uq ON exercise (code);
-- A task that asks for 8 exercises gets 8 (MAX_TASK_EXERCISES in practice/skills.ts).
ALTER TABLE task_exercise DROP CONSTRAINT IF EXISTS task_exercise_position_check;
ALTER TABLE task_exercise ADD CONSTRAINT task_exercise_position_check CHECK (position BETWEEN 1 AND 15);

/* ====================================================================
   Advisor requests (09/12/2026): mentor accounts, reminders, make-up tasks.
   Safe to run repeatedly.
   ==================================================================== */

-- Role of an account: a mentor only reads the progress of students who accepted the link.
ALTER TABLE app_user ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'mentor'));
-- Email reminders are opt-in (in-app notifications are always on).
ALTER TABLE app_user ADD COLUMN IF NOT EXISTS email_reminders BOOLEAN NOT NULL DEFAULT FALSE;
-- Avatar chosen by the user: NULL = first letter of the name, or color:… / icon:…:… / data:image/… (backend/src/auth/avatar.ts).
ALTER TABLE app_user ADD COLUMN IF NOT EXISTS avatar TEXT;

-- Mentor ↔ student link. The mentor asks by email, the student accepts; either side can end it.
CREATE TABLE IF NOT EXISTS mentor_link (
  id         SERIAL PRIMARY KEY,
  mentor_id  TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'revoked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at TIMESTAMPTZ,
  UNIQUE (mentor_id, student_id),
  CHECK (mentor_id <> student_id)
);

-- In-app notifications. dedupe_key stops the same reminder from being created twice (e.g. "overdue:2026-12-09").
CREATE TABLE IF NOT EXISTS notification (
  id         SERIAL PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('today', 'overdue', 'inactive', 'mentor_nudge', 'mentor_request', 'makeup')),
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  task_id    INT  REFERENCES task(id) ON DELETE SET NULL,
  sender_id  TEXT REFERENCES app_user(id) ON DELETE SET NULL,
  dedupe_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at    TIMESTAMPTZ,
  UNIQUE (user_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS notification_unread ON notification (user_id, created_at DESC) WHERE read_at IS NULL;

-- Outgoing emails. Without SMTP settings the backend only writes here and logs (simulated mail for the demo).
CREATE TABLE IF NOT EXISTS email_outbox (
  id              SERIAL PRIMARY KEY,
  user_id         TEXT REFERENCES app_user(id) ON DELETE CASCADE,
  notification_id INT  REFERENCES notification(id) ON DELETE SET NULL,
  to_email        TEXT NOT NULL,
  subject         TEXT NOT NULL,
  body            TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'simulated' CHECK (status IN ('simulated', 'sent', 'failed')),
  error           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Missed task: why it was missed, and the make-up task created for it.
ALTER TABLE task ADD COLUMN IF NOT EXISTS miss_reason TEXT CHECK (miss_reason IN ('no_access', 'busy', 'sick', 'forgot', 'other'));
ALTER TABLE task ADD COLUMN IF NOT EXISTS miss_note   TEXT;
ALTER TABLE task ADD COLUMN IF NOT EXISTS makeup_of   INT REFERENCES task(id) ON DELETE SET NULL;

-- Weekly report versions (RPT-04): generating again adds a new version (column `version` above); an earlier snapshot is never overwritten.
ALTER TABLE report DROP CONSTRAINT IF EXISTS report_user_id_course_id_period_start_key;
CREATE UNIQUE INDEX IF NOT EXISTS report_version_uq ON report (user_id, course_id, period_start, version);
ALTER TABLE report ADD COLUMN IF NOT EXISTS model TEXT;   -- LLM that wrote the narrative; NULL = no LLM call (no data, or template)

-- Soft block (SES-07): the student may skip today's redo with a reason; the item stays pending and blocks again tomorrow.
ALTER TABLE retest_item ADD COLUMN IF NOT EXISTS skipped_on DATE;

-- owner_id NULL = a built-in document shared by every account of its course, synced from ai-service's base corpus (src/data/shared-docs.service.ts).
ALTER TABLE document ALTER COLUMN owner_id DROP NOT NULL;

-- A student joined a built-in course (named it in the survey or added it by name, see src/data/course-match.ts).
-- A built-in course is shown only to students who joined it or have a goal or a document in it.
CREATE TABLE IF NOT EXISTS course_enrollment (
  user_id    TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  course_id  TEXT NOT NULL REFERENCES course(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, course_id)
);

/* ====================================================================
   Practice from the student's documents (20/12/2026). Safe to run repeatedly.
   ==================================================================== */

-- Topics found by the LLM in a student's document (source 'generated', owner_id = the student), and where each topic is taught.
ALTER TABLE topic DROP CONSTRAINT IF EXISTS topic_source_check;
ALTER TABLE topic ADD CONSTRAINT topic_source_check CHECK (source IN ('seeded', 'confirmed', 'generated'));
CREATE TABLE IF NOT EXISTS topic_source (
  user_id     TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  topic_id    INT  NOT NULL REFERENCES topic(id) ON DELETE CASCADE,
  document_id INT  NOT NULL REFERENCES document(id) ON DELETE CASCADE,
  chunk_ids   TEXT[] NOT NULL,                  -- chunk ids of ai-service's index
  PRIMARY KEY (user_id, topic_id, document_id)
);

-- Where a generated question comes from: {documentId, doc, pages, page, quote}; quote is copied word for word from the document.
ALTER TABLE quiz_item ADD COLUMN IF NOT EXISTS source JSONB;
-- Deleting an account removes its topics and its questions in one statement, whichever goes first.
ALTER TABLE quiz_item DROP CONSTRAINT IF EXISTS quiz_item_topic_id_fkey;
ALTER TABLE quiz_item ADD CONSTRAINT quiz_item_topic_id_fkey FOREIGN KEY (topic_id) REFERENCES topic(id) ON DELETE SET NULL;

-- Questions uploaded by the student (origin 'provided', user_id set) and quizzes of up to 20 questions.
ALTER TABLE quiz_item DROP CONSTRAINT IF EXISTS quiz_item_origin_check;
ALTER TABLE quiz_item ADD CONSTRAINT quiz_item_origin_check CHECK (origin IN ('generated', 'reviewed', 'provided'));
ALTER TABLE quiz_session DROP CONSTRAINT IF EXISTS quiz_session_planned_items_check;
ALTER TABLE quiz_session ADD CONSTRAINT quiz_session_planned_items_check CHECK (planned_items BETWEEN 1 AND 40);

-- 'practice' = a quiz taken on the Practice page, not tied to a task.
ALTER TABLE quiz_session ALTER COLUMN task_id DROP NOT NULL;
ALTER TABLE quiz_session DROP CONSTRAINT IF EXISTS quiz_session_kind_check;
ALTER TABLE quiz_session ADD CONSTRAINT quiz_session_kind_check CHECK (kind IN ('end_of_session', 'retest', 'practice') AND (kind = 'practice' OR task_id IS NOT NULL));

-- FALSE = a wrong answer from free practice: listed for redo, but it does not block the next study session.
ALTER TABLE retest_item ADD COLUMN IF NOT EXISTS blocks BOOLEAN NOT NULL DEFAULT TRUE;

/* ====================================================================
   Personal schedule, spaced review and skills (20/12/2026). Safe to run repeatedly.
   ==================================================================== */

-- Hours of the week the student can study, drawn on the Schedule page. No row = not set (07:00–22:30 minus busy hours is used).
CREATE TABLE IF NOT EXISTS free_slot (
  id       SERIAL PRIMARY KEY,
  user_id  TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  weekday  INT  NOT NULL CHECK (weekday BETWEEN 1 AND 7),   -- 1 = Monday … 7 = Sunday
  start_at TIME NOT NULL,
  end_at   TIME NOT NULL,
  CHECK (end_at > start_at)
);
CREATE INDEX IF NOT EXISTS free_slot_user ON free_slot (user_id);

-- Spaced review of a question once answered wrong: due 1 day after the mistake, then 3, 7, 16 days after each right answer.
CREATE TABLE IF NOT EXISTS review_card (
  user_id   TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  item_id   INT  NOT NULL REFERENCES quiz_item(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES course(id) ON DELETE CASCADE,
  step      INT  NOT NULL DEFAULT 0 CHECK (step BETWEEN 0 AND 4),
  due_on    DATE NOT NULL,
  lapses    INT  NOT NULL DEFAULT 1,
  last_on   DATE,
  done      BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (user_id, item_id)
);
CREATE INDEX IF NOT EXISTS review_due ON review_card (user_id, due_on) WHERE NOT done;
-- Wrong answers still open from before this table existed.
INSERT INTO review_card (user_id, item_id, course_id, due_on, lapses)
SELECT DISTINCT ON (user_id, quiz_item_id) user_id, quiz_item_id, course_id, (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date + 1, GREATEST(wrong_count, 1)
  FROM retest_item WHERE kind = 'quiz' AND status IN ('pending', 'escalated') ORDER BY user_id, quiz_item_id, id DESC
ON CONFLICT DO NOTHING;

-- Thinking skill a question asks for (Bloom, 4 levels); NULL = not labelled (questions written before 20/12).
ALTER TABLE quiz_item ADD COLUMN IF NOT EXISTS skill TEXT CHECK (skill IN ('remember', 'understand', 'apply', 'analyze'));

-- Reminder for wrong answers due for review.
ALTER TABLE notification DROP CONSTRAINT IF EXISTS notification_kind_check;
ALTER TABLE notification ADD CONSTRAINT notification_kind_check CHECK (kind IN ('today', 'review', 'overdue', 'inactive', 'mentor_nudge', 'mentor_request', 'makeup', 'mentor_message'));

-- Chat between a mentor and a student, one thread per mentor_link (docs/design-mentor-chat.md).
-- Plain text only. The mentor reads while the link is 'accepted'; after 'revoked' only the student keeps the history.
CREATE TABLE IF NOT EXISTS mentor_message (
  id         BIGSERIAL PRIMARY KEY,
  link_id    INT  NOT NULL REFERENCES mentor_link(id) ON DELETE CASCADE,
  sender_id  TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  body       TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  task_id    INT  REFERENCES task(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS mentor_message_thread ON mentor_message (link_id, id DESC);
CREATE INDEX IF NOT EXISTS mentor_message_unread ON mentor_message (link_id) WHERE read_at IS NULL;
-- One optional image per message (JPEG/PNG/WebP, at most 2 MB, content checked by magic bytes in chat/chat-image.ts).
-- The list endpoint never reads these columns; the image is served by its own route that re-checks access.
-- A message needs text or an image.
ALTER TABLE mentor_message ADD COLUMN IF NOT EXISTS image      BYTEA;
ALTER TABLE mentor_message ADD COLUMN IF NOT EXISTS image_type TEXT CHECK (image_type IN ('jpeg', 'png', 'webp'));
ALTER TABLE mentor_message DROP CONSTRAINT IF EXISTS mentor_message_body_check;
ALTER TABLE mentor_message DROP CONSTRAINT IF EXISTS mentor_message_content_check;
ALTER TABLE mentor_message ADD CONSTRAINT mentor_message_content_check
  CHECK (char_length(body) <= 1000 AND (char_length(body) >= 1 OR image IS NOT NULL) AND ((image IS NULL) = (image_type IS NULL)));

-- When the log was written (empty for logs made before this column): the same log twice within a minute is stored once.
ALTER TABLE study_log ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ;
ALTER TABLE study_log ALTER COLUMN created_at SET DEFAULT clock_timestamp();

-- A task copied into a new plan version points at the task it came from, so its progress follows when the version is confirmed.
ALTER TABLE task ADD COLUMN IF NOT EXISTS copied_from INT REFERENCES task(id) ON DELETE SET NULL;

-- Spaced review of SQL exercises: same rules as review_card (quiz/review.ts).
CREATE TABLE IF NOT EXISTS exercise_review (
  user_id     TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  exercise_id INT  NOT NULL REFERENCES exercise(id) ON DELETE CASCADE,
  step        INT  NOT NULL DEFAULT 0 CHECK (step BETWEEN 0 AND 4),
  due_on      DATE NOT NULL,
  lapses      INT  NOT NULL DEFAULT 1,
  last_on     DATE,
  done        BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (user_id, exercise_id)
);
CREATE INDEX IF NOT EXISTS exercise_review_due ON exercise_review (user_id, due_on) WHERE NOT done;
-- Exercises already waiting for a redo before this table existed.
INSERT INTO exercise_review (user_id, exercise_id, due_on)
SELECT DISTINCT ON (user_id, exercise_id) user_id, exercise_id, (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date + 1
  FROM retest_item WHERE kind = 'exercise' AND status = 'pending' ORDER BY user_id, exercise_id, id DESC
ON CONFLICT DO NOTHING;

/* ---- Real email: verified address, one reminder email per day ---- */

-- Reminders are only emailed to an address whose owner typed back a code sent there.
ALTER TABLE app_user ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS email_code (
  user_id    TEXT PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
  code_hash  TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  sent_at    TIMESTAMPTZ,                       -- NULL = last send failed, a new one is allowed at once
  tries      INT  NOT NULL DEFAULT 0,
  day        DATE NOT NULL DEFAULT current_date,
  sends      INT  NOT NULL DEFAULT 1
);
ALTER TABLE email_outbox ADD COLUMN IF NOT EXISTS dedupe_key TEXT;   -- e.g. "daily:2026-12-21"
ALTER TABLE email_outbox ADD COLUMN IF NOT EXISTS attempts INT NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX IF NOT EXISTS email_outbox_dedupe ON email_outbox (user_id, dedupe_key);
ALTER TABLE email_outbox DROP CONSTRAINT IF EXISTS email_outbox_status_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_status_check CHECK (status IN ('simulated', 'queued', 'sent', 'failed'));

/* ---- Buttons in the daily email: one secret link per user and day (the token itself is never stored, only its hash) ---- */
CREATE TABLE IF NOT EXISTS quick_link (
  user_id    TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  day        DATE NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, day)
);

-- Forgotten password: a 6-digit code emailed to the account (hash only), 10 minutes, 5 tries, 5 sends a day.
CREATE TABLE IF NOT EXISTS password_reset (
  user_id    TEXT PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
  code_hash  TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  sent_at    TIMESTAMPTZ,                       -- NULL = last send failed, a new one is allowed at once
  tries      INT  NOT NULL DEFAULT 0,
  day        DATE NOT NULL DEFAULT current_date,
  sends      INT  NOT NULL DEFAULT 1
);

-- Invite-only beta: who may create an account. Only the hash of the link's token is kept (scripts/beta-invite.mjs).
CREATE TABLE IF NOT EXISTS beta_invite (
  email      TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Signup date (weekly report only lists weeks that end on or after it). Existing accounts are backfilled so their old weeks stay visible.
ALTER TABLE app_user ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ;
UPDATE app_user SET created_at = COALESCE(consent_at, '2026-01-01') WHERE created_at IS NULL;
ALTER TABLE app_user ALTER COLUMN created_at SET DEFAULT now();

-- Questions uploaded by the student may have 4 or 5 options (A–E); generated ones always have 4.
ALTER TABLE quiz_item DROP CONSTRAINT IF EXISTS quiz_item_key_check;
ALTER TABLE quiz_item ADD CONSTRAINT quiz_item_key_check CHECK (key BETWEEN 0 AND 4);
ALTER TABLE quiz_attempt DROP CONSTRAINT IF EXISTS quiz_attempt_choice_check;
ALTER TABLE quiz_attempt ADD CONSTRAINT quiz_attempt_choice_check CHECK (choice BETWEEN 0 AND 4);
ALTER TABLE quiz_check DROP CONSTRAINT IF EXISTS quiz_check_choice_check;
ALTER TABLE quiz_check ADD CONSTRAINT quiz_check_choice_check CHECK (choice BETWEEN 0 AND 4);

-- The student changed the text, options or key of an uploaded question: edited_at is when, and the answer locked in that day is
-- emptied (choice NULL) so the question is answered again. The row stays, because it also says that the student studied that day.
ALTER TABLE quiz_check ALTER COLUMN choice DROP NOT NULL;
ALTER TABLE quiz_item ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ;

/* ====================================================================
   Questions placed in the student's documents (24/12/2026). Safe to run repeatedly.
   ==================================================================== */

-- Where an uploaded question belongs in the documents: the topic of the document (the student's own chapter label stays in topic_id)
-- and the passage found by retrieval {documentId, doc, pages, chunk, score}. placed_at = looked for (even when nothing matched).
ALTER TABLE quiz_item ADD COLUMN IF NOT EXISTS doc_topic_id INT REFERENCES topic(id) ON DELETE SET NULL;
ALTER TABLE quiz_item ADD COLUMN IF NOT EXISTS place JSONB;
ALTER TABLE quiz_item ADD COLUMN IF NOT EXISTS placed_at TIMESTAMPTZ;

-- The topics a task is about (found by retrieval over its title and output, inside its material): the end-of-session quiz follows them.
-- Not task.topic_id: that holds one seeded topic, and a student's own topics must disappear with the account without blocking it.
CREATE TABLE IF NOT EXISTS task_topic (
  task_id  INT NOT NULL REFERENCES task(id)  ON DELETE CASCADE,
  topic_id INT NOT NULL REFERENCES topic(id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, topic_id)
);

-- Sessions are signed cookies; these two make them revocable: a row per logged-out session, and a cut-off set by a password reset.
ALTER TABLE app_user ADD COLUMN IF NOT EXISTS sessions_valid_from TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS revoked_session (
  sid        TEXT PRIMARY KEY,
  revoked_at TIMESTAMPTZ NOT NULL
);

-- Display language of the account: 'vi' (subject terms in English) or 'en' (all English).
ALTER TABLE app_user ADD COLUMN IF NOT EXISTS lang TEXT NOT NULL DEFAULT 'vi' CHECK (lang IN ('vi', 'en'));

-- Language of a question written by the AI or approved (VI | EN switch): a session only takes questions of the reader's language;
-- questions the student uploaded are always used, in whatever language they are.
ALTER TABLE quiz_item ADD COLUMN IF NOT EXISTS lang TEXT NOT NULL DEFAULT 'vi' CHECK (lang IN ('vi', 'en'));

-- Display-time translations (VI | EN switch). Stored data is never changed; a row is what one user was shown, kept so it
-- is translated once and can be turned back into the original when the screen sends it back.
CREATE TABLE IF NOT EXISTS translation (
  user_id    TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  lang       TEXT NOT NULL CHECK (lang IN ('vi', 'en')),   -- language of `text`
  source_md5 TEXT NOT NULL,
  source     TEXT NOT NULL,                                -- numbers and names replaced by placeholders
  text       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, lang, source_md5)
);
CREATE INDEX IF NOT EXISTS translation_reverse ON translation (user_id, lang, md5(text));

-- A check can be logged 4 times: the first draft, 2 repairs, then the reduced-scope fallback (plan/plan-draft.ts, roadmap-rules.ts).
ALTER TABLE plan_validation_run DROP CONSTRAINT IF EXISTS plan_validation_run_attempt_check;
ALTER TABLE plan_validation_run ADD CONSTRAINT plan_validation_run_attempt_check CHECK (attempt BETWEEN 0 AND 4);

-- Study budget of one week when the student added minutes for it; other weeks keep the budget of the profile.
CREATE TABLE IF NOT EXISTS week_budget (
  user_id    TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  week_start DATE NOT NULL,
  minutes    INT  NOT NULL CHECK (minutes BETWEEN 30 AND 2400),
  PRIMARY KEY (user_id, week_start)
);

-- Pages of an uploaded scanned PDF whose text was copied by the model (shown to the student so they can check it).
ALTER TABLE document ADD COLUMN IF NOT EXISTS ocr_pages INT;

-- The app's day of the call (DEMO_TODAY aware); created_at stays real time for the 24-hour quotas. NULL = written before 30/12.
ALTER TABLE llm_call_log ADD COLUMN IF NOT EXISTS app_day DATE;
CREATE INDEX IF NOT EXISTS llm_call_log_created ON llm_call_log (created_at); -- the AI limits add up the last 24 hours before every call

-- Programming practice. What a student practises in a course; no row = SQL for the database course, nothing otherwise.
CREATE TABLE IF NOT EXISTS course_practice (
  user_id   TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES course(id) ON DELETE CASCADE,
  language  TEXT NOT NULL CHECK (language IN ('none', 'sql', 'python', 'java', 'cpp')),
  PRIMARY KEY (user_id, course_id)
);

-- Shared bank loaded from tests/fixtures/code-exercises.json; tests = [[stdin, expected stdout], …], the same for every language.
CREATE TABLE IF NOT EXISTS code_exercise (
  id     SERIAL PRIMARY KEY,
  code   TEXT NOT NULL UNIQUE,
  topic  TEXT NOT NULL,
  level  TEXT,
  title  TEXT NOT NULL,
  prompt TEXT NOT NULL,
  hint   TEXT,
  tests  JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS task_code_exercise (
  task_id     INT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  exercise_id INT NOT NULL REFERENCES code_exercise(id) ON DELETE CASCADE,
  position    INT NOT NULL,
  PRIMARY KEY (task_id, exercise_id)
);

CREATE TABLE IF NOT EXISTS code_attempt (
  id          SERIAL PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  task_id     INT REFERENCES task(id) ON DELETE SET NULL,
  exercise_id INT NOT NULL REFERENCES code_exercise(id) ON DELETE CASCADE,
  action      TEXT NOT NULL CHECK (action IN ('run', 'submit')),
  language    TEXT NOT NULL CHECK (language IN ('python', 'java', 'cpp')),
  content     TEXT NOT NULL,
  passed      BOOLEAN,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS code_attempt_user ON code_attempt (user_id, exercise_id);

-- Questions of the course content files (backend/content, loaded by scripts/content-load.mjs), matched by ref when loaded again.
ALTER TABLE quiz_item ADD COLUMN IF NOT EXISTS content_ref TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS quiz_item_content_ref_uq ON quiz_item (content_ref);

-- Questions a student reported as wrong (course content or their own file). They are not asked that student again.
CREATE TABLE IF NOT EXISTS question_report (
  user_id    TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  item_id    INT  NOT NULL REFERENCES quiz_item(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, item_id)
);

-- When the topics of a task were last looked for, so that "nothing found" is not searched again at every opening.
ALTER TABLE task ADD COLUMN IF NOT EXISTS focus_at TIMESTAMPTZ;

-- SQL practised before there is any plan is kept too (01/01/2027).
ALTER TABLE exercise_attempt ALTER COLUMN task_id DROP NOT NULL;

-- The four sample questions of seed.sql had no skill and no place in the slides (02/01/2027). They take the page of a
-- ready-made question on the same subject; the third asks the same thing as ch4-s2-q26, so it is no longer asked.
UPDATE quiz_item q SET skill = COALESCE(q.skill, x.skill), place = COALESCE(q.place, c.place)
  FROM (VALUES ('Mệnh đề nào dùng để lọc kết quả sau khi đã gom nhóm?', 'remember', 'ch4-s2-q27'),
               ('Với LEFT JOIN, dòng của bảng bên trái không có dòng khớp ở bảng bên phải sẽ ra sao?', 'understand', 'ch4-s3-q31'),
               ('Trong thứ tự xử lý của một câu truy vấn, mệnh đề nào chạy ngay sau WHERE?', 'remember', 'ch4-s2-q26'),
               ('Cần đếm sinh viên mỗi lớp và chỉ giữ lớp có từ 30 sinh viên. Điều kiện số lượng viết ở đâu?', 'apply', 'ch4-s2-q27')) AS x(stem, skill, ref)
  LEFT JOIN quiz_item c ON c.content_ref = x.ref
 WHERE q.stem = x.stem AND q.user_id IS NULL AND q.content_ref IS NULL AND (q.skill IS NULL OR (q.place IS NULL AND c.place IS NOT NULL));
UPDATE quiz_item SET status = 'retired'
 WHERE user_id IS NULL AND content_ref IS NULL AND status = 'active' AND stem = 'Trong thứ tự xử lý của một câu truy vấn, mệnh đề nào chạy ngay sau WHERE?'
   AND EXISTS (SELECT 1 FROM quiz_item WHERE content_ref = 'ch4-s2-q26' AND status = 'active');

-- "Continue with Google": the account is found by Google's id (`sub`); one made that way has no password.
ALTER TABLE app_user ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE app_user ADD COLUMN IF NOT EXISTS google_sub TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS app_user_google_sub ON app_user (google_sub);
