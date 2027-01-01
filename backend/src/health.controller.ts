import { Controller, Get } from '@nestjs/common';
import { Public } from './auth/auth.guard';
import { DbService } from './db/db.service';

@Controller('health')
export class HealthController {
  constructor(private readonly db: DbService) {}

  @Public()
  @Get()
  async health(): Promise<{ status: string; service: string; database: string; time: string }> {
    const connected = await this.db.alive();
    return {
      status: connected ? 'ok' : 'degraded', // the process answers, but nothing that needs data works
      service: 'persoai-backend',
      database: connected ? 'postgresql: connected' : 'postgresql: unavailable',
      time: new Date().toISOString(),
    };
  }
}
