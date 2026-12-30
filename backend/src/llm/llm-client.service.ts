import { BadGatewayException, HttpException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { DataService } from '../data/data.service';

export type LlmJsonResult = { data: unknown; model: string; tokensIn: number; tokensOut: number; costUsd: number };

/**
 * One place that calls Claude through ai-service /llm/json (the API key and the cost cap live there).
 * Every successful call is written to llm_call_log with the user and the purpose.
 */
@Injectable()
export class LlmClient {
  private readonly logger = new Logger('LlmClient');
  private readonly pyUrl = (process.env.PY_URL || 'http://localhost:5000').replace(/\/$/, '');

  constructor(private readonly data: DataService) {}

  async json(userId: string, purpose: string, system: string, user: string, maxTokens = 1500, task: 'qa' | 'feedback' = 'qa'): Promise<LlmJsonResult> {
    // The survey prompt sets the language field by field (the time fields stay in the form profile-checks.ts reads), and a
    // translation call names its own target language, so neither is wrapped.
    const lang = purpose === 'profile_extract' || purpose === 'translate' ? 'vi' : await this.data.userLang(userId);
    let res: Response;
    try {
      res = await fetch(`${this.pyUrl}/llm/json`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ task, system, user, max_tokens: maxTokens, lang }),
        signal: AbortSignal.timeout(90000),
      });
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
    const out = (await res.json()) as LlmJsonResult;
    await this.data.saveLlmCall(userId, purpose, out.model, out.tokensIn, out.tokensOut, out.costUsd, false).catch((e: Error) => this.logger.warn(`llm_call_log: ${e.message}`));
    this.logger.log(`${purpose}: model=${out.model} in=${out.tokensIn} out=${out.tokensOut} cost=$${out.costUsd}`);
    return out;
  }
}
