import { Controller, Get } from '@nestjs/common';
import { CurrentUser } from '../auth/auth.guard';
import { AchievementsService } from './achievements.service';

@Controller('achievements')
export class AchievementsController {
  constructor(private readonly achievements: AchievementsService) {}

  /** Totals, calendar, personal bests and badges of the logged-in student. */
  @Get()
  mine(@CurrentUser() uid: string) {
    return this.achievements.of(uid);
  }
}
