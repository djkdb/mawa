import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RemoteNotionProvider, parseFetch, parseSearch } from '../src/index.js';
// @ts-expect-error plain JS test helper
import { startFakeNotion } from '../../../e2e/fakes/fake-notion.mjs';

describe('parse', () => {
  it('search results in the real shape → cited pages; bold marks and --- separators cleaned; users dropped', () => {
    const r = parseSearch({ results: [
      { id: '3de2204e-5cc1-815c-b50d-cb106fe53830', title: '취업 특강 정리', url: 'https://app.notion.com/p/3de2204e5cc1815cb50dcb106fe53830?pvs=204', type: 'page', highlight: '🏆 해커톤·**공모전** --- **공모전** 준비', timestamp: '2026-09-17T07:42:00.000Z', path: '커리어' },
      { id: 'u1', title: 'someone', type: 'user' },
      { id: 'x', title: 'bad url', url: 'javascript:alert(1)', type: 'page' },
    ], type: 'workspace_search' });
    expect(r[0]).toEqual({ sourceId: 'notion:page:3de2204e-5cc1-815c-b50d-cb106fe53830', title: '취업 특강 정리', url: 'https://app.notion.com/p/3de2204e5cc1815cb50dcb106fe53830', kind: 'page', snippet: '🏆 해커톤·공모전 · 공모전 준비', date: '2026-09-17T07:42:00.000Z', path: '커리어' });
    expect(r).toHaveLength(1); // the user row and the id without hex digits are dropped
    expect(parseSearch('nope')).toEqual([]);
  });
  it('fetch: JSON with text, or plain Markdown; long pages are cut', () => {
    expect(parseFetch({ title: 'T', text: '# T\nbody', url: 'https://app.notion.com/p/abc' }, 'abcdef12')).toMatchObject({ title: 'T', text: '# T\nbody', truncated: false });
    expect(parseFetch('# 제목\n' + 'x'.repeat(7000), 'abcdef12')).toMatchObject({ title: '제목', truncated: true });
  });
});

describe('remote provider against a fake Notion MCP', () => {
  let fake: { url: string; calls: string[]; addToken: (t: string) => void; close: () => Promise<void> };
  beforeAll(async () => { fake = await startFakeNotion(); fake.addToken('n-ok'); });
  afterAll(() => fake.close());
  it('searches and reads; any other Notion tool is refused before it is sent', async () => {
    const p = new RemoteNotionProvider({ url: fake.url, token: 'n-ok' });
    const pages = await p.search('공모전', 5);
    expect(pages.map((x) => x.title)).toEqual(['[가짜] 공공데이터 공모전 준비']);
    const body = await p.fetch(pages[0]!.sourceId.replace('notion:page:', ''));
    expect(body.text).toMatch(/제출 마감 12월 20일/);
    await expect(p.call('notion-create-pages', { title: 'x' })).rejects.toThrow(/not a read tool/);
    expect(fake.calls).not.toContain('notion-create-pages');
    await p.close();
  });
});

describe('notion MCP server (demo, stdio)', () => {
  const client = new Client({ name: 't', version: '0' });
  beforeAll(async () => { await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../dist/index.js', import.meta.url)), '--mode=demo'], stderr: 'pipe' })); }, 20_000);
  afterAll(() => client.close());
  it('two read-only tools; sample notes', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['get_note', 'search_notes']);
    expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
    const r = (await client.callTool({ name: 'search_notes', arguments: { query: '마감' } })).structuredContent as { data: Array<{ title: string }> };
    expect(r.data.length).toBeGreaterThan(0);
    expect(r.data.every((p) => p.title.includes('(샘플)'))).toBe(true);
  });
});
