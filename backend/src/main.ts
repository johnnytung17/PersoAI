import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { readCookie } from './auth/auth.guard';
import { AuthService, SESSION_COOKIE } from './auth/auth.service';
import { jsonBody } from './common/body-limit';
import { today } from './common/dates';
import { aiUrl } from './llm/ai-service';
import { publicGate } from './reminders/public-gate';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // First, so that a refused public request never has its body read or parsed.
  app.use(publicGate); // requests through a tunnel only reach /api/q/ (email buttons)
  app.disable('x-powered-by');
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  // The API takes JSON only. A form on another web page could otherwise post here (e.g. sign the visitor in to someone
  // else's account), so form content types are refused, except on the email-button pages, which are plain forms.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api/q/') || !req.is(['urlencoded', 'multipart', 'text/plain'])) return next();
    res.status(415).json({ statusCode: 415, message: 'API chỉ nhận dữ liệu JSON.' });
  });
  const auth = app.get(AuthService);
  app.use(jsonBody((req) => auth.readToken(readCookie(req.headers.cookie, SESSION_COOKIE)) !== null));
  // Express 5 leaves req.body undefined when nothing was parsed; the controllers expect an object (as with Express 4).
  app.use((req: Request, _res: Response, next: NextFunction) => {
    req.body ??= {};
    next();
  });
  app.enableCors({
    origin: ['http://localhost:3000', 'http://127.0.0.1:3000'],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-Long-Request'],
    credentials: true, // session login cookie
  });
  app.setGlobalPrefix('api');
  const port = Number(process.env.PORT) || 4000;
  await app.listen(port, '127.0.0.1'); // this machine only; phones come in through the tunnel (scripts/tunnel.ps1)
  const log = new Logger('Bootstrap');
  log.log(`PersoAI API listening on http://localhost:${port}/api (health check: /api/health)`);
  log.log(`AI service: ${aiUrl()}`);
  if (process.env.DEMO_TODAY) log.warn(`Date is pinned to ${today()} by DEMO_TODAY`);
}

void bootstrap();
