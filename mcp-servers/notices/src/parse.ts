import { createHash } from 'node:crypto';
import { extractDates } from '@mawa/shared';
import type { Notice } from './types.js';

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·' };
export const decodeEntities = (s: string) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e.toLowerCase()] ?? m));
const text = (html: string) => decodeEntities(html.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/** "2026-11-28", "2026.11.28", "26.11.28" → ISO at 09:00 KST. */
function postDate(s: string): string | null {
  const m = s.match(/(20\d{2}|\d{2})[.\-/]\s?(\d{1,2})[.\-/]\s?(\d{1,2})/);
  if (!m) return null;
  const y = m[1]!.length === 2 ? 2000 + Number(m[1]) : Number(m[1]);
  const iso = `${y}-${m[2]!.padStart(2, '0')}-${m[3]!.padStart(2, '0')}T09:00:00+09:00`;
  return Number.isNaN(Date.parse(iso)) ? null : new Date(iso).toISOString();
}

const idOf = (board: string, title: string, date: string) => `notices:post:${createHash('sha256').update(`${board}|${title}|${date.slice(0, 10)}`).digest('hex').slice(0, 16)}`;

/**
 * A notice list from any board page: RSS/Atom when the URL is a feed, else table rows / list items
 * with a link and a date. Boards that open posts with javascript: get the board URL as the link.
 * Deadlines are read from the title with the same Korean date rules as the trackers.
 */
export function parseNotices(body: string, board: string, pageUrl: string, now: Date): Notice[] {
  const out: Notice[] = [];
  const due = (title: string) => extractDates(title, now).find((d) => /마감|제출|코딩/.test(d.label))?.at ?? extractDates(title, now)[0]?.at ?? null;
  if (/<(rss|feed|rdf:RDF)[\s>]/i.test(body)) {
    for (const m of body.matchAll(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi)) {
      const block = m[0];
      const title = text(block.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '');
      const link = decodeEntities(block.match(/<link[^>]*href="([^"]+)"/i)?.[1] ?? text(block.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1] ?? ''));
      const when = text(block.match(/<(pubDate|updated|published|dc:date)[^>]*>([\s\S]*?)<\/\1>/i)?.[2] ?? '');
      const date = when ? (Number.isNaN(Date.parse(when)) ? postDate(when) : new Date(when).toISOString()) : null;
      if (!title || !date) continue;
      out.push({ sourceId: idOf(board, title, date), board, title, date, url: link || pageUrl, due: due(title) });
    }
    return out;
  }
  for (const m of body.matchAll(/<(tr|li)[\s>][\s\S]*?<\/\1>/gi)) {
    const row = m[0];
    const date = postDate(text(row).replace(/(\d)\s+\.\s*(\d)/g, '$1.$2'));
    if (!date) continue;
    // The longest link text in the row is the title (rows also carry page numbers, file icons…).
    let best: { href: string; title: string } | null = null;
    for (const a of row.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
      const t = text(a[2] ?? '');
      if (t.length < 4) continue;
      if (!best || t.length > best.title.length) best = { href: decodeEntities(a[1]?.match(/href\s*=\s*["']([^"']*)["']/i)?.[1] ?? ''), title: t };
    }
    if (!best) continue;
    let url = pageUrl;
    if (best.href && !/^(javascript:|#)/i.test(best.href)) { try { url = new URL(best.href, pageUrl).toString(); } catch { /* keep the board url */ } }
    out.push({ sourceId: idOf(board, best.title, date), board, title: best.title.replace(/^(공지|NEW|new|N)\s+/, ''), date, url, due: due(best.title) });
  }
  return out;
}

/** Korean university sites still serve EUC-KR; honour the declared charset. */
export function decodeBody(buf: ArrayBuffer, contentType: string | null): string {
  const head = new TextDecoder('latin1').decode(buf.slice(0, 2048));
  const cs = (contentType?.match(/charset=([\w-]+)/i)?.[1] ?? head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ?? head.match(/encoding=["']([\w-]+)/i)?.[1] ?? 'utf-8').toLowerCase();
  try { return new TextDecoder(cs === 'ks_c_5601-1987' ? 'euc-kr' : cs).decode(buf); } catch { return new TextDecoder('utf-8').decode(buf); }
}
