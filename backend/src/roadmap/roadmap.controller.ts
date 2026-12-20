import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/auth.guard';
import { RoadmapService } from './roadmap.service';

// Study direction → roadmap (UC-05, UC-06). Directions and milestones are written by Claude; R1–R6 are checked in code; nothing becomes active until the student confirms.
@Controller('roadmap')
export class RoadmapController {
  constructor(private readonly roadmap: RoadmapService) {}

  @Get('current')
  current(@CurrentUser() uid: string, @Query('course') course?: string) {
    return this.roadmap.current(uid, course);
  }

  @Post('directions')
  @HttpCode(200)
  directions(@CurrentUser() uid: string, @Query('course') course?: string, @Body() body?: { answers?: unknown }) {
    return this.roadmap.directions(uid, course, body?.answers);
  }

  @Post('draft')
  @HttpCode(200)
  draft(@CurrentUser() uid: string, @Body() body: { sessionId?: unknown; index?: unknown }) {
    return this.roadmap.draft(uid, body ?? {});
  }

  @Post(':id/discard')
  @HttpCode(200)
  discard(@CurrentUser() uid: string, @Param('id', ParseIntPipe) id: number) {
    return this.roadmap.discard(uid, id);
  }

  @Post(':id/confirm')
  @HttpCode(200)
  confirm(@CurrentUser() uid: string, @Param('id', ParseIntPipe) id: number) {
    return this.roadmap.confirm(uid, id);
  }
}
