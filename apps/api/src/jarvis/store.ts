import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { TrackerItem, TrackerItemInput, TrackerSuggestion } from '@mawa/shared';
import { parseKey } from '../auth/token-store.js';

/** Everything the assistant remembers about the user's own life, between runs. */
export interface JarvisState {
  items: TrackerItem[];
  suggestions: TrackerSuggestion[];
  /** Source ids already accepted or dismissed: never suggested again. */
  handled: string[];
  /** Brief slots already sent, e.g. "2026-11-30 morning". */
  briefsSent: string[];
  /** Notice ids already seen (cbnu-notices). */
  noticesSeen: string[];
  /** Rising posts already announced: post sourceId → the highest multiple alerted (3, 10, 30). */
  spikes?: Record<string, number>;
  /** Reminders already sent: "<what>|<when>|day" or "…|soon". */
  remindersSent?: string[];
  lastScanAt?: string;
  lastBrief?: { at: string; kind: string; text: string; discord: string };
  /** School notice boards (public list pages or RSS) the user added. */
  noticeSources?: Array<{ name: string; url: string }>;
  /** Words that make a new notice worth a brief line (besides a deadline within two weeks). */
  noticeKeywords?: string[];
  /** Baekjoon handle for solved.ac (public profile; nothing else is sent). */
  solvedacHandle?: string;
}

const empty = (): JarvisState => ({ items: [], suggestions: [], handled: [], briefsSent: [], noticesSeen: [] });

/**
 * One encrypted JSON file (AES-256-GCM, SESSION_ENCRYPTION_KEY), like the run store: it holds
 * mail-derived facts. Without a key it is memory-only and says so in /api/status.
 */
export class JarvisStore {
  private state: JarvisState = empty();
  private key: Buffer | null;
  private writing: Promise<void> = Promise.resolve();

  constructor(private readonly path: string, keyHex?: string) {
    this.key = keyHex ? parseKey(keyHex) : null;
  }

  get persistent(): boolean { return this.key !== null; }

  async load(): Promise<void> {
    if (!this.key) return;
    try {
      const raw = JSON.parse(await readFile(this.path, 'utf8')) as { iv: string; tag: string; data: string };
      const d = createDecipheriv('aes-256-gcm', this.key, Buffer.from(raw.iv, 'base64'));
      d.setAuthTag(Buffer.from(raw.tag, 'base64'));
      this.state = { ...empty(), ...(JSON.parse(Buffer.concat([d.update(Buffer.from(raw.data, 'base64')), d.final()]).toString('utf8')) as Partial<JarvisState>) };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') console.error('[jarvis] could not read state, starting empty:', (err as Error).message);
    }
  }

  get(): Readonly<JarvisState> { return this.state; }

  async update(fn: (s: JarvisState) => void): Promise<JarvisState> {
    fn(this.state);
    // Bounded: old bookkeeping never grows without limit.
    this.state.handled = this.state.handled.slice(-2000);
    this.state.briefsSent = this.state.briefsSent.slice(-200);
    this.state.noticesSeen = this.state.noticesSeen.slice(-3000);
    if (this.state.remindersSent) this.state.remindersSent = this.state.remindersSent.slice(-500);
    if (this.state.spikes) this.state.spikes = Object.fromEntries(Object.entries(this.state.spikes).slice(-300));
    await this.persist();
    return this.state;
  }

  newItem(input: TrackerItemInput, origin: TrackerItem['origin'], sources: string[] = []): TrackerItem {
    const at = new Date().toISOString();
    return { ...input, id: `trk_${randomUUID().slice(0, 8)}`, origin, sources, createdAt: at, updatedAt: at };
  }

  private persist(): Promise<void> {
    if (!this.key) return Promise.resolve();
    const key = this.key;
    this.writing = this.writing.then(async () => {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', key, iv);
      const data = Buffer.concat([c.update(JSON.stringify(this.state), 'utf8'), c.final()]);
      await mkdir(dirname(this.path), { recursive: true });
      await writeFile(this.path, JSON.stringify({ iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') }), { mode: 0o600 });
    }).catch((err: unknown) => console.error('[jarvis] write failed:', (err as Error).message));
    return this.writing;
  }
}
