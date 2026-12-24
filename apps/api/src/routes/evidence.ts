import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../types.js';

const listQuery = z.object({
  watchlist: z.coerce.number().int().positive().optional(),
  entity: z.string().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0)
});

const collectBody = z.object({
  hitId: z.coerce.number().int().positive().optional(),
  itemId: z.coerce.number().int().positive().optional(),
  all: z.boolean().optional(),
  force: z.boolean().optional()
});

function normalizeEvidenceRow(r: Record<string, unknown>) {
  let matched: string[] = [];
  try {
    const x = JSON.parse(String(r.matched_terms ?? '[]'));
    matched = Array.isArray(x) ? x.map(String) : [];
  } catch { /* ignore */ }
  return {
    ...r,
    hit_id: Number(r.hit_id),
    item_id: Number(r.item_id),
    watchlist_id: Number(r.watchlist_id),
    score: Number(r.score ?? 0),
    matched_terms: matched,
    ip_in_china: r.ip_in_china === null || r.ip_in_china === undefined ? null : Number(r.ip_in_china) === 1,
    exposure_seconds: r.exposure_seconds === null || r.exposure_seconds === undefined ? null : Number(r.exposure_seconds),
    http_status: r.http_status === null || r.http_status === undefined ? null : Number(r.http_status),
    evidence_error: r.evidence_error ? String(r.evidence_error) : null
  };
}

export function registerEvidenceRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/evidence', async (req) => {
    const q = listQuery.parse(req.query);
    const res = deps.repo.listEvidence(q);
    return {
      total: res.total,
      pending: deps.repo.countPendingEvidence(),
      status: deps.evidence.status(),
      items: res.items.map(normalizeEvidenceRow)
    };
  });

  app.get('/api/evidence/status', async () => deps.evidence.status());

  app.post('/api/evidence/collect', async (req, reply) => {
    const body = collectBody.parse(req.body ?? {});
    try {
      if (body.all) {
        const ids = body.force
          ? deps.repo.listAllEvidenceItemIds(500)
          : deps.repo.listPendingEvidenceItemIds(500);
        const started = deps.evidence.startBatch(ids);
        return { ...started, status: deps.evidence.status() };
      }
      let itemId = body.itemId;
      if (!itemId && body.hitId) {
        const hit = deps.repo.getHitForEvidence(body.hitId);
        if (!hit) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'hit not found' } });
        itemId = Number(hit.item_id);
      }
      if (!itemId) return reply.code(400).send({ error: { code: 'BAD_REQUEST', message: 'itemId / hitId / all required' } });
      if (deps.evidence.isRunning()) {
        return reply.code(409).send({ error: { code: 'EVIDENCE_RUNNING', message: '取证任务进行中，请稍后再试' } });
      }
      const rec = await deps.evidence.collectItem(itemId);
      return { ok: true, itemId, evidence: rec };
    } catch (e) {
      return reply.code(500).send({ error: { code: 'EVIDENCE_FAILED', message: e instanceof Error ? e.message : String(e) } });
    }
  });

  app.get('/api/evidence/item/:itemId/screenshot', async (req, reply) => {
    const itemId = Number((req.params as { itemId: string }).itemId);
    const m = deps.repo.getMirror(itemId);
    const p = m ? String(m.screenshot_path || '') : '';
    if (!p || !fs.existsSync(p)) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'screenshot not found' } });
    reply.header('Cache-Control', 'no-store');
    reply.header('Content-Disposition', 'inline; filename="evidence-screenshot.png"');
    return reply.type('image/png').send(fs.readFileSync(p));
  });

  app.get('/api/evidence/item/:itemId/file', async (req, reply) => {
    const itemId = Number((req.params as { itemId: string }).itemId);
    const type = String((req.query as { type?: string }).type || 'text');
    const m = deps.repo.getMirror(itemId);
    const p = m ? String(type === 'html' ? (m.html_path || '') : (m.text_path || '')) : '';
    if (!p || !fs.existsSync(p)) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'file not found' } });
    reply.header('Cache-Control', 'no-store');
    if (type === 'html') {
      reply.header('Content-Disposition', 'inline; filename="evidence.html"');
      return reply.type('text/html; charset=utf-8').send(fs.readFileSync(p));
    }
    reply.header('Content-Disposition', 'inline; filename="evidence.txt"');
    return reply.type('text/plain; charset=utf-8').send(fs.readFileSync(p));
  });
}
