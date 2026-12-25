import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { today } from './common/dates';
import { publicGate } from './reminders/public-gate';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // First, so that a refused public request never has its body read or parsed.
  app.use(publicGate); // requests through a tunnel only reach /api/q/ (email buttons)
  app.disable('x-powered-by');
  // The API takes JSON only. A form on another web page could otherwise post here (e.g. sign the visitor in to someone
  // else's account), so form content types are refused, except on the email-button pages, which are plain forms.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api/q/') || !req.is(['urlencoded', 'multipart', 'text/plain'])) return next();
    res.status(415).json({ statusCode: 415, message: 'API chỉ nhận dữ liệu JSON.' });
  });
  // Documents are sent as base64 in JSON: a 20 MB file ≈ 27 MB string (the 20 MB limit is re-checked in DataService).
  app.useBodyParser('json', { limit: '28mb' });
  // Express 5 leaves req.body undefined when nothing was parsed; the controllers expect an object (as with Express 4).
  app.use((req: Request, _res: Response, next: NextFunction) => {
    req.body ??= {};
    next();
  });
  app.enableCors({
    origin: ['http://localhost:3000', 'http://127.0.0.1:3000'],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type'],
    credentials: true, // session login cookie
  });
  app.setGlobalPrefix('api');
  const port = Number(process.env.PORT) || 4000;
  await app.listen(port, '127.0.0.1'); // this machine only; phones come in through the tunnel (scripts/tunnel.ps1)
  // eslint-disable-next-line no-console
  console.log(`[ban-2 backend] http://localhost:${port}/api/health  (PY_URL=${process.env.PY_URL || 'http://localhost:5000'})`);
  // eslint-disable-next-line no-console
  console.log(`[ban-2 backend] Ngày hệ thống: ${today()}${process.env.DEMO_TODAY ? `  <-- đang bị ghim bởi biến môi trường DEMO_TODAY=${process.env.DEMO_TODAY}` : ' (ngày thật)'}`);
}

void bootstrap();
