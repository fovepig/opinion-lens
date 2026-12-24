import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../types.js';

/** Server-Sent Events：告警数据变化时由服务端主动推送，前端无需手动刷新页面 */
export function registerEventRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/events', (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write('retry: 3000\n\n');
    let last = '';
    const tick = () => {
      try {
        const snap = deps.repo.alertEventSnapshot();
        if (snap !== last) {
          last = snap;
          res.write(`event: alerts\ndata: ${snap}\n\n`);
        } else {
          res.write(': ping\n\n');
        }
      } catch { /* ignore transient DB errors */ }
    };
    tick();
    const timer = setInterval(tick, 2000);
    req.raw.on('close', () => {
      clearInterval(timer);
      try { res.end(); } catch { /* ignore */ }
    });
  });
}
