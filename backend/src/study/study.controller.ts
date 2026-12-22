import { Body, Controller, Delete, Get, HttpCode, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/auth.guard';
import { DataService } from '../data/data.service';
import { QuizService } from '../quiz/quiz.service';
import { StudyService } from './study.service';

// Practice from the student's own documents. The user always comes from the session; course, documents, topics and questions are checked against it.
@Controller('study')
export class StudyController {
  constructor(
    private readonly study: StudyService,
    private readonly quiz: QuizService,
    private readonly data: DataService,
  ) {}

  @Get('overview')
  overview(@CurrentUser() uid: string, @Query('course') course?: string) {
    return this.study.overview(uid, course);
  }

  @Post('quiz')
  @HttpCode(200)
  generate(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.study.generate(uid, body ?? {});
  }

  /** Question bank of the student: upload a CSV/JSON file ({ course, filename, content }) or remove what was uploaded. */
  @Post('bank')
  @HttpCode(200)
  uploadBank(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.study.uploadBank(uid, body ?? {});
  }

  /** Photos or a scanned PDF of a question bank → the questions found, not saved yet. */
  @Post('bank/scan')
  @HttpCode(200)
  scanBank(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.study.scanBank(uid, body ?? {});
  }

  /** Saves the questions the student checked after a scan. */
  @Post('bank/save')
  @HttpCode(200)
  saveScanned(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.study.saveScanned(uid, body ?? {});
  }

  @Delete('bank')
  deleteBank(@CurrentUser() uid: string, @Query('course') course?: string) {
    return this.study.deleteBank(uid, course);
  }

  /** Wrong answers due for review today; ?course=all mixes every course. */
  @Get('redo')
  async redo(@CurrentUser() uid: string, @Query('course') course?: string) {
    return { items: await this.quiz.redoItems(uid, course === 'all' ? null : await this.data.resolveCourse(uid, course)) };
  }

  @Post('finish')
  @HttpCode(200)
  async finish(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    const course = body?.course === 'all' ? null : await this.data.resolveCourse(uid, typeof body?.course === 'string' ? body.course : undefined);
    return this.quiz.finishPractice(uid, course, body?.answers);
  }

  /** Report a faulty generated question: it is never asked again and its answers stop counting. */
  @Post('flag')
  @HttpCode(200)
  flag(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.quiz.flag(uid, body?.itemId);
  }
}
