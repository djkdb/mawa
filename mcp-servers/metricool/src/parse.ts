import type { BestTime, ContentPost } from '@mawa/shared';
export type { BestTime };

/**
 * Metricool's analytics tool answers with `{"rows": [[...], ...]}`: one array per post, values in the
 * order the metric field IDs were asked for, numbers as strings, the time as UTC `YYYYMMDDHHMMSS`
 * (checked against the time inside the Instagram media id). Field IDs from getAnalyticsAvailableMetrics.
 */
export const REEL_FIELDS = ['IGRE02', 'IGRE04', 'IGRE06', 'IGRE03', 'IGRE11', 'IGRE12', 'IGRE21', 'IGRE10', 'IGRE07', 'IGRE23'] as const;
export const POST_FIELDS = ['IGPO02', 'IGPO04', 'IGPO06', 'IGPO03', 'IGPO14', 'IGPO15', 'IGPO27', 'IGPO13', 'IGPO08', 'IGPO28', 'IGPO07'] as const;
const COLS = ['posted', 'id', 'url', 'text', 'reach', 'saved', 'shares', 'likes', 'comments', 'views', 'type'] as const;

const RIPE_HOURS = 72;
const int = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

export function metricoolTime(s: unknown): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(String(s ?? ''));
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.000Z` : null;
}

/** Caption → a title: its first line that has letters, without the hashtags. */
export function captionTitle(text: string): string {
  const line = text.split('\n').map((l) => l.replace(/#[^\s#]+/g, '').trim()).find((l) => /[\p{L}\p{N}]/u.test(l)) ?? '';
  return (line || '(캡션 없음)').slice(0, 80);
}

export function rowsToPosts(rows: unknown, kind: 'reel' | 'post', now: number): ContentPost[] {
  if (!Array.isArray(rows)) return [];
  const out: ContentPost[] = [];
  for (const r of rows) {
    if (!Array.isArray(r)) continue;
    const v = Object.fromEntries(COLS.map((c, i) => [c, r[i]])) as Record<(typeof COLS)[number], unknown>;
    const date = metricoolTime(v.posted);
    const id = String(v.id ?? '').replace(/[^\w.-]/g, '');
    if (!date || !id) continue;
    const reach = int(v.reach), saved = int(v.saved);
    const type = String(v.type ?? '').toUpperCase();
    out.push({
      sourceId: `metricool:media:${id.slice(0, 60)}`,
      title: captionTitle(String(v.text ?? '')),
      fmt: kind === 'reel' ? '릴스' : type.includes('CAROUSEL') ? '카드뉴스' : type.includes('VIDEO') ? '영상' : '게시물',
      date,
      url: /^https:\/\/(www\.)?instagram\.com\//.test(String(v.url)) ? String(v.url) : '',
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
