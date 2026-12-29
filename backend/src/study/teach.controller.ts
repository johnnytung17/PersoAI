import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/auth.guard';
import { TeachService } from './teach.service';

// "Teach it back": the student explains a topic and gets it checked against their documents. The user always comes from the session.
@Controller('teach-back')
export class TeachController {
  constructor(private readonly teach: TeachService) {}

  @Get('options')
  options(@CurrentUser() uid: string, @Query('course') course?: string) {
    return this.teach.options(uid, course);
  }

  /** Splits a document into topics (once per student), for a student who has not practised from it yet. */
  @Post('topics')
  @HttpCode(200)
  split(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.teach.split(uid, body ?? {});
  }

  @Post('check')
  @HttpCode(200)
  check(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.teach.check(uid, body ?? {});
  }
}
