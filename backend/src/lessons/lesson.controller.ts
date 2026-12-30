import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/auth.guard';
import { LessonService } from './lesson.service';

// Condensed lessons of the database course. Every route needs a session.
@Controller('lessons')
export class LessonController {
  constructor(private readonly lessons: LessonService) {}

  @Get()
  list(@CurrentUser() uid: string, @Query('doc') doc?: string, @Query('course') course?: string) {
    return this.lessons.list(uid, typeof doc === 'string' ? doc : undefined, typeof course === 'string' ? course : undefined);
  }

  @Post('feedback')
  @HttpCode(200)
  feedback(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.lessons.feedback(uid, body);
  }
}
