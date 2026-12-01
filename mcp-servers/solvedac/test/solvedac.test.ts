import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSolvedacProvider, parseDays, parseProfile, solvedacToday, tierName } from '../src/index.js';

describe('parse', () => {
  it('tier numbers to names (0 Unrated … 30 Ruby I, 31 Master)', () => {
    expect([0, 1, 5, 6, 12, 20, 30, 31].map(tierName)).toEqual(['Unrated', 'Bronze V', 'Bronze I', 'Silver V', 'Gold IV', 'Platinum I', 'Ruby I', 'Master']);
    expect(parseProfile({ handle: 'zun', tier: 12, rating: 1388, solvedCount: 412, class: 3, maxStreak: 41, currentStreak: 12, streakCountedToday: false })).toMatchObject({ sourceId: 'solvedac:user:zun', tierName: 'Gold IV', solvedCount: 412, currentStreak: 12, countedToday: false });
    expect(parseProfile({ handle: 'new', tier: null }).tierName).toBe('Unrated');
    expect(() => parseProfile({})).toThrow(/handle/);
  });
  it('the request is bounded by the solved.ac day (06:00 KST)', () => {
    expect(solvedacToday(Date.parse('2026-12-01T20:59:00Z'))).toBe('2026-12-01'); // 05:59 KST Dec 2 → still Dec 1
    expect(solvedacToday(Date.parse('2026-12-01T21:00:00Z'))).toBe('2026-12-02'); // 06:00 KST
  });
  it('v4 activity/days: solved.ac says whether today counted; freezes are kept; days after today ignored', () => {
    const r = { from: '2026-11-26', to: '2026-12-01', days: [{ day: '2026-11-30', solvedCount: 2, freezeUsed: false }, { day: '2026-11-29', solvedCount: 0, freezeUsed: true }, { day: '2026-11-28', solvedCount: 1 }, { day: '2026-12-02', solvedCount: 9 }], currentStreak: 3, maxStreak: 41, countedToday: false };
    const s = parseDays(r, '2026-12-01');
    expect(s).toMatchObject({ today: '2026-12-01', solvedToday: 0, countedToday: false, currentStreak: 3, longestStreak: 41 });
    expect(s.days.map((d) => [d.day, d.solved, d.frozen])).toEqual([['2026-11-30', 2, false], ['2026-11-29', 0, true], ['2026-11-28', 1, false]]);
    expect(parseDays({ ...r, days: [{ day: '2026-12-01', solvedCount: 3 }], countedToday: true }, '2026-12-01')).toMatchObject({ solvedToday: 3 });
    expect(parseDays({ days: [], countedToday: true }, '2026-12-01')).toMatchObject({ solvedToday: 1 });
    expect(parseDays({}, '2026-12-01')).toMatchObject({ currentStreak: null, solvedToday: null, days: [] });
  });
});

describe('WebSolvedacProvider', () => {
  it('a Cloudflare challenge page and an unknown handle say what happened', async () => {
    const creds = { clientId: 'cid', clientSecret: 'secret' };
    const cf = new WebSolvedacProvider({ handle: 'zun', ...creds, fetch: (async () => new Response('<!DOCTYPE html><html><head><title>Attention Required! | Cloudflare</title>', { status: 403 })) as typeof fetch });
    await expect(cf.profile()).rejects.toThrow(/Cloudflare/);
    const nf = new WebSolvedacProvider({ handle: 'nobody_here', ...creds, fetch: (async () => new Response('{"message":"not found"}', { status: 404 })) as typeof fetch });
    await expect(nf.profile()).rejects.toThrow(/No solved.ac user/);
    const no = new WebSolvedacProvider({ handle: 'zun', ...creds, fetch: (async () => new Response('{"code":"INVALID_CLIENT"}', { status: 401 })) as typeof fetch });
    await expect(no.profile()).rejects.toThrow(/SOLVEDAC_CLIENT_ID/);
    expect(() => new WebSolvedacProvider({ handle: 'bad handle!', ...creds })).toThrow(/SOLVEDAC_HANDLE/);
    expect(() => new WebSolvedacProvider({ handle: 'zun', clientId: '', clientSecret: '' })).toThrow(/backstage/);
  });
  it('v4 paths, the app credentials as headers, nothing else', async () => {
    const seen: Array<[string, Record<string, string>]> = [];
    const f = (async (u: string, init: RequestInit) => { seen.push([String(u), init.headers as Record<string, string>]); return new Response(String(u).includes('/activity/days') ? JSON.stringify({ days: [], currentStreak: 5, maxStreak: 9, countedToday: true }) : JSON.stringify({ handle: 'zun', tier: 11, rating: 1200, solvedCount: 300, class: 2, currentStreak: 5, streakCountedToday: true })); }) as typeof fetch;
    const p = new WebSolvedacProvider({ handle: 'zun', clientId: 'cid', clientSecret: 'secret', fetch: f });
    expect(await p.profile()).toMatchObject({ tierName: 'Gold V', currentStreak: 5, countedToday: true });
    expect((await p.streak(7)).currentStreak).toBe(5);
    expect(seen[0]![0]).toBe('https://solved.ac/api/v4/users/zun');
    expect(seen[1]![0]).toMatch(/^https:\/\/solved\.ac\/api\/v4\/users\/zun\/activity\/days\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/);
    expect(seen[0]![1]).toMatchObject({ 'x-client-id': 'cid', 'x-client-secret': 'secret' });
  });
});

describe('solvedac MCP server (demo, stdio)', () => {
  const client = new Client({ name: 't', version: '0' });
  beforeAll(async () => { await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../dist/index.js', import.meta.url)), '--mode=demo'], stderr: 'pipe' })); }, 20_000);
  afterAll(() => client.close());
  it('profile and streak tools, read-only, sample data', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['get_solved_profile', 'get_solved_streak']);
    expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
    const s = (await client.callTool({ name: 'get_solved_streak', arguments: {} })).structuredContent as { summary: string; currentStreak: number; solvedToday: number };
    expect(s).toMatchObject({ currentStreak: 12, solvedToday: 0 });
    expect(s.summary).toMatch(/^streak 12 days, solved today 0/);
  });
});
