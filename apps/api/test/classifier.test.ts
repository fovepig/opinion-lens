import { describe, it, expect } from 'vitest';
import type { Watchlist } from '@opinion/shared';
import { classify } from '../src/services/classifier.js';

const w: Watchlist = {
  id: 1,
  name: '测试监控词',
  includeAny: ['延锋', 'yanfeng'],
  contextAny: ['数据泄露', '数据泄密', '泄露', '泄密', '勒索', 'leak', 'ransom', 'data leak', 'breach', '400g', '数据安全'],
  excludeAny: ['锁延锋'],
  strongMarkers: ['yanfeng-payorleak', 'yanfeng.tar.zst', '2dfcc828ce7388cd033c6d628a9eb41b2b15bc5f'],
  actorMarkers: ['ScarlettGroup'],
  enabled: true,
  createdAt: '2026-01-01T00:00:00.000Z'
};

describe('classify (generic)', () => {
  it('core on strong markers', () => {
    expect(classify('see https://rentry.co/yanfeng-payorleak', w).tier).toBe('core');
    expect(classify('magnet yanfeng.tar.zst 337.36 GB', w).tier).toBe('core');
    expect(classify('hash 2DFCC828CE7388CD033C6D628A9EB41B2B15BC5F', w).tier).toBe('core');
  });

  it('related on company + context (e.g. 400g/leak)', () => {
    const r = classify('延锋 400G 数据泄露 传闻', w);
    expect(r.tier).toBe('related');
    expect(r.matched).toContain('400g');
    expect(classify('延锋汽车遭勒索软件攻击', w).tier).toBe('related');
    expect(classify('Yanfeng data leak mentioned', w).tier).toBe('related');
  });

  it('actor when actorMarkers + context without company', () => {
    expect(classify('ScarlettGroup ransomware gang lists another victim', w).tier).toBe('actor');
  });

  it('noise otherwise and respects exclusions', () => {
    expect(classify('今天天气不错', w).tier).toBe('noise');
    expect(classify('郑州晚报 网络安全专家锁延锋 信息泄露', w).tier).toBe('noise');
  });

  it('actor-only mention without context is noise', () => {
    expect(classify('ScarlettGroup is a group', w).tier).toBe('noise');
  });
});
