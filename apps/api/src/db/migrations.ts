import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SCHEMA_SQL } from './schema.js';

export type Db = DatabaseSync;

export function openDb(dbPath: string): Db {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA_SQL);
  // 轻量迁移：旧库的 watchlists 增加 actor_markers 列
  const cols = db.prepare('PRAGMA table_info(watchlists)').all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'actor_markers')) {
    db.exec("ALTER TABLE watchlists ADD COLUMN actor_markers TEXT NOT NULL DEFAULT '[]'");
  }
  if (!cols.some((c) => c.name === 'show_in_alerts')) {
    db.exec('ALTER TABLE watchlists ADD COLUMN show_in_alerts INTEGER NOT NULL DEFAULT 1');
  }
  if (!cols.some((c) => c.name === 'entities')) {
    db.exec("ALTER TABLE watchlists ADD COLUMN entities TEXT NOT NULL DEFAULT '[]'");
  }
  // hits.ack: 监控词命中告警是否已读（命中即告警）
  const hitCols = db.prepare('PRAGMA table_info(hits)').all() as Array<{ name: string }>;
  if (!hitCols.some((c) => c.name === 'ack')) {
    db.exec('ALTER TABLE hits ADD COLUMN ack INTEGER NOT NULL DEFAULT 0');
    db.exec('ALTER TABLE hits ADD COLUMN acked_at TEXT');
  }
  if (!hitCols.some((c) => c.name === 'entity')) {
    db.exec('ALTER TABLE hits ADD COLUMN entity TEXT');
  }
  // mirrors: 取证扩展列
  const mirrorCols = db.prepare('PRAGMA table_info(mirrors)').all() as Array<{ name: string }>;
  const mirrorAdds: Array<[string, string]> = [
    ['server_ip', 'TEXT'],
    ['ip_country', 'TEXT'],
    ['ip_country_code', 'TEXT'],
    ['ip_city', 'TEXT'],
    ['ip_isp', 'TEXT'],
    ['ip_in_china', 'INTEGER'],
    ['published_at', 'TEXT'],
    ['exposure_seconds', 'INTEGER'],
    ['evidence_error', 'TEXT']
  ];
  for (const [col, type] of mirrorAdds) {
    if (!mirrorCols.some((c) => c.name === col)) db.exec(`ALTER TABLE mirrors ADD COLUMN ${col} ${type}`);
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_hits_ack ON hits(ack)');
  // runs.status: running / success / failed
  const runCols = db.prepare('PRAGMA table_info(runs)').all() as Array<{ name: string }>;
  if (!runCols.some((c) => c.name === 'status')) {
    db.exec("ALTER TABLE runs ADD COLUMN status TEXT NOT NULL DEFAULT 'running'");
    db.exec(`UPDATE runs SET status = CASE
      WHEN finished_at IS NULL THEN 'running'
      WHEN error_text IS NOT NULL OR (source_count > 0 AND ok_count = 0) THEN 'failed'
      ELSE 'success' END`);
  }
  return db;
}
