import { randomBytes } from 'crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';

/** A random key kept in data/ (not in git), written by whoever needs it first. */
export function keyFile(name: string): string {
  const file = join(__dirname, '..', '..', '..', 'data', name);
  const read = () => readFileSync(file, 'utf8').trim();
  try {
    return read();
  } catch {
    mkdirSync(dirname(file), { recursive: true });
    try {
      writeFileSync(file, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
    } catch {
      /* another process wrote it in the meantime */
    }
    return read();
  }
}
