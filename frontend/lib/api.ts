// Calls the NestJS API. The frontend still works when the backend is down: functions return null so screens use local data.
import { currentLang, translate, type Lang } from "./i18n";
import type { Source } from "./mock";

// "same-origin": the pages and the API share one address (published app), Next.js passes /api on to the backend.
export const API_URL = process.env.NEXT_PUBLIC_API_URL === "same-origin" ? "" : (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").replace(/\/$/, "");

/** The session is an httpOnly cookie issued by NestJS; every request must send the cookie. */
const CREDENTIALS: RequestCredentials = "include";
export const UNAUTHORIZED_EVENT = "persoai:unauthorized";
/** Fired after the server accepted a change, so figures computed from it (the study streak) can be read again. */
export const CHANGED_EVENT = "persoai:changed";

function notifyChanged(res: Response, method?: string) {
  if (res.ok && method && method !== "GET" && typeof window !== "undefined") window.dispatchEvent(new Event(CHANGED_EVENT));
}

/**
 * fetch for work that may take minutes (reading a scanned PDF, writing questions). Cloudflare cuts a request off after about
 * 120 s, so a slow one is answered with 202 and a job number, and the result is collected from /api/jobs.
 */
async function longFetch(url: string, init: RequestInit): Promise<Response> {
  if (!init.method || init.method === "GET") return fetch(url, init);
  let res = await fetch(url, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), "X-Long-Request": "1" } });
  if (res.status !== 202) return res;
  const { job } = (await res.json()) as { job: string };
  for (let failures = 0; ; ) {
    try {
      res = await fetch(`${API_URL}/api/jobs/${job}`, { credentials: CREDENTIALS, cache: "no-store" });
      const pending = res.ok && ((await res.clone().json().catch(() => null)) as { job?: string } | null)?.job === job;
      if (!pending && res.status !== 502 && res.status !== 504 && res.status < 520) return res;
      if (pending) {
        failures = 0;
        continue;
      }
    } catch (e) {
      if (failures >= 5) throw e;
    }
    // A short loss of connection does not lose the work, which goes on at the server.
    if (++failures > 5) return res;
    await new Promise((r) => setTimeout(r, 2000));
  }
}

/** For an answer without a message of its own, e.g. from the proxy while the backend is restarting. */
function statusText(status: number): string {
  if (status >= 500) return translate("Máy chủ đang bận hoặc vừa khởi động lại. Bạn thử lại sau ít phút nhé.", "The server is busy or has just restarted. Please try again in a few minutes.");
  return translate(`Yêu cầu không thực hiện được (lỗi ${status}).`, `The request could not be completed (error ${status}).`);
}

/** Session expired or not logged in (401): tells DemoProvider to redirect to /dang-nhap. */
function notifyUnauthorized(res: Response) {
  if (res.status === 401 && typeof window !== "undefined") window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
}

export type Focus = { page: number | null; text: string };
export type AnswerPoint = { text: string; cite: string[]; focus?: Record<string, Focus> };
type ApiSource = { tag: string; doc: string; page: string; section: string; quote: string; before: string; after: string; focus?: Focus; documentId?: number | null };

/** An earlier answered turn, sent so a follow-up question ("còn cái kia thì sao?") can be understood. */
export type ChatTurn = { question: string; answer: string };

export type AskResult = {
  answer: string;
  /** The question actually searched, when it was rewritten from the conversation. */
  standaloneQuestion?: string;
  /** The question in English that found the sources; sent back with "expand" / "example". */
  searchedAs?: string;
  /** The AI failed (usage limit, failed call): the refusal says nothing about the documents. */
  aiFailed?: "budget" | "error";
  refusal: boolean;
  /** Small talk (greeting, thanks…): a plain reply with no sources and nothing to expand. */
  chat?: boolean;
  /** With `chat`: general knowledge from outside the course documents, not verified. */
  general?: boolean;
  /** Mode "beyond": explained from outside the course documents, so it has no sources and may be wrong. */
  beyond?: boolean;
  /** With `beyond`: what to verify. */
  check?: string[];
  sources: Source[];
  config: string;
  candidates: number;
  latencyMs: number;
  fallback: boolean;
  /** Short structured answer; when set, show it instead of the flattened `answer` so each point keeps its own citation. */
  direct?: string;
  points?: AnswerPoint[];
  example?: string;
  followups: string[];
};

// The app runs a single variant (re-ranking on by default in NestJS); A/B comparison runs separately via experiments/run_ab.py.
export async function askQuestion(question: string, taskId: string, course?: string, mode: "answer" | "expand" | "example" | "beyond" = "answer", history: ChatTurn[] = [], searchedAs?: string): Promise<AskResult | null> {
  try {
    const res = await longFetch(`${API_URL}/api/qa/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, taskId, course, mode, history, searchedAs }),
      credentials: CREDENTIALS,
    });
    notifyUnauthorized(res);
    if (!res.ok) return null;
    const data = await res.json();
    return {
      answer: data.answer,
      standaloneQuestion: data.standaloneQuestion || undefined,
      searchedAs: data.searchedAs || undefined,
      aiFailed: data.aiFailed || undefined,
      refusal: data.refusal,
      chat: data.chat === true,
      general: data.general === true,
      beyond: data.beyond === true,
      check: data.check ?? [],
      config: data.config,
      candidates: data.rankingBefore?.length ?? 0,
      latencyMs: data.latencyMs,
      fallback: data.fallback,
      direct: data.points?.length ? data.directAnswer : undefined,
      points: data.points?.length ? data.points : undefined,
      example: data.points?.length ? data.example || undefined : undefined,
      followups: data.followups ?? [],
      sources: (data.sources as ApiSource[]).map((s) => ({
        id: s.tag,
        file: s.doc,
        page: s.page || undefined,
        section: s.section,
        quote: s.quote,
        focus: s.focus,
        documentId: s.documentId ?? null,
        before: s.before ? `${s.before} ` : "",
        after: s.after ? ` ${s.after}` : "",
      })),
    };
  } catch {
    return null;
  }
}

export type RuleCheck = { id: string; ok: boolean; blocking: boolean; label: string; detail?: string };

export async function validatePlan(days: unknown, budget: number, deadline?: string | null): Promise<RuleCheck[] | null> {
  try {
    const res = await fetch(`${API_URL}/api/plan/validate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ days, budget, ...(deadline ? { deadline } : {}) }),
      credentials: CREDENTIALS,
    });
    notifyUnauthorized(res);
    if (!res.ok) return null;
    return (await res.json()).checks as RuleCheck[];
  } catch {
    return null;
  }
}

