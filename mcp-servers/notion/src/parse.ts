/**
 * Notion's MCP server: `notion-search` answers {results: [{id, title, url, type, highlight, timestamp,
 * path}], type} (seen for real, 2026-12); `notion-fetch` returns a page as Notion-flavoured Markdown
 * (shape not seen here, so read defensively: JSON with a text-like field, or plain text).
 */
export interface NotePage { sourceId: string; title: string; url: string; kind: string; snippet: string; date: string; path: string }
export interface NoteBody { sourceId: string; title: string; url: string; text: string; truncated: boolean }

const clean = (s: string) => s.replace(/\*\*/g, '').replace(/\s*---\s*/g, ' · ').replace(/\s+/g, ' ').trim();
const notionUrl = (u: unknown) => (typeof u === 'string' && /^https:\/\/(app\.|www\.)?notion\.(so|com)\//.test(u) ? u.replace(/\?pvs=\d+$/, '') : '');

export function parseSearch(raw: unknown): NotePage[] {
  const results = (raw as { results?: unknown[] })?.results;
  if (!Array.isArray(results)) return [];
  return results.flatMap((x) => {
    const r = x as Record<string, unknown>;
    const id = String(r['id'] ?? '').replace(/[^0-9a-f-]/gi, '');
    if (!id || r['type'] === 'user') return [];
    return [{ sourceId: `notion:page:${id}`, title: String(r['title'] ?? '(제목 없음)').slice(0, 120), url: notionUrl(r['url']), kind: String(r['type'] ?? 'page'), snippet: clean(String(r['highlight'] ?? '')).slice(0, 300), date: typeof r['timestamp'] === 'string' ? r['timestamp'] : '', path: String(r['path'] ?? '').slice(0, 80) }];
  });
}

export const MAX_BODY = 6000;
export function parseFetch(raw: unknown, id: string): NoteBody {
  let text = '';
  let title = '';
  let url = '';
  if (typeof raw === 'string') text = raw;
  else if (raw && typeof raw === 'object') {
    const r = raw as Record<string, unknown>;
    text = String(r['text'] ?? r['markdown'] ?? r['content'] ?? '');
    title = String(r['title'] ?? '');
    url = notionUrl(r['url']);
  }
  if (!title) title = /<page[^>]*title="([^"]+)"/.exec(text)?.[1] ?? /^#\s+(.+)$/m.exec(text)?.[1] ?? '(제목 없음)';
  return { sourceId: `notion:page:${id.replace(/[^0-9a-f-]/gi, '')}`, title: title.slice(0, 120), url, text: text.slice(0, MAX_BODY), truncated: text.length > MAX_BODY };
}
