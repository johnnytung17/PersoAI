// RQ3 (plan part): 30 fixed weekly-plan scenarios, drafted by the same code the app uses (dist/plan/plan-draft.js),
// with the LLM called through ai-service /llm/json (shared cost cap). Paired design: the first draft of each scenario
// IS the "no validator" condition (PLAN_VALIDATOR=off keeps the first draft unchanged); the validator condition continues
// from that same draft with up to 2 repairs and the code fallback. So the comparison is not blurred by LLM randomness.
//
// Needs ai-service on :5000 and a build (npm run build). Run from backend/:
//   node scripts/rq3-plan.mjs [--limit N]
// Writes experiments/results/rq3-plan-<time>/ (runs.jsonl, summary.json).
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { draftWeek } = require('../dist/plan/plan-draft.js');
const { PlanValidatorService } = require('../dist/plan/plan-validator.service.js');

const { aiKey } = require('../dist/llm/ai-service.js'); // ai-service only answers callers that know the shared key

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PY = (process.env.PY_URL || 'http://localhost:5000').replace(/\/$/, '');
const limit = process.argv.includes('--limit') ? Number(process.argv[process.argv.indexOf('--limit') + 1]) : 0;
const { scenarios: all } = JSON.parse(readFileSync(join(ROOT, 'experiments', 'rq3', 'plan-scenarios.json'), 'utf8'));
const scenarios = limit ? all.slice(0, limit) : all;

const WD = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ Nhật'];
const SHORT = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const iso = (start, i) => new Date(Date.parse(`${start}T00:00:00Z`) + i * 86400_000).toISOString().slice(0, 10);

