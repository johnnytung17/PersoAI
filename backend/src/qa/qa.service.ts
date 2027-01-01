import { HttpException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { DataService } from '../data/data.service';
import { AiQuotaService } from '../llm/ai-quota.service';
import { aiFetch } from '../llm/ai-service';
import { answerStyle } from './answer-style';
import { QaMode, QaResponse, QaTurn } from './qa.types';

// Owner comes from the login session; the course is checked against that user (DataService.resolveCourse) before reaching ai-service.
const SAVED_AS: Record<QaMode, string> = { answer: '', expand: '[Giải thích kỹ hơn] ', example: '[Cho ví dụ] ', beyond: '[Ngoài slide] ' };

@Injectable()
export class QaService {
  private readonly logger = new Logger('QaService');
  constructor(
    private readonly data: DataService,
    private readonly quota: AiQuotaService,
  ) {}

  async ask(userId: string, question: string, taskId: string | null, courseId?: string, mode: QaMode = 'answer', history: QaTurn[] = [], searchedAs = ''): Promise<QaResponse> {
    // A question asked from a task searches that task's course; otherwise the course sent by the page (default csdl).
    const fromTask = !courseId && taskId && /^\d+$/.test(taskId) ? await this.data.courseOfTask(userId, Number(taskId)).catch(() => null) : null;
    const course = await this.data.resolveCourse(userId, courseId ?? fromTask ?? undefined); // 404 for a course that is not this user's, not a fake "AI paused" answer
    const info = await this.data.courseInfo(userId, course).catch(() => ({ name: '', documents: new Map<string, number>() }));
    const lang = await this.data.userLang(userId);
    const style = answerStyle((await this.data.profileContext(userId).catch(() => null))?.values);
    const notAnswered = (answer: string): QaResponse => ({ answer, refusal: true, sources: [], rankingBefore: [], rankingAfter: [], config: 'unavailable', taskId, latencyMs: 0, fallback: true });
    try {
      // Counted until the answer and its cost are saved.
      return await this.quota.use(userId, 'qa', async () => {
        const started = Date.now();
        const res = await aiFetch('/qa', {
          method: 'POST',
          body: { question, owner: userId, course, course_name: info.name, task_id: taskId, mode, history, lang, searched_as: searchedAs, ...style },
          timeoutMs: 90_000, // retrieval on a CPU alone takes about 30 s
        });
        if (res.status === 503 && mode !== 'answer') throw new ServiceUnavailableException('Giải thích thêm cần trợ lý AI, hiện chưa bật.');
        if (!res.ok) throw new Error(`ai-service HTTP ${res.status}`);
        const data = (await res.json()) as Omit<QaResponse, 'fallback'>;
        data.latencyMs = Date.now() - started; // ai-service starts its clock again when it searches a second time
        this.logger.log(`task=${taskId ?? '-'} config=${data.config} sources=${data.sources.length} ${data.latencyMs}ms`);
        // Save the Q&A turn with the task, cited sources, config and latency (RAG-07).
        await this.data
          .saveInteraction(userId, taskId, SAVED_AS[mode] + question, data.answer, data.sources.map((s) => s.id), { config: data.config, topN: 20, topK: 5 }, data.latencyMs)
          .catch((e: Error) => this.logger.warn(`Không lưu được lượt hỏi đáp: ${e.message}`));
        if (data.llm?.called) {
          await this.data
            .saveLlmCall(userId, 'qa', data.llm.model ?? null, data.llm.tokensIn ?? 0, data.llm.tokensOut ?? 0, data.llm.costUsd ?? 0, !!data.llm.cacheHit)
            .catch((e: Error) => this.logger.warn(`Không ghi được llm_call_log: ${e.message}`));
        }
        return { ...data, sources: data.sources.map((s) => ({ ...s, documentId: info.documents.get(s.doc) ?? null })), fallback: false };
      });
    } catch (err) {
      // The student's own limit: shown in the chat as what it is, not as a service that is down.
      if (err instanceof HttpException && err.getStatus() === 429) return { ...notAnswered(err.message), aiFailed: 'budget', fallback: false };
      if (err instanceof ServiceUnavailableException) throw err;
      this.logger.warn(`Không gọi được ai-service (${(err as Error).message}) → trả lời từ chối.`);
      return notAnswered(
        lang === 'en'
          ? 'The AI service is paused, so your materials cannot be searched yet. Try again in a few minutes.'
          : 'Dịch vụ AI đang tạm dừng nên chưa thể tìm trong tài liệu. Bạn thử lại sau ít phút.',
      );
    }
  }
}
