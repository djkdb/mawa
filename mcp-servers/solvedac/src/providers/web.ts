import { clockNow } from '@mawa/shared';
import { blockedPage, parseDays, parseProfile, solvedacToday, type Profile, type Streak } from '../parse.js';

export interface SolvedacProvider { profile(): Promise<Profile>; streak(days: number): Promise<Streak> }

/**
 * solved.ac API v4, public reads for one handle, as the user's own registered app (x-client-id /
 * x-client-secret from backstage.solved.ac). The secret goes only to solved.ac and is never logged.
 */
export class WebSolvedacProvider implements SolvedacProvider {
  constructor(private readonly opts: { handle: string; clientId: string; clientSecret: string; fetch?: typeof fetch; base?: string }) {
    if (!/^[A-Za-z0-9_]{2,20}$/.test(opts.handle)) throw new Error('SOLVEDAC_HANDLE is missing or not a Baekjoon handle (letters, digits, _)');
    if (!opts.clientId || !opts.clientSecret) throw new Error('SOLVEDAC_CLIENT_ID / SOLVEDAC_CLIENT_SECRET are not set (register an app at backstage.solved.ac → 애플리케이션)');
  }
  private async get(path: string): Promise<unknown> {
    const res = await (this.opts.fetch ?? fetch)(`${this.opts.base ?? 'https://solved.ac'}${path}`, { headers: { accept: 'application/json', 'x-client-id': this.opts.clientId, 'x-client-secret': this.opts.clientSecret, 'user-agent': 'mawa-personal-assistant' } });
    const body = await res.text();
    if (blockedPage(body)) throw new Error('solved.ac blocked this request (Cloudflare check) — run on your own PC, not a cloud server');
    if (res.status === 404) throw new Error(`No solved.ac user "${this.opts.handle}" (check the handle)`);
    if (res.status === 401 || res.status === 403) throw new Error(`solved.ac refused the app credentials (${res.status}) — check SOLVEDAC_CLIENT_ID / SOLVEDAC_CLIENT_SECRET`);
    if (res.status === 429) throw new Error('solved.ac rate limit — try again in a minute');
    if (!res.ok) throw new Error(`solved.ac ${res.status}: ${body.slice(0, 120)}`);
    try { return JSON.parse(body); } catch { throw new Error('solved.ac answered with something other than JSON'); }
  }
  async profile() { return parseProfile(await this.get(`/api/v4/users/${encodeURIComponent(this.opts.handle)}`)); }
  async streak(days: number) {
    const to = solvedacToday(clockNow());
    const from = new Date(Date.parse(`${to}T00:00:00Z`) - (days - 1) * 86_400_000).toISOString().slice(0, 10);
    return parseDays(await this.get(`/api/v4/users/${encodeURIComponent(this.opts.handle)}/activity/days?from=${from}&to=${to}`), to, days);
  }
}
