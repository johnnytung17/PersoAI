import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Put } from '@nestjs/common';
import { AnyRole, CurrentUser } from '../auth/auth.guard';
import { EmailVerifyService } from './email-verify.service';
import { MISS_REASONS, RemindersService } from './reminders.service';

@Controller()
export class RemindersController {
  constructor(
    private readonly reminders: RemindersService,
    private readonly emailVerify: EmailVerifyService,
  ) {}

  /** Runs today's reminder rules for the current student, then returns the latest 20 notifications. */
  @AnyRole()
  @Get('notifications')
  list(@CurrentUser() uid: string) {
    return this.reminders.list(uid);
  }

  @AnyRole()
  @Post('notifications/read-all')
  @HttpCode(200)
  readAll(@CurrentUser() uid: string) {
    return this.reminders.markRead(uid, 'all');
  }

  @AnyRole()
  @Post('notifications/:id/read')
  @HttpCode(200)
  read(@CurrentUser() uid: string, @Param('id', ParseIntPipe) id: number) {
    return this.reminders.markRead(uid, id);
  }

  @AnyRole()
  @Put('notifications/settings')
  settings(@CurrentUser() uid: string, @Body() body: { emailReminders?: unknown }) {
    return this.reminders.setEmailReminders(uid, body.emailReminders);
  }

  /** Emails a 6-digit code to the address of the current account. */
  @AnyRole()
  @Post('notifications/email/code')
  @HttpCode(200)
  emailCode(@CurrentUser() uid: string) {
    return this.emailVerify.sendCode(uid);
  }

  @AnyRole()
  @Post('notifications/email/verify')
  @HttpCode(200)
  verifyEmail(@CurrentUser() uid: string, @Body() body: { code?: unknown }) {
    return this.emailVerify.verify(uid, body?.code);
  }

  @Get('miss-reasons')
  reasons() {
    return Object.entries(MISS_REASONS).map(([id, label]) => ({ id, label }));
  }

  @Post('tasks/:id/miss')
  @HttpCode(200)
  miss(@CurrentUser() uid: string, @Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>) {
    return this.reminders.miss(uid, id, body);
  }

  @Get('tasks/:id/makeup-slots')
  slots(@CurrentUser() uid: string, @Param('id', ParseIntPipe) id: number) {
    return this.reminders.slots(uid, id);
  }

  @Post('tasks/:id/makeup')
  makeup(@CurrentUser() uid: string, @Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>) {
    return this.reminders.makeup(uid, id, body);
  }
}
