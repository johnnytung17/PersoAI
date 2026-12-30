import { Body, Controller, Get, HttpCode, Post, Put, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/auth.guard';
import { CodeService } from './code.service';

// Programming practice (Python, Java, C++). Every route needs a session.
@Controller('practice')
export class CodeController {
  constructor(private readonly code: CodeService) {}

  @Get('setting')
  setting(@CurrentUser() uid: string, @Query('task') task?: string, @Query('course') course?: string) {
    return this.code.setting(uid, task, course);
  }

  @Put('setting')
  setSetting(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.code.setSetting(uid, body);
  }

  @Get('code/exercises')
  list(@CurrentUser() uid: string, @Query('task') task?: string) {
    return this.code.list(uid, task);
  }

  @Post('code/run')
  @HttpCode(200)
  run(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.code.run(uid, body);
  }

  @Post('code/submit')
  @HttpCode(200)
  submit(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.code.submit(uid, body);
  }

  @Post('code/hint')
  @HttpCode(200)
  hint(@Body() body: Record<string, unknown>) {
    return this.code.hint(body);
  }

  @Post('code/review')
  @HttpCode(200)
  review(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.code.review(uid, body);
  }
}
