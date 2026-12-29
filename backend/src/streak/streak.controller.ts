import { Controller, Get } from '@nestjs/common';
import { CurrentUser } from '../auth/auth.guard';
import { StreakService } from './streak.service';

@Controller('streak')
export class StreakController {
  constructor(private readonly streak: StreakService) {}

  @Get()
  get(@CurrentUser() uid: string) {
    return this.streak.of(uid);
  }
}
