import { compareSync, hashSync } from 'bcryptjs';
import { parentPort } from 'worker_threads';

// One bcrypt computation takes about 0.25 s of processor time; here it does not hold up the requests of everybody else.
parentPort?.on('message', (job: { id: number; password: string; hash?: string; cost?: number }) => {
  let result: string | boolean | null;
  try {
    result = job.hash !== undefined ? compareSync(job.password, job.hash) : hashSync(job.password, job.cost);
  } catch {
    result = null;
  }
  parentPort?.postMessage({ id: job.id, result });
});
