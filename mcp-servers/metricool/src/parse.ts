import type { BestTime, ContentPost, SocialNetwork } from '@mawa/shared';
export type { BestTime };

/**
 * Metricool's analytics tool answers with `{"rows": [[...], ...]}`: one array per post, values in the
 * order the metric field IDs were asked for, numbers as strings, the time as UTC `YYYYMMDDHHMMSS`
 * (checked against the time inside the Instagram media id). Field IDs from getAnalyticsAvailableMetrics.
 */
type Col = 'posted' | 'id' | 'url' | 'text' | 'reach' | 'saved' | 'shares' | 'likes' | 'comments' | 'views' | 'type';

/**
 * Per network and connector: which Metricool field ID holds each column (from getAnalyticsAvailableMetrics,
 * 2026-12). Only Instagram's answers were seen for real; the others use the same row format by contract
 * and are parsed defensively (time as YYYYMMDDHHMMSS or ISO).
 */
export interface Source { network: SocialNetwork; connector: string; fmt: string; urlHost: RegExp; fields: Partial<Record<Col, string>> }
export const SOURCES: Source[] = [
  { network: 'instagram', connector: 'reels', fmt: '릴스', urlHost: /^https:\/\/(www\.)?instagram\.com\//, fields: { posted: 'IGRE02', id: 'IGRE04', url: 'IGRE06', text: 'IGRE03', reach: 'IGRE11', saved: 'IGRE12', shares: 'IGRE21', likes: 'IGRE10', comments: 'IGRE07', views: 'IGRE23' } },
  { network: 'instagram', connector: 'posts', fmt: '게시물', urlHost: /^https:\/\/(www\.)?instagram\.com\//, fields: { posted: 'IGPO02', id: 'IGPO04', url: 'IGPO06', text: 'IGPO03', reach: 'IGPO14', saved: 'IGPO15', shares: 'IGPO27', likes: 'IGPO13', comments: 'IGPO08', views: 'IGPO28', type: 'IGPO07' } },
  { network: 'tiktok', connector: 'posts', fmt: '틱톡', urlHost: /^https:\/\/(www\.|vm\.)?tiktok\.com\//, fields: { posted: 'TKPO02', url: 'TKPO03', text: 'TKPO05', views: 'TKPO07', likes: 'TKPO08', comments: 'TKPO09', shares: 'TKPO10', reach: 'TKPO11' } },
  { network: 'youtube', connector: 'videos published in range', fmt: '유튜브', urlHost: /^https:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//, fields: { posted: 'YTVP02', id: 'YTVP04', url: 'YTVP05', text: 'YTVP17', views: 'YTVP06', likes: 'YTVP09', comments: 'YTVP11', shares: 'YTVP12' } },
  { network: 'threads', connector: 'posts', fmt: '스레드', urlHost: /^https:\/\/(www\.)?threads\.(net|com)\//, fields: { posted: 'THPO02', id: 'THPO04', url: 'THPO06', text: 'THPO03', views: 'THPO08', likes: 'THPO09', comments: 'THPO10', shares: 'THPO13', type: 'THPO07' } },
];
export const metricsOf = (src: Source) => Object.values(src.fields);
/** Kept for callers that ask for Instagram only. */
export const REEL_FIELDS = metricsOf(SOURCES[0]!);
export const POST_FIELDS = metricsOf(SOURCES[1]!);

const RIPE_HOURS = 72;
const int = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

export function metricoolTime(s: unknown): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(String(s ?? ''));
  if (m) return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.000Z`;
  // Other connectors may send ISO; a string without an offset is read as UTC like the compact form.
  const iso = String(s ?? '');
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(iso)) { const t = Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : `${iso}Z`); return Number.isFinite(t) ? new Date(t).toISOString() : null; }
  return null;
}

/** Caption → a title: its first line that has letters, without the hashtags. */
export function captionTitle(text: string): string {
  const line = text.split('\n').map((l) => l.replace(/#[^\s#]+/g, '').trim()).find((l) => /[\p{L}\p{N}]/u.test(l)) ?? '';
  return (line || '(캡션 없음)').slice(0, 80);
}

export function rowsToPosts(rows: unknown, source: Source | 'reel' | 'post', now: number): ContentPost[] {
  const src = source === 'reel' ? SOURCES[0]! : source === 'post' ? SOURCES[1]! : source;
  if (!Array.isArray(rows)) return [];
  const cols = Object.keys(src.fields) as Col[];
  const out: ContentPost[] = [];
  for (const r of rows) {
    if (!Array.isArray(r)) continue;
    const v = Object.fromEntries(cols.map((c, i) => [c, r[i]])) as Partial<Record<Col, unknown>>;
    const date = metricoolTime(v.posted);
    const url = src.urlHost.test(String(v.url ?? '')) ? String(v.url) : '';
    const id = String(v.id ?? '').replace(/[^\w.-]/g, '') || url.replace(/^https?:\/\//, '').replace(/[^\w.-]/g, '_');
    if (!date || !id) continue;
    const reach = int(v.reach), saved = int(v.saved);
    const type = String(v.type ?? '').toUpperCase();
    out.push({
      sourceId: `metricool:media:${src.network === 'instagram' ? '' : `${src.network}-`}${id.slice(0, 60)}`,
      network: src.network,
      title: captionTitle(String(v.text ?? '')),
      fmt: src.network === 'instagram' && src.connector === 'posts' ? (type.includes('CAROUSEL') ? '카드뉴스' : type.includes('VIDEO') ? '영상' : '게시물') : src.fmt,
      date,
      url,
      reach, views: int(v.views), saved, shares: int(v.shares), comments: int(v.comments), likes: int(v.likes),
      saveRate: reach && saved !== null ? Math.round((10000 * saved) / reach) / 100 : null,
      ripe: now - Date.parse(date) >= RIPE_HOURS * 3_600_000,
    });
  }
  return out;
}

/**
 * getBestTimeToPostByNetwork → the best hours per day. Answer: `{"data":[{dayOfWeek, bestTimesByHour:
 * [{hourOfDay, value}]}]}` with dayOfWeek 1 = Monday … 7 = Sunday and hours in the asked timezone.
 * Days are matched to calendar dates from `fromDay` (YYYY-MM-DD in that timezone).
 */
export function bestTimes(data: unknown, fromDay: string, perDay = 3, offsetHours = 9): BestTime[] {
  const days = (data as { data?: Array<{ dayOfWeek?: number; bestTimesByHour?: Array<{ hourOfDay?: number; value?: number }> }> })?.data;
  if (!Array.isArray(days)) return [];
  const start = Date.parse(`${fromDay}T00:00:00Z`);
  const out: BestTime[] = [];
  for (const d of days) {
    const dow = Number(d.dayOfWeek);
    if (!(dow >= 1 && dow <= 7)) continue;
    // The first date on/after fromDay with this weekday (getUTCDay: 0 = Sunday).
    const startDow = new Date(start).getUTCDay() || 7;
    const date = new Date(start + (((dow - startDow + 7) % 7) * 86_400_000)).toISOString().slice(0, 10);
    const hours = (d.bestTimesByHour ?? []).filter((h) => Number.isInteger(h.hourOfDay) && typeof h.value === 'number').sort((a, b) => b.value! - a.value!).slice(0, perDay);
    hours.forEach((h, i) => {
      const hh = String(h.hourOfDay).padStart(2, '0');
      out.push({ sourceId: `metricool:besttime:${date}T${hh}`, date: new Date(Date.parse(`${date}T${hh}:00:00Z`) - offsetHours * 3_600_000).toISOString(), day: date, hour: h.hourOfDay!, value: h.value!, rank: i + 1 });
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.rank - b.rank);
}
