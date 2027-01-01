/** The same piece of work asked for again while it is still running (a double click, a second tab) shares the first result. */
export class Once {
  private readonly running = new Map<string, Promise<unknown>>();

  run<T>(key: string, work: () => Promise<T>): Promise<T> {
    const now = this.running.get(key) as Promise<T> | undefined;
    if (now) return now;
    const job = work().finally(() => this.running.delete(key));
    this.running.set(key, job);
    return job;
  }
}
