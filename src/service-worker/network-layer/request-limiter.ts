type Task = { priority: number; run: () => void };

export class RequestLimiter {
  // Ограничивает число одновременных запросов. Задачи с большим приоритетом
  // выполняются первыми, при равном приоритете - в порядке добавления
  private activeCount = 0;
  private readonly queue: Task[] = [];

  constructor(private readonly maxParallel: number) {}

  async run<T>(fn: () => Promise<T>, priority = 0): Promise<T> {
    if (this.activeCount >= this.maxParallel) {
      await new Promise<void>((resolve) => {
        const index = this.queue.findIndex((t) => t.priority < priority);
        const task = { priority, run: resolve };
        if (index === -1) this.queue.push(task);
        else this.queue.splice(index, 0, task);
      });
    } else {
      this.activeCount++;
    }

    try {
      return await fn();
    } finally {
      // Передаём занятое место следующей задаче, либо освобождаем его
      const next = this.queue.shift();
      if (next) next.run();
      else this.activeCount--;
    }
  }
}
