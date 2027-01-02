// RQ3 (roadmap part): 30 fixed roadmap scenarios (15 short-term 1–4 weeks, 15 semester 5–20 weeks) drafted by the same
// code the app uses (dist/roadmap/roadmap-rules.js: draftRoadmap, rules R1–R6), LLM through ai-service /llm/json.
// Paired design as in rq3-plan.mjs: the first draft is the "validator off" condition; "on" continues from it with
// ≤ 2 repairs and the code fallback.
//
// Needs ai-service on :5000 and a build (npm run build). Run from backend/:  node scripts/rq3-roadmap.mjs [--limit N]
// Writes experiments/results/rq3-roadmap-<time>/ (runs.jsonl, summary.json).
import { createRequire } from 'node:module';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { draftRoadmap, MAX_WEEKS } = require('../dist/roadmap/roadmap-rules.js');

const { aiKey } = require('../dist/llm/ai-service.js'); // ai-service only answers callers that know the shared key

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PY = (process.env.PY_URL || 'http://localhost:5000').replace(/\/$/, '');
const limit = process.argv.includes('--limit') ? Number(process.argv[process.argv.indexOf('--limit') + 1]) : 0;
const { scenarios: all } = JSON.parse(readFileSync(join(ROOT, 'experiments', 'rq3', 'roadmap-scenarios.json'), 'utf8'));
const scenarios = limit ? all.slice(0, limit) : all;

