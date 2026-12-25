import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { today } from './common/dates';
import { publicGate } from './reminders/public-gate';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Documents are sent as base64 in JSON: a 20 MB file ≈ 27 MB string (the 20 MB limit is re-checked in DataService).
  app.useBodyParser('json', { limit: '28mb' });
  app.use(publicGate); // requests through a tunnel only reach /api/q/ (email buttons)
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
