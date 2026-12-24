import cron, { type ScheduledTask } from 'node-cron';
import type { AppConfig } from '../config.js';
import type { Collector } from './collector.js';

export class Scheduler {
  private task: ScheduledTask | null = null;
  private lastError: string | null = null;
  private cronTicks = 0;

  constructor(private readonly collector: Collector, private readonly config: AppConfig) {}

  start(): void {
    if (!cron.validate(this.config.collectCron)) {
      throw new Error(`invalid COLLECT_CRON: ${this.config.collectCron}`);
    }
    this.task = cron.schedule(this.config.collectCron, () => {
      if (this.collector.isRunning()) return;
      this.cronTicks++;
      const every = Math.max(1, this.config.wechatCronEvery ?? 2);
      const includeWechat = this.config.wechatCollect && this.cronTicks % every === 0;
      this.collector.runOnce('cron', { includeWechat }).catch((e) => {
        this.lastError = e instanceof Error ? e.message : String(e);
        console.error('[scheduler] collection failed:', this.lastError);
      });
    });
    if (this.config.collectOnStart) {
      setImmediate(() => {
        if (this.collector.isRunning()) return;
        this.collector.runOnce('startup', { includeWechat: false }).catch((e) => {
          this.lastError = e instanceof Error ? e.message : String(e);
          console.error('[scheduler] startup collection failed:', this.lastError);
        });
      });
    }
  }

  stop(): void {
    this.task?.stop();
    this.task = null;
  }

  status() {
    return {
      schedule: this.config.collectCron,
      running: this.collector.isRunning(),
      lastError: this.lastError,
      wechatEvery: this.config.wechatCronEvery ?? 2,
      cronTicks: this.cronTicks
    };
  }
}