/** Split "… [S1] …" into text segments and citation chips. */
export function toSegments(answer: string): ({ text: string } | { cite: string })[] {
  return answer
    .split(/(\[S\d+\])/)
    .filter(Boolean)
    .map((part) => {
      const m = part.match(/^\[(S\d+)\]$/);
      return m ? { cite: m[1] } : { text: part };
    });
}

/* ---------- Data from PostgreSQL via NestJS ---------- */

/** Calls the data API; returns null when the backend or database is not ready so the screen uses sample data. */
export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T | null> {
  try {
    const res = await longFetch(`${API_URL}/api${path}`, {
      method: init?.method ?? "GET",
      headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
      credentials: CREDENTIALS,
    });
    notifyUnauthorized(res);
    notifyChanged(res, init?.method);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/** Like api() but returns the server's error message (400/404) and the HTTP status (0 = no connection) to show to the user. */
export async function apiOrError<T>(path: string, init?: { method?: string; body?: unknown }): Promise<{ data: T | null; error: string | null; status: number }> {
  try {
    const res = await longFetch(`${API_URL}/api${path}`, {
      method: init?.method ?? "GET",
      headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      credentials: CREDENTIALS,
    });
    notifyUnauthorized(res);
    notifyChanged(res, init?.method);
    const json = await res.json().catch(() => null);
    if (!res.ok) return { data: null, error: (json && (json.message as string)) || statusText(res.status), status: res.status };
    return { data: json as T, error: null, status: res.status };
  } catch {
    return { data: null, error: translate("Không kết nối được máy chủ API.", "Cannot reach the API server."), status: 0 };
  }
}

/* ---------- Login (AUTH-01..03) ---------- */

export type Role = "student" | "mentor";
export type AuthUser = { id: string; email: string; displayName: string; className: string | null; hasProfile: boolean; role: Role; avatar: string | null; lang: Lang; hasPassword: boolean };

/** Where the browser goes to sign in with Google ("delete": confirm an account deletion). */
export const googleStartUrl = (intent: "login" | "delete", lang: Lang) => `${API_URL}/api/auth/google/start?intent=${intent}&lang=${lang}`;
/** offline: the server did not answer or failed (5xx), so nothing is known about the session. */
type AuthResult = { user: AuthUser | null; error: string | null; offline?: boolean };

async function authCall(path: string, method: "GET" | "POST" | "PUT", body?: unknown): Promise<AuthResult> {
  try {
    const res = await fetch(`${API_URL}/api/auth/${path}`, {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: CREDENTIALS,
      cache: "no-store",
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) return { user: null, offline: res.status >= 500, error: (json && typeof json.message === "string" && json.message) || statusText(res.status) };
    return { user: (json?.user as AuthUser) ?? null, error: null };
  } catch {
    return { user: null, error: translate("Không kết nối được máy chủ. Hãy kiểm tra mạng rồi thử lại.", "Cannot reach the server. Check your connection and try again."), offline: true };
  }
}

async function authPlain(path: string, body: unknown): Promise<{ error: string | null }> {
  try {
    const res = await fetch(`${API_URL}/api/auth/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: CREDENTIALS, cache: "no-store" });
    const json = await res.json().catch(() => null);
    if (!res.ok) return { error: (json && typeof json.message === "string" && json.message) || statusText(res.status) };
    return { error: null };
  } catch {
    return { error: translate("Không kết nối được máy chủ. Hãy kiểm tra mạng rồi thử lại.", "Cannot reach the server. Check your connection and try again.") };
  }
}

export type BetaInfo = { inviteOnly: boolean; surveyUrl: string; email: string | null };

export const authApi = {
  beta: (invite: string) => api<BetaInfo>(`/auth/beta?invite=${encodeURIComponent(invite)}`),
  forgot: (email: string) => authPlain("forgot", { email }),
  resetPassword: (email: string, code: string, password: string) => authPlain("reset", { email, code, password }),
  me: () => authCall("me", "GET"),
  login: (email: string, password: string) => authCall("login", "POST", { email, password }),
  register: (email: string, password: string, displayName: string, consent: boolean, role: Role = "student", invite = "") =>
    authCall("register", "POST", { email, password, displayName, consent, role, invite, lang: currentLang() }),
  logout: () => authCall("logout", "POST", {}),
  setLang: (lang: Lang) => authCall("lang", "PUT", { lang }),
  setAvatar: (avatar: string | null) => authCall("avatar", "PUT", { avatar }),
};
