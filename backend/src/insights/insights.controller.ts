import { Controller, Get, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/auth.guard';
import { DataService } from '../data/data.service';
import { InsightsService } from './insights.service';

@Controller('insights')
export class InsightsController {
  constructor(
    private readonly insights: InsightsService,
    private readonly data: DataService,
  ) {}

  /** Strengths, weaknesses and study habits of the logged-in student over the last 28 days (rule-based, no LLM). */
  @Get()
  async mine(@CurrentUser() uid: string, @Query('course') course?: string) {
    return this.insights.analyze(uid, await this.data.resolveCourse(uid, course));
  }
}
