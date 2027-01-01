import { Body, Controller, Get, HttpCode, ParseIntPipe, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/auth.guard';
import { StudyService } from '../study/study.service';
import { QuizService } from './quiz.service';

const FOCUS_WAIT_MS = 3000;

// End-of-session quiz and the redo queue. Every route needs a session; tasks and questions are checked against the student.
@Controller('quiz')
export class QuizController {
  constructor(
    private readonly quiz: QuizService,
    private readonly study: StudyService,
  ) {}

  /** Wrong answers from an earlier day that must be redone before today's new content. */
  @Get('retest')
  retest(@CurrentUser() uid: string, @Query('task', ParseIntPipe) task: number) {
    return this.quiz.retestItems(uid, task);
  }

  /** Soft block: skip today's redo with a reason (SES-07); without a reason → 400. */
  @Post('retest/skip')
  @HttpCode(200)
  skip(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.quiz.skipRetest(uid, body);
  }

  @Get('session')
  async session(@CurrentUser() uid: string, @Query('task', ParseIntPipe) task: number) {
    // Finds today's topic once, so the questions can follow the lesson. The first time it needs the AI, which may be slow or
    // down: after a few seconds the questions are sent without it, and the screen asks again while the search goes on.
    const found = await Promise.race([this.study.taskFocus(uid, task).then(() => true), new Promise<false>((r) => setTimeout(r, FOCUS_WAIT_MS, false))]);
    const session = await this.quiz.sessionItems(uid, task);
    return found ? session : { ...session, searching: true };
  }

  /** Lock in one answer and get its feedback (key, explanations); the first choice of the day is final. */
  @Post('check')
  @HttpCode(200)
  check(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.quiz.check(uid, body);
  }

  @Post('finish')
  @HttpCode(200)
  finish(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.quiz.finish(uid, body);
  }
}