let cost = 0;
async function callLlm(system, user) {
  const res = await fetch(`${PY}/llm/json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-AI-Key': aiKey() },
    body: JSON.stringify({ task: 'qa', system, user, max_tokens: 3500 }),
    signal: AbortSignal.timeout(120000),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const code = body?.detail?.code;
    if (code === 'budget_exceeded') throw new Error('STOP: chạm trần chi phí LLM');
    // A broken JSON reply counts as an empty draft (all fields missing), like in the app it fails the checks.
    if (code === 'invalid_json') return { tasks: [] };
    throw new Error(`ai-service ${res.status} ${code ?? ''}`);
  }
  cost += body.costUsd ?? 0;
  return body.data;
}

function build(s) {
  const baseDays = WD.map((full, i) => {
    const wd = String(i + 1);
    return {
      key: SHORT[i].toLowerCase(),
      short: SHORT[i],
      full,
      iso: iso(s.weekStart, i),
      rest: s.restDays.includes(i + 1) || undefined,
      busy: (s.busy[wd] ?? []).map((b) => ({ label: b.label, allDay: b.allDay || undefined, start: b.start, end: b.end })),
      tasks: [],
    };
  });
  // The deadline is the exam day: no task on it, as in the app (V6).
  const usable = new Set(baseDays.filter((d, i) => !s.restDays.includes(i + 1) && (!s.deadline || d.iso < s.deadline)).map((d) => d.iso));
  const left = Math.max(0, s.budget - s.otherMinutes);
  const target = Math.min(s.milestone.minutes, left);
  return {
    baseDays,
    usable,
    budget: s.budget,
    deadline: s.deadline,
    docs: s.docs,
    opts: { weekStart: s.weekStart, otherMinutes: s.otherMinutes, ownedDocs: s.docs, milestone: { minutes: s.milestone.minutes, topic: s.milestone.topic }, strictFields: true },
    payload: {
      course: 'csdl',
      goal: { output: `Hoàn thành cột mốc ${s.milestone.topic}`, deadline: s.deadline ?? '2027-01-31' },
      milestone: { week: 1, topic: s.milestone.topic, output: s.milestone.output, check: s.milestone.check },
      targetMinutes: target,
      budgetMinutes: left,
      sessionLengthMin: String(s.sessionLengthMin),
      preferredTimes: s.preferredTimes,
      documents: s.docs,
      days: baseDays
        .filter((d) => usable.has(d.iso))
        .map((d) => ({ date: d.iso, weekday: d.full, busy: d.busy.map((b) => (b.allDay ? { allDay: true } : { start: b.start, end: b.end })) })),
    },
  };
}

const failed = (checks) => checks.filter((c) => !c.ok && !c.skipped);
const blockingFailed = (checks) => checks.filter((c) => c.blocking && !c.ok);
const ruleOf = (c) => c.rule ?? c.id;

const validator = new PlanValidatorService();
const pad = (x) => String(x).padStart(2, '0');
const now = new Date();
const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
const out = join(ROOT, 'experiments', 'results', `rq3-plan-${stamp}`);
mkdirSync(out, { recursive: true });

const rows = [];
for (const s of scenarios) {
  const input = build(s);
  // One run with the validator on; attempt 1 is the shared first draft (= validator off).
  const r = await draftWeek(validator, { ...input, validate: true, callLlm });
  const first = r.attempts[0].checks;
  const final = r.attempts[r.attempts.length - 1].checks;
  const row = {
    id: s.id,
    group: s.group,
    attempts: r.attempts.length,
    kinds: r.attempts.map((a) => a.kind ?? 'llm'),
    off: { blockingViolations: blockingFailed(first).map(ruleOf), warnings: failed(first).filter((c) => !c.blocking).map(ruleOf), pass: blockingFailed(first).length === 0 },
    on: {
      blockingViolations: blockingFailed(final).map(ruleOf),
      warnings: failed(final).filter((c) => !c.blocking).map(ruleOf),
      pass: blockingFailed(final).length === 0,
      passFirst: blockingFailed(first).length === 0,
      fallback: r.attempts.some((a) => a.kind === 'fallback'),
      tasks: r.tasks.length,
      minutes: r.tasks.reduce((n, t) => n + t.minutes, 0),
    },
    checksPerAttempt: r.attempts.map((a) => ({ attempt: a.attempt, kind: a.kind ?? 'llm', failed: failed(a.checks).map((c) => ({ rule: ruleOf(c), blocking: c.blocking, detail: c.detail })) })),
  };
  rows.push(row);
  appendFileSync(join(out, 'runs.jsonl'), JSON.stringify(row) + '\n');
  console.log(`${s.id} ${s.group.padEnd(18)} off: ${row.off.pass ? 'đạt' : 'lỗi ' + row.off.blockingViolations.join(',')} | on: ${row.on.pass ? 'đạt' : 'lỗi ' + row.on.blockingViolations.join(',')} sau ${row.attempts} lần${row.on.fallback ? ' (giảm phạm vi)' : ''}`);
}

const count = (list) => list.reduce((m, k) => ((m[k] = (m[k] ?? 0) + 1), m), {});
const n = rows.length;
const summary = {
  n,
  costUsd: Math.round(cost * 10000) / 10000,
  design: 'Cặp: bản nháp đầu dùng chung cho cả hai điều kiện; "tắt" = giữ bản nháp đầu, "bật" = tối đa 2 lần sửa + giảm phạm vi bằng code.',
  validatorOff: {
    passRate: rows.filter((r) => r.off.pass).length / n,
    scenariosWithViolation: rows.filter((r) => !r.off.pass).length,
    blockingViolations: rows.reduce((s, r) => s + r.off.blockingViolations.length, 0),
    byRule: count(rows.flatMap((r) => r.off.blockingViolations)),
    warningsByRule: count(rows.flatMap((r) => r.off.warnings)),
  },
  validatorOn: {
    passFirstRate: rows.filter((r) => r.on.passFirst).length / n,
    passAfterRepairRate: rows.filter((r) => r.on.pass && !r.on.fallback).length / n,
    passWithFallbackRate: rows.filter((r) => r.on.pass).length / n,
    fallbackUsed: rows.filter((r) => r.on.fallback).length,
    stillFailing: rows.filter((r) => !r.on.pass).length,
    blockingViolations: rows.reduce((s, r) => s + r.on.blockingViolations.length, 0),
    byRule: count(rows.flatMap((r) => r.on.blockingViolations)),
    warningsByRule: count(rows.flatMap((r) => r.on.warnings)),
    meanAttempts: rows.reduce((s, r) => s + r.attempts, 0) / n,
  },
  byGroup: Object.fromEntries(
    [...new Set(rows.map((r) => r.group))].map((g) => {
      const rs = rows.filter((r) => r.group === g);
      return [g, { n: rs.length, offPass: rs.filter((r) => r.off.pass).length, onPass: rs.filter((r) => r.on.pass).length, fallback: rs.filter((r) => r.on.fallback).length }];
    }),
  ),
};
writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 1));
console.log(`\n${out}\n${JSON.stringify(summary, null, 1)}`);
