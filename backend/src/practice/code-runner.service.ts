import { HttpException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { spawn } from 'child_process';
import { randomBytes } from 'crypto';

// Runs student code in a throwaway Docker container: no network, no root, read-only file system, capped memory, CPU,
// processes, time and output. The container only ever receives the source and one input at a time; expected outputs stay here.

export type CodeLanguage = 'python' | 'java' | 'cpp';
export const CODE_LANGUAGES: CodeLanguage[] = ['python', 'java', 'cpp'];

type Spec = { image: string; file: string; memory: string; seconds: number; compile?: string[]; run: string[] };

const SPECS: Record<CodeLanguage, Spec> = {
  python: { image: 'python:3.13-alpine', file: 'main.py', memory: '128m', seconds: 3, run: ['python', 'main.py'] },
  java: {
    image: 'eclipse-temurin:21-jdk-alpine',
    file: 'Main.java',
    memory: '384m',
    seconds: 5,
    compile: ['javac', '-J-Xmx192m', '-J-Djava.io.tmpdir=/work', '-encoding', 'utf8', 'Main.java'],
    run: ['java', '-Xmx128m', '-XX:+UseSerialGC', '-Djava.io.tmpdir=/work', '-cp', '.', 'Main'],
  },
  cpp: { image: 'gcc:14', file: 'main.cpp', memory: '512m', seconds: 2, compile: ['g++', '-std=c++17', '-O1', '-o', 'main', 'main.cpp'], run: ['./main'] },
};

const COMPILE_SECONDS = 25;
const OUTPUT_LIMIT = 64 * 1024;
const PARALLEL = 2;

export type ExecStatus = 'ok' | 'error' | 'timeout' | 'output';
export type ExecResult = { status: ExecStatus; stdout: string; stderr: string; ms: number };
export type CodeRun = { compileError: string | null; results: ExecResult[] };

type Raw = { code: number | null; stdout: string; stderr: string; overflow: boolean; timedOut: boolean };

/** One `docker` call with a time limit and a cap on what is read back. No shell is involved on the host. */
function docker(args: string[], input: string, ms: number): Promise<Raw> {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { windowsHide: true });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let size = 0;
    let overflow = false;
    let timedOut = false;
    const take = (into: Buffer[]) => (chunk: Buffer) => {
      if (overflow) return;
      size += chunk.length;
      if (size > OUTPUT_LIMIT) {
        overflow = true;
        child.kill();
      } else into.push(chunk);
    };
    child.stdout.on('data', take(out));
    child.stderr.on('data', take(err));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, ms);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8'), overflow, timedOut });
    });
    child.stdin.on('error', () => undefined); // the program may exit without reading its input
    child.stdin.end(input);
  });
}

@Injectable()
export class CodeRunnerService {
  private running = 0;
  private readonly waiting: (() => void)[] = [];
  private readonly users = new Set<string>();

  /** Compile (when the language needs it) and run the program once per input. One run at a time per student. */
  async run(userId: string, language: CodeLanguage, source: string, inputs: string[]): Promise<CodeRun> {
    if (process.env.CODE_RUNNER === 'off') throw new ServiceUnavailableException('Chạy code đang tắt trên máy chủ này.');
    if (this.users.has(userId)) throw new HttpException('Code trước của bạn vẫn đang chạy.', 429);
    this.users.add(userId);
    try {
      if (this.running >= PARALLEL) await new Promise<void>((go) => this.waiting.push(go));
      else this.running++;
      try {
        return await this.inContainer(SPECS[language], source, inputs);
      } finally {
        const next = this.waiting.shift();
        if (next) next();
        else this.running--;
      }
    } finally {
      this.users.delete(userId);
    }
  }

  private async inContainer(spec: Spec, source: string, inputs: string[]): Promise<CodeRun> {
    const name = `persoai-run-${randomBytes(8).toString('hex')}`;
    const unavailable = () => new ServiceUnavailableException(`Chưa chạy được code: cần mở Docker và tải image ${spec.image}.`);
    try {
      const started = await docker(
        [
          'run', '-d', '--rm', '--pull', 'never', '--name', name,
          '--network', 'none', '--memory', spec.memory, '--memory-swap', spec.memory, '--cpus', '1', '--pids-limit', '128',
          '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--user', '65534:65534',
          '--read-only', '--tmpfs', '/work:rw,exec,nosuid,size=64m,mode=1777', '-w', '/work', '-e', 'HOME=/work', '-e', 'TMPDIR=/work',
          spec.image, 'sleep', '180',
        ],
        '',
        20_000,
      ).catch(() => null);
      if (!started || started.code !== 0) throw unavailable();
      const put = await docker(['exec', '-i', name, 'sh', '-c', `cat > ${spec.file}`], source, 10_000);
      if (put.code !== 0) throw unavailable();
      if (spec.compile) {
        const c = await this.exec(name, spec.compile, '', COMPILE_SECONDS);
        if (c.status !== 'ok') {
          const why = c.status === 'timeout' ? 'Biên dịch quá lâu nên bị dừng.' : (c.stderr || c.stdout).slice(0, 4000);
          return { compileError: why, results: [] };
        }
      }
      const results: ExecResult[] = [];
      for (const input of inputs) {
        const r = await this.exec(name, spec.run, input, spec.seconds);
        results.push(r);
        if (r.status === 'timeout' || r.status === 'output') break; // the rest would only repeat the wait
      }
      return { compileError: null, results };
    } finally {
      await docker(['rm', '-f', name], '', 20_000).catch(() => undefined);
    }
  }

  private async exec(name: string, command: string[], input: string, seconds: number): Promise<ExecResult> {
    const t0 = Date.now();
    const r = await docker(['exec', '-i', name, 'timeout', '-s', 'KILL', String(seconds), ...command], input, (seconds + 5) * 1000);
    const ms = Date.now() - t0;
    // 137 = killed: by `timeout` when the time is used up, otherwise by the memory limit.
    const status: ExecStatus = r.overflow ? 'output' : r.timedOut || (r.code === 137 && ms >= seconds * 1000) ? 'timeout' : r.code === 0 ? 'ok' : 'error';
    const stderr = r.code === 137 && status === 'error' ? `${r.stderr}\nChương trình bị dừng (thường do dùng quá bộ nhớ).`.trim() : r.stderr;
    return { status, stdout: r.stdout, stderr: stderr.slice(0, 4000), ms };
  }
}
