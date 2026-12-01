import type { ContentPost } from '@mawa/shared';
import type { RunManager } from '../agent/run-manager.js';
import type { AppConfig } from '../config.js';
import type { JarvisStore } from './store.js';

/**
 * 급상승 알림: a post that is taking off, said on Discord while it still matters (replying, pinning a
 * comment, a follow-up). Notification only — nothing is posted or answered on Instagram.
 *
 * "Usual" = the median reach of the last 30 days' settled Instagram posts (72 h+). A post younger
 * than 48 h at ≥ factor × usual is announced once per step (factor, 10×, 30×). Quiet 00:00–09:00 KST.
 */
export interface Spike { post: ContentPost; usual: number; multiple: number; step: number; hours: number }

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };

export function detectSpikes(posts: ContentPost[], now: number, alerted: Record<string, number>, factor: number): Spike[] {
  const insta = posts.filter((p) => (!p.network || p.network === 'instagram') && p.reach !== null);
  const settled = insta.filter((p) => p.ripe).map((p) => p.reach!);
  if (settled.length < 5) return []; // not enough history to call anything "unusual"
  const usual = Math.max(median(settled), 100);
  const steps = [factor, 10, 30].filter((x, i, a) => a.indexOf(x) === i && x >= factor).sort((a, b) => a - b);
  const out: Spike[] = [];
  for (const p of insta) {
    const hours = (now - Date.parse(p.date)) / 3_600_000;
    if (hours < 0 || hours > 48) continue;
    const multiple = p.reach! / usual;
    const step = [...steps].reverse().find((s) => multiple >= s);
    if (step && step > (alerted[p.sourceId] ?? 0)) out.push({ post: p, usual: Math.round(usual), multiple: Math.round(multiple * 10) / 10, step, hours: Math.round(hours) });
  }
  return out;
}

export function spikeMessage(s: Spike): string {
  const n = (v: number | null) => (v === null ? '–' : v.toLocaleString('ko-KR'));
  const p = s.post;
  return [
    `🚀 **${p.fmt} 「${p.title}」 이(가) 뜨고 있어요** — 올린 지 ${s.hours}시간`,
    `도달 ${n(p.reach)} (평소 ${n(s.usual)}의 ${s.multiple}배) · 저장 ${n(p.saved)} · 공유 ${n(p.shares)} · 댓글 ${n(p.comments)}`,
    '지금이 댓글·고정 댓글을 챙기고 후속편을 정하기 좋은 때예요.',
    ...(p.url ? [p.url] : []),
  ].join('\n');
}

/** Every 30 minutes while Discord and Metricool are both connected. Returns a stop function. */
export function startSpikeWatch(deps: { runs: RunManager; store: JarvisStore; config: AppConfig; fetchImpl?: typeof fetch }, log = console.log): () => void {
  const { config } = deps;
  if (!config.jarvis.discordWebhook || config.jarvis.spikeFactor === null || deps.runs.mode !== 'real') return () => {};
  let running = false;
  const tick = async () => {
    const hourKst = (new Date().getUTCHours() + 9) % 24;
    if (running || hourKst < 9) return;
    running = true;
    try { await checkSpikes(deps, log); } catch (err) { log(`[jarvis] spike check failed: ${(err as Error).message}`); } finally { running = false; }
  };
  const h = setInterval(() => void tick(), 30 * 60_000);
  setTimeout(() => void tick(), 60_000);
  return () => clearInterval(h);
}

export async function checkSpikes(deps: { runs: RunManager; store: JarvisStore; config: AppConfig; fetchImpl?: typeof fetch }, log = console.log): Promise<Spike[]> {
  const factor = deps.config.jarvis.spikeFactor;
  if (factor === null) return [];
  const posts = await deps.runs.withSources(['metricool'], async (call, connected) => {
    if (!connected.includes('metricool')) return [];
    const r = await call('metricool', 'get_posts', { days: 30, limit: 60, network: 'instagram' });
    return (r?.data ?? []) as ContentPost[];
  });
  const spikes = detectSpikes(posts, Date.now(), deps.store.get().spikes ?? {}, factor);
  for (const s of spikes) {
    let ok = !deps.config.jarvis.discordWebhook;
    if (deps.config.jarvis.discordWebhook) {
      const res = await (deps.fetchImpl ?? fetch)(deps.config.jarvis.discordWebhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'mawa', content: spikeMessage(s) }) }).catch(() => null);
      ok = Boolean(res?.ok);
    }
    // Marked only once delivered, so a Discord hiccup retries on the next tick.
    if (ok) await deps.store.update((st) => { st.spikes = { ...(st.spikes ?? {}), [s.post.sourceId]: s.step }; });
    log(`[jarvis] rising post ${s.post.sourceId} ×${s.multiple} → ${ok ? 'sent' : 'not sent'}`);
  }
  return spikes;
}
