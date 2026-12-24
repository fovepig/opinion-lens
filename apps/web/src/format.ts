function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function fallback(v: string, withYear: boolean): string {
  const s = String(v);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return s;
  if (withYear) return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}${m[6] ? `:${m[6]}` : ''}`;
  return `${m[2]}-${m[3]} ${m[4]}:${m[5]}`;
}

/** 本地时区短时间：MM-DD HH:mm */
export function fmtShort(v?: string | null): string {
  if (!v) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return String(v).slice(5);
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return fallback(v, false);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 本地时区完整时间：YYYY-MM-DD HH:mm:ss */
export function fmtFull(v?: string | null): string {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return fallback(v, true);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