let cost = 0;
async function callLlm(system, user) {
  const res = await fetch(`${PY}/llm/json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-AI-Key': aiKey() },
    body: JSON.stringify({ task: 'qa', system, user, max_tokens: 4000 }),
    signal: AbortSignal.timeout(180000),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const code = body?.detail?.code;
    if (code === 'budget_exceeded') throw new Error('STOP: chạm trần chi phí LLM');
    if (code === 'invalid_json') return { milestones: [] }; // counted as a failed draft, as in the app
    throw new Error(`ai-service ${res.status} ${code ?? ''}`);
  }
  cost += body.costUsd ?? 0;
  return body.data;
}

// R4 only bites when a milestone topic names a topic of the prerequisite graph (same substring rule as roadmapRules):
// count, for a list of milestones, how many (topic, prerequisite) pairs were actually compared.
const norm = (x) => x.toLowerCase().normalize('NFC').replace(/\s+/g, ' ').trim();
const firstWeek = (ms, name) => ms.findIndex((m) => norm(m.topic).includes(norm(name)));
function r4Pairs(ms, prereq) {
  let pairs = 0;
  for (const [topic, pres] of Object.entries(prereq)) {
    if (firstWeek(ms, topic) < 0) continue;
    for (const p of pres) if (firstWeek(ms, p) >= 0) pairs++;
  }
  return pairs;
}
const days = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400_000);
const blocking = (rules) => rules.filter((r) => !r.ok && !r.warn).map((r) => r.id);
const warnings = (rules) => rules.filter((r) => !r.ok && r.warn).map((r) => r.id);

const pad = (x) => String(x).padStart(2, '0');
const now = new Date();
const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
const out = join(ROOT, 'experiments', 'results', `rq3-roadmap-${stamp}`);
mkdirSync(out, { recursive: true });

const rows = [];
for (const s of scenarios) {
  // Same horizon rule as RoadmapService.context(): calendar weeks from the start Monday to the day before the deadline, capped.
  const weeks = Math.min(MAX_WEEKS, Math.max(1, Math.ceil(days(s.start, s.deadline) / 7)));
  const ctx = { budget: s.budget, weeks, start: s.start, deadline: s.deadline, prereq: s.prereq };
  const userBlock = (problems) =>
    `<data>\n${JSON.stringify({
      course: 'Cơ sở dữ liệu',
      goal: { output: s.goal, deadline: s.deadline, weeks },
      budgetMinutesPerWeek: s.budget,
      student: s.student,
      documents: s.documents,
      direction: { name: s.direction.name, focus: s.direction.focus, perWeekMinutes: s.direction.perWeek },
      weeks,
      maxMinutes: s.budget,
      ...(problems.length ? { problems } : {}),
    })}\n</data>`;
  let firstDraft = null;
  const logged = async (system, user) => {
    const data = await callLlm(system, user);
    if (firstDraft === null) firstDraft = data;
    return data;
  };
  const r = await draftRoadmap({ ctx, validate: true, userBlock, callLlm: logged });
  const firstMs = (Array.isArray(firstDraft?.milestones) ? firstDraft.milestones : []).map((m) => ({ topic: String(m?.topic ?? ''), minutes: Number(m?.minutes) || 0 }));
  const first = r.attempts[0].rules;
  const row = {
    id: s.id,
    horizon: s.horizon,
    note: s.note,
    weeks,
    attempts: r.attempts.length,
    off: { blocking: blocking(first), warnings: warnings(first), pass: blocking(first).length === 0, r4Pairs: r4Pairs(firstMs, s.prereq), milestones: firstMs },
    on: { blocking: blocking(r.rules), warnings: warnings(r.rules), pass: blocking(r.rules).length === 0, passFirst: blocking(first).length === 0, fallback: r.fallback, r4Pairs: r4Pairs(r.milestones, s.prereq), milestones: r.milestones.map((m) => ({ topic: m.topic, minutes: m.minutes })) },
    rulesPerAttempt: r.attempts.map((a) => ({ attempt: a.attempt, failed: a.rules.filter((x) => !x.ok).map((x) => ({ rule: x.id, warn: !!x.warn, detail: x.detail })) })),
  };
  rows.push(row);
  appendFileSync(join(out, 'runs.jsonl'), JSON.stringify(row) + '\n');
  console.log(`${s.id} ${s.horizon.padEnd(9)} ${String(weeks).padStart(2)} tuần  off: ${row.off.pass ? 'đạt' : 'lỗi ' + row.off.blocking.join(',')} | on: ${row.on.pass ? 'đạt' : 'lỗi ' + row.on.blocking.join(',')} sau ${row.attempts} lần${r.fallback ? ' (giảm phạm vi)' : ''}`);
}

const count = (list) => list.reduce((m, k) => ((m[k] = (m[k] ?? 0) + 1), m), {});
const n = rows.length;
const group = (rs) => ({
  n: rs.length,
  offPass: rs.filter((r) => r.off.pass).length,
  onPassFirst: rs.filter((r) => r.on.passFirst).length,
  onPassAfterRepair: rs.filter((r) => r.on.pass && !r.on.fallback).length,
  onPass: rs.filter((r) => r.on.pass).length,
  fallback: rs.filter((r) => r.on.fallback).length,
});
const summary = {
  n,
  costUsd: Math.round(cost * 10000) / 10000,
  design: 'Cặp: bản nháp đầu dùng chung; "tắt" = giữ bản nháp đầu, "bật" = tối đa 2 lần sửa + giảm phạm vi bằng code.',
  all: group(rows),
  byHorizon: { 'ngắn hạn': group(rows.filter((r) => r.horizon === 'ngắn hạn')), 'học kỳ': group(rows.filter((r) => r.horizon === 'học kỳ')) },
  byNote: Object.fromEntries([...new Set(rows.map((r) => r.note))].map((k) => [k, group(rows.filter((r) => r.note === k))])),
  offBlockingByRule: count(rows.flatMap((r) => r.off.blocking)),
  onBlockingByRule: count(rows.flatMap((r) => r.on.blocking)),
  onWarningsByRule: count(rows.flatMap((r) => r.on.warnings)),
  meanAttempts: rows.reduce((s, r) => s + r.attempts, 0) / n,
  r4: {
    scenariosWherePrereqPairsCompared: rows.filter((r) => r.on.r4Pairs > 0).length,
    pairsCompared: rows.reduce((s, r) => s + r.on.r4Pairs, 0),
    note: 'R4 chỉ kiểm được khi tên cột mốc chứa tên chủ đề trong đồ thị tiên quyết; kịch bản 0 cặp thì R4 "đạt" vì không có gì để so.',
  },
};
writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 1));
console.log(`\n${out}\n${JSON.stringify(summary, null, 1)}`);
