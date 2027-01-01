/** "expand" / "example": more on the same sources. "beyond": general knowledge from outside the documents. */
export type QaMode = 'answer' | 'expand' | 'example' | 'beyond';
export const QA_MODES: readonly QaMode[] = ['answer', 'expand', 'example', 'beyond'];

export interface QaFocus {
  page: number | null;
  text: string;
}

export interface QaSource {
  tag: string;
  id: string;
  doc: string;
  page: string;
  section: string;
  quote: string;
  before: string;
  after: string;
  score: number;
  /** the page (or passage, when there is no PDF) closest to the claim that cites this source */
  focus?: QaFocus;
  /** id of the document, so the page image can be opened; null when the document is no longer listed */
  documentId?: number | null;
}

export interface RankedChunk {
  id: string;
  doc: string;
  page: string;
  section: string;
  score: number;
}

export interface QaPoint {
  text: string;
  cite: string[];
  /** tag → the page of that source that backs this point */
  focus?: Record<string, QaFocus>;
}

/** Claude usage for one answer (absent when ai-service has no API key). */
export interface QaLlmUsage {
  called: boolean;
  model?: string;
  promptVersion?: string;
  attempts?: number;
  trimmed?: boolean;
  cacheHit?: boolean;
  tokensIn?: number;
  tokensOut?: number;
  costUsd?: number;
  budgetExceeded?: boolean;
  modelRefusal?: boolean;
  fallbackExtractive?: boolean;
  error?: string;
}

/** One earlier turn of the conversation, used to resolve a follow-up question. */
export interface QaTurn {
  question: string;
  answer: string;
}

export interface QaResponse {
  answer: string;
  /** the question actually searched, when a follow-up was rewritten from the conversation */
  standaloneQuestion?: string;
  /** the question in English that found the sources; sent back with "expand" / "example" so they use the same passages */
  searchedAs?: string;
  /** set on a refusal caused by the AI (usage limit, failed call), which says nothing about the documents */
  aiFailed?: 'budget' | 'error';
  /** structured answer from the LLM (L1); `answer` is the same text flattened for the current chat UI */
  directAnswer?: string;
  points?: QaPoint[];
  example?: string | null;
  followups?: string[];
  /** true when the short structured format failed and a free-text answer (same sources) is returned instead */
  extended?: boolean;
  llm?: QaLlmUsage;
  refusal: boolean;
  /** true for a conversational reply (greeting, thanks…): no sources, not a refusal */
  chat?: boolean;
  /** with `chat`: general knowledge from outside the course documents, unverified */
  general?: boolean;
  /** mode "beyond": an explanation from outside the documents, never with sources; the app shows a warning with it */
  beyond?: boolean;
  /** with `beyond`: what the student should verify */
  check?: string[];
  sources: QaSource[];
  rankingBefore: RankedChunk[];
  rankingAfter: RankedChunk[];
  /** name of the retrieval config ai-service is running (config/prod.yaml), e.g. "hybrid_rerank" */
  config: string;
  taskId: string | null;
  latencyMs: number;
  /** true when the AI service is not running and NestJS returns a substitute refusal */
  fallback: boolean;
}
