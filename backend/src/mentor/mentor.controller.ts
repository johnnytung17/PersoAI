import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { AnyRole, CurrentUser } from '../auth/auth.guard';
import { MentorService } from './mentor.service';

@AnyRole()
@Controller()
export class MentorController {
  constructor(private readonly mentor: MentorService) {}

  /* Mentor side: every route checks role = mentor, and the student routes also check an accepted link. */

  @Get('mentor/students')
  students(@CurrentUser() uid: string) {
    return this.mentor.students(uid);
  }

  @Post('mentor/links')
  request(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.mentor.request(uid, body);
  }

  @Delete('mentor/links/:id')
  remove(@CurrentUser() uid: string, @Param('id', ParseIntPipe) id: number) {
    return this.mentor.removeLink(uid, id);
  }

  @Get('mentor/students/:id')
  student(@CurrentUser() uid: string, @Param('id') id: string, @Query('course') course?: string) {
    return this.mentor.student(uid, id, course);
  }

  @Post('mentor/students/:id/nudge')
  @HttpCode(200)
  nudge(@CurrentUser() uid: string, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.mentor.nudge(uid, id, body);
  }

  /* Student side: requests from mentors and the decision on them. */

  @Get('mentor-links')
  mine(@CurrentUser() uid: string) {
    return this.mentor.myMentors(uid);
  }

  @Post('mentor-links/:id/decision')
  @HttpCode(200)
  decide(@CurrentUser() uid: string, @Param('id', ParseIntPipe) id: number, @Body() body: { decision?: unknown }) {
    return this.mentor.decide(uid, id, body.decision);
  }
}
