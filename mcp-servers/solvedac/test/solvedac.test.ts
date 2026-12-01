import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSolvedacProvider, parseGrass, parseProfile, solvedacToday, tierName } from '../src/index.js';

describe('parse', () => {
  it('tier numbers to names (0 Unrated … 30 Ruby I, 31 Master)', () => {
    expect([0, 1, 5, 6, 12, 20, 30, 31].map(tierName)).toEqual(['Unrated', 'Bronze V', 'Bronze I', 'Silver V', 'Gold IV', 'Platinum I', 'Ruby I', 'Master']);
    expect(parseProfile({ handle: 'zun', tier: 12, rating: 1388, solvedCount: 412, class: 3, rank: 18234, maxStreak: 41, coins: 0 })).toMatchObject({ sourceId: 'solvedac:user:zun', tierName: 'Gold IV', solvedCount: 412 });
    expect(() => parseProfile({})).toThrow(/handle/);
  });
  it('the day changes at 06:00 KST', () => {
    expect(solvedacToday(Date.parse('2026-12-01T20:59:00Z'))).toBe('2026-12-01'); // 05:59 KST Dec 2 → still Dec 1
    expect(solvedacToday(Date.parse('2026-12-01T21:00:00Z'))).toBe('2026-12-02'); // 06:00 KST
  });
  it('grass: streak from the API when given, else counted (today not yet solved does not break it); frozen keeps it', () => {
    const now = Date.parse('2026-12-01T12:00:00Z'); // 21:00 KST, solved.ac day 2026-12-01
    const g = { grass: [{ date: '2026-11-30', value: 2 }, { date: '2026-11-29', value: 'frozen' }, { date: '2026-11-28', value: 1 }, { date: '2026-11-26', value: 5 }], topic: 'default' };
    const s = parseGrass(g, now);
    expect(s).toMatchObject({ today: '2026-12-01', solvedToday: 0, currentStreak: 3, longestStreak: null });
    expect(s.days.map((d) => [d.day, d.solved, d.frozen])).toEqual([['2026-11-30', 2, false], ['2026-11-29', 0, true], ['2026-11-28', 1, false], ['2026-11-26', 5, false]]);
    expect(parseGrass({ ...g, currentStreak: 369, longestStreak: 400 }, now)).toMatchObject({ currentStreak: 369, longestStreak: 400 });
    expect(parseGrass({ grass: [{ date: '2026-12-01', value: 3 }, { date: '2026-11-30', value: 1 }] }, now)).toMatchObject({ solvedToday: 3, currentStreak: 2 });
    expect(parseGrass({}, now)).toMatchObject({ currentStreak: null, solvedToday: null, days: [] });
  });
});

describe('WebSolvedacProvider', () => {
  it('a Cloudflare challenge page and an unknown handle say what happened', async () => {
    const cf = new WebSolvedacProvider('zun', (async () => new Response('<!DOCTYPE html><html><head><title>Just a moment...</title>', { status: 403 })) as typeof fetch);
    await expect(cf.profile()).rejects.toThrow(/Cloudflare/);
    const nf = new WebSolvedacProvider('nobody_here', (async () => new Response('{"message":"not found"}', { status: 404 })) as typeof fetch);
    await expect(nf.profile()).rejects.toThrow(/No solved.ac user/);
    expect(() => new WebSolvedacProvider('bad handle!')).toThrow(/SOLVEDAC_HANDLE/);
  });
  it('sends only the handle, to solved.ac', async () => {
    const urls: string[] = [];
    const p = new WebSolvedacProvider('zun', (async (u: string) => { urls.push(String(u)); return new Response(JSON.stringify({ handle: 'zun', tier: 11, rating: 1200, solvedCount: 300, class: 2 })); }) as typeof fetch);
    expect((await p.profile()).tierName).toBe('Gold V');
    expect(urls).toEqual(['https://solved.ac/api/v3/user/show?handle=zun']);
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
