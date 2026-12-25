// Database credentials for local development. They live in the repo root `.env` (not committed), the same file docker compose reads.
// An explicit environment variable wins over the file.
import { readFileSync } from 'fs';
import { join } from 'path';

function fromRootEnv(name: string): string {
  try {
    const text = readFileSync(join(__dirname, '..', '..', '..', '.env'), 'utf8');
    return new RegExp(`^${name}=(.*)$`, 'm').exec(text)?.[1].trim() ?? '';
  } catch {
    return '';
  }
}

export function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const password = process.env.POSTGRES_PASSWORD || fromRootEnv('POSTGRES_PASSWORD') || 'persoai';
  return `postgresql://persoai:${encodeURIComponent(password)}@localhost:5432/persoai`;
}

export function sandboxPassword(): string {
  return process.env.SANDBOX_DB_PASSWORD || fromRootEnv('SANDBOX_DB_PASSWORD') || 'sv_sandbox_local';
}
