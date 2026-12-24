import type { AppConfig } from './config.js';
import type { Repo } from './db/repo.js';
import type { DailyHotClient } from './services/dailyhot.client.js';
import type { AuthService } from './services/auth.js';
import type { Collector } from './services/collector.js';
import type { EvidenceService } from './services/evidence.js';
import type { Scheduler } from './services/scheduler.js';

export interface AppDeps {
  config: AppConfig;
  repo: Repo;
  client: DailyHotClient;
  auth: AuthService;
  collector: Collector;
  evidence: EvidenceService;
  scheduler: Scheduler;
}
