import { clockNow } from '@mawa/shared';
import { decodeBody, parseNotices } from '../parse.js';
import type { Board, Notice, NoticesProvider } from '../types.js';

export interface NoticeSource { name: string; url: string }

/** NOTICE_SOURCES='[{"name":"학사","url":"https://…"}]' — the boards the user added in the app. http(s) only. */
export function sourcesFromEnv(env = process.env): NoticeSource[] {
  const raw = env['NOTICE_SOURCES'];
  if (!raw) return [];
  const list = JSON.parse(raw) as unknown;
  if (!Array.isArray(list)) throw new Error('NOTICE_SOURCES must be a JSON array');
  return list.flatMap((x) => {
    const s = x as Partial<NoticeSource>;
    if (typeof s.name !== 'string' || typeof s.url !== 'string') return [];
    const u = new URL(s.url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? [{ name: s.name.slice(0, 30), url: u.toString() }] : [];
  });
}

/**
 * Reads public board pages (or RSS) directly. One GET per board per call, a 15 s timeout, a browser
 * user agent; a board that fails is reported by list_boards, not hidden.
 */
export class WebNoticesProvider implements NoticesProvider {
  constructor(private readonly sources = sourcesFromEnv(), private readonly fetchImpl: typeof fetch = fetch) {
    if (!sources.length) throw new Error('No notice boards configured (add one in the app: 연결 → 공지)');
  }

  private async board(s: NoticeSource): Promise<{ notices: Notice[]; error?: string }> {
    try {
      const res = await this.fetchImpl(s.url, { headers: { 'user-agent': 'Mozilla/5.0 (mawa notice reader)', accept: 'text/html,application/xhtml+xml,application/rss+xml,*/*' }, signal: AbortSignal.timeout(15_000) });
      if (!res.ok) return { notices: [], error: `HTTP ${res.status}` };
      const body = decodeBody(await res.arrayBuffer(), res.headers.get('content-type'));
      if (/해외\s*접속|access denied|captcha/i.test(body.slice(0, 4000)) && !/<(tr|item|entry)/i.test(body)) return { notices: [], error: '접속이 차단됨 (해외 접속 차단·보안 확인 페이지)' };
      return { notices: parseNotices(body, s.name, s.url, new Date(clockNow())) };
    } catch (err) {
      return { notices: [], error: (err as Error).name === 'TimeoutError' ? '15초 안에 응답 없음' : (err as Error).message };
    }
  }

  async getNotices({ since, board, keyword, limit }: { since: string; board?: string; keyword?: string; limit: number }): Promise<Notice[]> {
    const picked = this.sources.filter((s) => !board || s.name === board);
    const all = (await Promise.all(picked.map((s) => this.board(s)))).flatMap((b) => b.notices);
    const words = keyword?.split(/\s+|,|\|/).filter(Boolean) ?? [];
    return all.filter((n) => n.date >= since && (!words.length || words.some((w) => n.title.includes(w)))).sort((a, b) => b.date.localeCompare(a.date)).slice(0, limit);
  }

  async listBoards(): Promise<Board[]> {
    return Promise.all(this.sources.map(async (s) => { const r = await this.board(s); return { name: s.name, url: s.url, ok: !r.error && r.notices.length > 0, count: r.notices.length, ...(r.error ? { error: r.error } : !r.notices.length ? { error: '글 목록을 찾지 못함 (주소가 게시판 목록 페이지인지 확인)' } : {}) }; }));
  }
}
