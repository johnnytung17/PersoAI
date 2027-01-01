import { ArgumentsHost, Catch, HttpException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Response } from 'express';

/**
 * Values PostgreSQL cannot store (class 22: a date that does not exist, a number that is too large, a NUL character…)
 * come from the request, so they are answered with 400 instead of 500. Everything else keeps the usual handling.
 */
@Catch()
export class BadInputFilter extends BaseExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    const code = (error as { code?: unknown } | null)?.code;
    if (!(error instanceof HttpException) && typeof code === 'string' && /^22[0-9A-Z]{3}$/.test(code)) {
      const res = host.switchToHttp().getResponse<Response>();
      if (!res.headersSent) {
        res.status(400).json({ statusCode: 400, message: 'Dữ liệu gửi lên không hợp lệ (ngày, số hoặc ký tự không dùng được).' });
        return;
      }
    }
    super.catch(error, host);
  }
}
