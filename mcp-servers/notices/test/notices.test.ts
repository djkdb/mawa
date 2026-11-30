import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebNoticesProvider, decodeBody, parseNotices, sourcesFromEnv } from '../src/index.js';

const now = new Date('2026-11-30T03:00:00Z');

describe('parseNotices', () => {
  it('reads a board table: longest link per row, date column, javascript links fall back to the board', () => {
    const html = `<table><tr><th>번호</th><th>제목</th><th>작성일</th></tr>
      <tr><td>공지</td><td class="subject"><a href="/bbs/view.do?id=10&amp;page=1">2027-1 수강신청 안내 (12월 9일 10시부터)</a></td><td>2026.11.28</td></tr>
      <tr><td>9</td><td><a href="javascript:fn_view('9')">국가장학금 2차 신청 (12월 3일 18시 마감)</a> <a href="#">1</a></td><td>2026-11-27</td></tr>
      <tr><td colspan="3">게시글이 없습니다</td></tr></table>`;
    const n = parseNotices(html, '학사', 'https://www.example.ac.kr/bbs/list.do', now);
    expect(n.map((x) => [x.title, x.date.slice(0, 10), x.url])).toEqual([
      ['2027-1 수강신청 안내 (12월 9일 10시부터)', '2026-11-28', 'https://www.example.ac.kr/bbs/view.do?id=10&page=1'],
      ['국가장학금 2차 신청 (12월 3일 18시 마감)', '2026-11-27', 'https://www.example.ac.kr/bbs/list.do'],
    ]);
    expect(n[1]!.due).toBe('2026-12-03T18:00:00+09:00');
    expect(n[0]!.sourceId).toMatch(/^notices:post:[0-9a-f]{16}$/);
  });
  it('reads RSS, and EUC-KR pages are decoded by their declared charset', () => {
    const rss = '<rss><channel><item><title><![CDATA[SW 공모전 모집]]></title><link>https://x.example/1</link><pubDate>Fri, 27 Nov 2026 01:00:00 GMT</pubDate></item></channel></rss>';
    expect(parseNotices(rss, '학과', 'https://x.example/rss', now)).toMatchObject([{ title: 'SW 공모전 모집', url: 'https://x.example/1', date: '2026-11-27T01:00:00.000Z' }]);
    const euc = new Uint8Array([0xc0, 0xe5, 0xc7, 0xd0]); // "장학" in EUC-KR
    expect(decodeBody(euc.buffer, 'text/html; charset=euc-kr')).toBe('장학');
  });
});

describe('WebNoticesProvider', () => {
  it('reports a blocked or empty board instead of hiding it; only http(s) sources are accepted', async () => {
    const p = new WebNoticesProvider([{ name: 'A', url: 'https://a.example/' }, { name: 'B', url: 'https://b.example/' }], (async (url: string) => new Response(String(url).includes('a.example') ? '<html><title>해외 접속 보안 확인</title></html>' : '<p>nothing</p>')) as typeof fetch);
    expect(await p.listBoards()).toMatchObject([{ name: 'A', ok: false, error: '접속이 차단됨 (해외 접속 차단·보안 확인 페이지)' }, { name: 'B', ok: false, count: 0 }]);
    expect(sourcesFromEnv({ NOTICE_SOURCES: '[{"name":"x","url":"file:///etc/passwd"},{"name":"y","url":"https://y.example"}]' })).toEqual([{ name: 'y', url: 'https://y.example/' }]);
  });
});

describe('notices MCP server (demo, stdio)', () => {
  const client = new Client({ name: 't', version: '0' });
  beforeAll(async () => { await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../dist/index.js', import.meta.url)), '--mode=demo'], stderr: 'pipe' })); }, 20_000);
  afterAll(() => client.close());
  it('lists two read-only tools and serves labelled sample notices, keyword-filtered', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['get_notices', 'list_boards']);
    expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
    const r = (await client.callTool({ name: 'get_notices', arguments: { keyword: '장학 수강' } })).structuredContent as { summary: string; data: Array<{ board: string }> };
    expect(r.data).toHaveLength(2);
    expect(r.data.every((n) => n.board.includes('(샘플)'))).toBe(true);
  });
});
