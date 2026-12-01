import { clockNow } from '@mawa/shared';
import { blockedPage, parseGrass, parseProfile, type Profile, type Streak } from '../parse.js';

export interface SolvedacProvider { profile(): Promise<Profile>; streak(days: number): Promise<Streak> }

/** The public solved.ac API, for one handle. Nothing is sent but the handle; no login. */
export class WebSolvedacProvider implements SolvedacProvider {
  constructor(private readonly handle: string, private readonly fetchImpl: typeof fetch = fetch, private readonly base = 'https://solved.ac/api/v3') {
    if (!/^[A-Za-z0-9_]{2,20}$/.test(handle)) throw new Error('SOLVEDAC_HANDLE is missing or not a Baekjoon handle (letters, digits, _)');
  }
  private async get(path: string): Promise<unknown> {
    const res = await this.fetchImpl(`${this.base}${path}`, { headers: { accept: 'application/json', 'x-solvedac-language': 'ko', 'user-agent': 'mawa-personal-assistant' } });
    const body = await res.text();
    if (blockedPage(body)) throw new Error('solved.ac blocked this request (Cloudflare check) — run on your own PC, not a cloud server');
    if (res.status === 404) throw new Error(`No solved.ac user "${this.handle}" (check the handle)`);
    if (!res.ok) throw new Error(`solved.ac ${res.status}: ${body.slice(0, 120)}`);
    try { return JSON.parse(body); } catch { throw new Error('solved.ac answered with something other than JSON'); }
  }
  async profile() { return parseProfile(await this.get(`/user/show?handle=${encodeURIComponent(this.handle)}`)); }
  async streak(days: number) { return parseGrass(await this.get(`/user/grass?handle=${encodeURIComponent(this.handle)}&topic=default`), clockNow(), days); }
}
