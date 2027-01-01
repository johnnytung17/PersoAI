import { BadGatewayException, HttpException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { DataService } from '../data/data.service';
import { AiQuotaService } from './ai-quota.service';
import { aiFetch } from './ai-service';

export type LlmJsonResult = { data: unknown; model: string; tokensIn: number; tokensOut: number; costUsd: number };

/**
 * One place that calls Claude through ai-service /llm/json (the API key and the cost cap live there).
 * Every successful call is written to llm_call_log with the user and the purpose.
 */
@Injectable()
export class LlmClient {
  private readonly logger = new Logger('LlmClient');

  constructor(
    private readonly data: DataService,
    private readonly quota: AiQuotaService,
  ) {}

  json(userId: string, purpose: string, system: string, user: string, maxTokens = 1500, task: 'qa' | 'feedback' = 'qa'): Promise<LlmJsonResult> {
    return this.quota.use(userId, purpose, () => this.call(userId, purpose, system, user, maxTokens, task));
  }

  private async call(userId: string, purpose: string, system: string, user: string, maxTokens: number, task: 'qa' | 'feedback'): Promise<LlmJsonResult> {
    // The survey prompt sets the language field by field (the time fields stay in the form profile-checks.ts reads), and a
    // translation call names its own target language, so neither is wrapped.
    const lang = purpose === 'profile_extract' || purpose === 'translate' ? 'vi' : await this.data.userLang(userId);
    let res: Response;
    try {
      res = await aiFetch('/llm/json', { method: 'POST', body: { task, system, user, max_tokens: maxTokens, lang }, timeoutMs: 90_000 });
    } catch (e) {
      this.logger.warn(`${purpose}: không gọi được ai-service: ${(e as Error).message}`);
      throw new ServiceUnavailableException('Dịch vụ AI đang tạm dừng nên chưa thực hiện được. Bạn thử lại sau ít phút.');
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { detail?: { code?: string; message?: string } } | null;
      const code = body?.detail?.code;
      this.logger.warn(`${purpose}: ai-service /llm/json HTTP ${res.status} ${code ?? ''}`);
      if (code === 'llm_disabled') throw new ServiceUnavailableException('Chưa cấu hình khoá API cho AI nên chưa thực hiện được.');
      if (code === 'budget_exceeded') throw new HttpException('Tạm hết hạn mức LLM. Bạn thử lại sau.', 429);
      throw new BadGatewayException(body?.detail?.message || 'AI chưa trả về kết quả hợp lệ. Bạn thử lại nhé.');
    }
    const out = (await res.json().catch(() => null)) as LlmJsonResult | null;
    if (!out || typeof out !== 'object' || out.data === undefined || out.data === null || typeof out.data !== 'object') {
      this.logger.warn(`${purpose}: ai-service /llm/json trả lời không đúng dạng`);
      throw new BadGatewayException('AI chưa trả về kết quả hợp lệ. Bạn thử lại nhé.');
    }
    await this.data.saveLlmCall(userId, purpose, out.model, out.tokensIn, out.tokensOut, out.costUsd, false).catch((e: Error) => this.logger.warn(`llm_call_log: ${e.message}`));
    this.logger.log(`${purpose}: model=${out.model} in=${out.tokensIn} out=${out.tokensOut} cost=$${out.costUsd}`);
    return out;
  }
}
