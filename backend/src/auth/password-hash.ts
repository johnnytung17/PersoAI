import { ServiceUnavailableException } from '@nestjs/common';
import { join } from 'path';
import { Worker } from 'worker_threads';

const WORKERS = 2;
const MAX_WAITING = 200;

type Result = string | boolean | null;
type Job = { id: number; message: { password: string; hash?: string; cost?: number }; done: (r: Result) => void };
type Lane = { worker: Worker; job: Job | null };

/**
 * bcrypt in worker threads, so that a flood of wrong logins cannot stop the whole API. Waiting jobs are taken in turn from
 * every caller (an address or an account), so someone sending hundreds only delays themselves.
 */
class PasswordHasher {
  private readonly lanes: Lane[] = [];
  private readonly waiting = new Map<string, Job[]>();
  private count = 0;
  private nextId = 1;

  run(caller: string, message: Job['message']): Promise<Result> {
    if (this.count >= MAX_WAITING) throw new ServiceUnavailableException('Máy chủ đang quá tải. Bạn thử lại sau ít phút nhé.');
    return new Promise((done) => {
      const queue = this.waiting.get(caller) ?? [];
      queue.push({ id: this.nextId++, message, done });
      this.waiting.set(caller, queue);
      this.count++;
      this.next();
    });
  }

  private next(): void {
    while (this.count) {
      const lane = this.lanes.find((l) => !l.job) ?? (this.lanes.length < WORKERS ? this.open() : null);
      if (!lane) return;
      const [caller, queue] = this.waiting.entries().next().value as [string, Job[]];
      const job = queue.shift() as Job;
      this.count--;
      // Back to the end of the line: the next turn belongs to another caller.
      this.waiting.delete(caller);
      if (queue.length) this.waiting.set(caller, queue);
      lane.job = job;
      lane.worker.ref();
      lane.worker.postMessage({ id: job.id, ...job.message });
    }
  }

  private open(): Lane {
    const lane: Lane = { worker: new Worker(join(__dirname, 'password-worker.js')), job: null };
    const finish = (result: Result) => {
      const job = lane.job;
      lane.job = null;
      lane.worker.unref(); // an idle worker does not keep the process (or a test) alive
      job?.done(result);
    };
    lane.worker.on('message', (m: { result: Result }) => {
      finish(m.result);
      this.next();
    });
    lane.worker.on('error', () => undefined); // followed by 'exit'
    lane.worker.on('exit', () => {
      this.lanes.splice(this.lanes.indexOf(lane), 1);
      finish(null);
      this.next();
    });
    this.lanes.push(lane);
    return lane;
  }
}

const hasher = new PasswordHasher();

export async function hashPassword(password: string, cost: number, caller: string): Promise<string> {
  const result = await hasher.run(caller, { password, cost });
  if (typeof result !== 'string') throw new Error('bcrypt failed');
  return result;
}

/** False as well for a stored value that is not a bcrypt hash. */
export async function checkHash(password: string, hash: string, caller: string): Promise<boolean> {
  return (await hasher.run(caller, { password, hash })) === true;
}
