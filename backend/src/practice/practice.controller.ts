import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/auth.guard';
import { PracticeService } from './practice.service';

// SQL practice (HND-01..03, 08, 09). Every route needs a session; exercises and attempts are scoped to the student.
@Controller('practice')
export class PracticeController {
  constructor(private readonly practice: PracticeService) {}

  @Get('exercises')
  list(@CurrentUser() uid: string, @Query('task') task?: string, @Query('review') review?: string, @Query('extra') extra?: string, @Query('redo') redo?: string) {
    return review ? this.practice.reviews(uid) : this.practice.list(uid, task, { extra: !!extra, redo: !!redo });
  }

  @Post('run')
  @HttpCode(200)
  run(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.practice.run(uid, body);
  }

  @Post('submit')
  @HttpCode(200)
  submit(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.practice.submit(uid, body);
  }

  @Post('hint')
  @HttpCode(200)
  hint(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.practice.hint(uid, body);
  }

  @Post('solution')
  @HttpCode(200)
  solution(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.practice.solution(uid, body);
  }
}
