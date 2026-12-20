import { Body, Controller, Get, Put } from '@nestjs/common';
import { CurrentUser } from '../auth/auth.guard';
import { CoachService } from './coach.service';
import { ScheduleService } from './schedule.service';

@Controller()
export class ScheduleController {
  constructor(
    private readonly schedule: ScheduleService,
    private readonly coach: CoachService,
  ) {}

  /** Hours of the week the student can study; plans and make-up sessions are placed inside them. */
  @Get('availability')
  availability(@CurrentUser() uid: string) {
    return this.schedule.availability(uid);
  }

  @Put('availability')
  save(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.schedule.saveAvailability(uid, body?.slots);
  }

  /** What to do today across every course, with the reason for each item, and progress by course and by skill. */
  @Get('coach')
  today(@CurrentUser() uid: string) {
    return this.coach.today(uid);
  }
}
