import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AnyRole, CurrentUser } from '../auth/auth.guard';
import { ChatService } from './chat.service';

/** Mentor–student chat. Both sides use the same routes, keyed by the mentor_link id; ChatService decides who may do what. */
@AnyRole()
@Controller('chat')
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  @Get('threads')
  threads(@CurrentUser() uid: string) {
    return this.chat.threads(uid);
  }

  @Get(':linkId/messages')
  messages(@CurrentUser() uid: string, @Param('linkId', ParseIntPipe) linkId: number, @Query('before') before?: string, @Query('limit') limit?: string) {
    return this.chat.messages(uid, linkId, before, limit);
  }

  /**
   * The image of one message. The type comes from the checked first bytes, never from the client at download time.
   * `nosniff` and a sandboxing CSP keep a browser from treating the bytes as anything but a picture, even if the URL is opened directly.
   */
  @Get(':linkId/messages/:messageId/image')
  async image(@CurrentUser() uid: string, @Param('linkId', ParseIntPipe) linkId: number, @Param('messageId') messageId: string, @Res() res: Response) {
    const img = await this.chat.image(uid, linkId, messageId);
    res.set({
      'Content-Type': `image/${img.type}`,
      'Content-Length': String(img.bytes.length),
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, max-age=3600',
    });
    res.end(img.bytes);
  }

  @Post(':linkId/read')
  @HttpCode(200)
  read(@CurrentUser() uid: string, @Param('linkId', ParseIntPipe) linkId: number) {
    return this.chat.markRead(uid, linkId);
  }

  @Post(':linkId/messages')
  send(@CurrentUser() uid: string, @Param('linkId', ParseIntPipe) linkId: number, @Body() body: { body?: unknown; taskId?: unknown; image?: unknown }) {
    return this.chat.send(uid, linkId, body ?? {});
  }
}
