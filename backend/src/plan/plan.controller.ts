import { BadRequestException, Body, Controller, HttpCode, Post } from '@nestjs/common';
import { isIsoDate } from '../common/dates';
import { PlanValidatorService } from './plan-validator.service';
import { PlanDayInput, ValidationReport } from './plan.types';

@Controller('plan')
export class PlanController {
  constructor(private readonly validator: PlanValidatorService) {}

  @Post('validate')
  @HttpCode(200)
  validate(@Body() body: { days?: unknown; budget?: unknown; deadline?: unknown; weekStart?: unknown }): ValidationReport {
    if (!Array.isArray(body?.days) || typeof body?.budget !== 'number') {
      throw new BadRequestException('Cần danh sách ngày (days) và ngân sách phút (budget).');
    }
    if (body.deadline !== undefined && body.deadline !== null && !isIsoDate(body.deadline)) {
      throw new BadRequestException('deadline phải có dạng YYYY-MM-DD.');
    }
    if (body.weekStart !== undefined && body.weekStart !== null && !isIsoDate(body.weekStart)) {
      throw new BadRequestException('weekStart phải có dạng YYYY-MM-DD.');
    }
    // The browser's own copy of the plan: V2 when the week is given; V7 and V10 run at confirm time with server data.
    return this.validator.check(body.days as PlanDayInput[], body.budget, (body.deadline as string | null | undefined) ?? null, {
      weekStart: (body.weekStart as string | null | undefined) ?? null,
    });
  }
}
