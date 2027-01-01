import { BadRequestException, Body, Controller, HttpCode, Post } from '@nestjs/common';
import { CurrentUser } from '../auth/auth.guard';
import { QaService } from './qa.service';
import { QaResponse, QaTurn } from './qa.types';

const MAX_TURNS = 3;

// Cut without leaving half of an emoji: a lone surrogate would make ai-service reject the request.
const clip = (s: string, max: number) => s.trim().slice(0, max).replace(/[\uD800-\uDBFF]$/, '');

/** Last turns sent by the browser: malformed ones are dropped, the rest is truncated. */
function cleanHistory(raw: unknown): QaTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(-MAX_TURNS)
    .filter((t): t is QaTurn => typeof t?.question === 'string' && typeof t?.answer === 'string')
    .map((t) => ({ question: clip(t.question, 300), answer: clip(t.answer, 600) }))
    .filter((t) => t.question && t.answer);
}

@Controller('qa')
export class QaController {
  constructor(private readonly qa: QaService) {}

  @Post('ask')
  @HttpCode(200)
  // The app runs a single retrieval config (config/prod.yaml); A/B runs separately in experiments/.
  ask(@CurrentUser() uid: string, @Body() body: { question?: unknown; taskId?: unknown; course?: unknown; mode?: unknown; history?: unknown; searchedAs?: unknown }): Promise<QaResponse> {
    const question = typeof body?.question === 'string' ? body.question.trim() : '';
    if (!question || question.length > 500) {
      throw new BadRequestException('Câu hỏi phải có từ 1 đến 500 ký tự.');
    }
    const taskId = typeof body?.taskId === 'string' ? body.taskId : null;
    const course = typeof body?.course === 'string' ? body.course : undefined;
    // CHAT-09: "expand" / "example" re-use the Top-5 of the same question; anything else is a normal answer.
    const mode = body?.mode === 'expand' || body?.mode === 'example' ? body.mode : 'answer';
    return this.qa.ask(uid, question, taskId, course, mode, mode === 'answer' ? cleanHistory(body?.history) : [], mode !== 'answer' && typeof body?.searchedAs === 'string' ? clip(body.searchedAs, 500) : '');
  }
}
