import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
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

  /** The student's own questions with how they did on each. */
  @Get('bank')
  listBank(@CurrentUser() uid: string, @Query('course') course?: string) {
    return this.study.listBank(uid, course);
  }

  /** A practice round (5 or 10 questions) from the uploaded bank. */
  @Post('bank/practice')
  @HttpCode(200)
  practiceBank(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.study.practiceBank(uid, body ?? {});
  }

  /** Finds where each uploaded question is taught in the student's documents (their chapter label is kept). */
  @Post('bank/place')
  @HttpCode(200)
  placeBank(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.study.placeBank(uid, body ?? {});
  }

  /** Puts the questions that have no chapter into one chapter. */
  @Post('bank/chapter')
  @HttpCode(200)
  setChapter(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.study.setChapterForUnassigned(uid, body ?? {});
  }

  @Patch('bank/:id')
  updateBankItem(@CurrentUser() uid: string, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.study.updateBankItem(uid, this.itemId(id), body ?? {});
  }

  @Delete('bank/:id')
  deleteBankItem(@CurrentUser() uid: string, @Param('id') id: string) {
    return this.study.deleteBankItem(uid, this.itemId(id));
  }

  private itemId(raw: string): number {
    const id = Number(raw);
    if (!Number.isInteger(id) || id < 1) throw new BadRequestException('Mã câu hỏi không hợp lệ.');
    return id;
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

  /** The passage of the student's documents behind an answered question that has no source. */
  @Post('evidence')
  @HttpCode(200)
  evidence(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.study.evidence(uid, body?.itemId);
  }

  /** Report a faulty generated question: it is never asked again and its answers stop counting. */
  @Post('flag')
  @HttpCode(200)
  flag(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.quiz.flag(uid, body?.itemId);
  }
}
