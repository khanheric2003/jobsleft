/**
 * Lightweight FIFO concurrency queue for host-local Ollama calls on Raspberry Pi.
 * Prevents multiple concurrent users from overloading RAM or timing out simultaneously.
 */
export class LlmConcurrencyQueue {
  private readonly maxConcurrent: number;
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(maxConcurrent = 2) {
    this.maxConcurrent = Math.max(1, maxConcurrent);
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrent) {
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve);
      });
    }
    this.active += 1;
    try {
      return await task();
    } finally {
      this.active -= 1;
      const next = this.waiters.shift();
      if (next) next();
    }
  }

  getStats(): { active: number; queued: number; maxConcurrent: number } {
    return {
      active: this.active,
      queued: this.waiters.length,
      maxConcurrent: this.maxConcurrent,
    };
  }
}

const envLimit = Number(process.env.MAX_CONCURRENT_LLM_JOBS);
export const hostLlmQueue = new LlmConcurrencyQueue(
  Number.isFinite(envLimit) && envLimit >= 1 ? Math.floor(envLimit) : 2,
);

export function isHostOllamaUrl(baseUrl: string): boolean {
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(baseUrl.trim());
}

export function withHostLlmSlot<T>(
  isHostOllama: boolean,
  task: () => Promise<T>,
): Promise<T> {
  return isHostOllama ? hostLlmQueue.run(task) : task();
}
