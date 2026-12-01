import type { AgentEvent, AgentMode, AuditRow, Chained, ChainCheck, DataPolicy, McpServerId, TrackerItem, TrackerItemInput, TrackerSuggestion, WeeklyWorkReport, ContentPost, ContentSlot, BestTime, StudyView } from '@mawa/shared';

export type IntegrationStatus = 'not_configured' | 'disconnected' | 'connected';

export interface Status {
  defaultMode: AgentMode;
  llm: { provider: string; model: string; isModel: boolean };
  tokenStore: { persistent: boolean };
  runStore?: { persistent: boolean };
  api?: { host: string; tokenRequired?: boolean };
  integrations: {
    github: { status: IntegrationStatus; account: string | null; connectUrl: string; scopes?: string[]; /** 'env': MAWA_GITHUB_TOKEN on the server, nothing to disconnect here. */ source?: 'oauth' | 'env' | null };
    google: { status: IntegrationStatus; account: string | null; connectUrl: string; services: string[]; scopes?: string[] };
    lms?: { status: IntegrationStatus; account: string | null; connectUrl: string; baseUrl: string };
    /** Older API servers don't report it. */
    metricool?: { status: IntegrationStatus; account: string | null; connectUrl: string; scopes: string[] };
    notion?: { status: IntegrationStatus; account: string | null; connectUrl: string; readTools: string[] };
  };
  realMode: { available: boolean; servers: string[]; skipped: Array<{ id: string; reason: string; /** Was connected and stopped working: reconnect. */ broken?: boolean }> };
  /** The server-owned base policy; a run can only be stricter. */
  policy?: { base: DataPolicy; source: 'default' | 'file' | 'recorded' };
}

/** The stored, hash-chained audit log: written by the server as runs finish (or shipped with the demo). */
export interface AuditLog {
  source: 'server' | 'recorded';
  check?: ChainCheck;
  /** Ed25519 public key (base64 SPKI) that verifies each line's signature. */
  publicKey?: string;
  entries: Array<Chained<AuditRow>>;
}

export interface RunRecord {
  runId: string;
  mode: AgentMode;
  prompt: string;
  status: 'running' | 'success' | 'error';
  createdAt: string;
  report: WeeklyWorkReport | null;
  warnings: string[];
  error?: string;
  llm: { provider: string; model: string };
  /** The run's event trace, when the client has it. */
  events?: AgentEvent[];
  /** Explains a special recording (e.g. the validation demo). */
  note?: string;
}

export interface RunSummary {
  runId: string;
  mode: AgentMode;
  prompt: string;
  status: 'running' | 'success' | 'error';
  createdAt: string;
  toolCalls: number;
  sources: number;
  /** MCP servers the run actually called, in call order. */
  servers: McpServerId[];
  /** True for runs shipped with the demo (recorded earlier), false for runs started in this session. */
  recorded: boolean;
  kind?: 'validation' | 'llm' | 'policy';
  model?: string;
}

export interface StartRunResult {
  runId: string;
  mode: AgentMode;
  warnings: string[];
}

export interface RunSubscription {
  onEvent: (e: AgentEvent) => void;
  onDone: (status: string) => void;
  onError: (msg: string) => void;
}

/**
 * Everything the UI needs from "the agent". Two implementations:
 *  - HttpClient: talks to apps/api (SSE, OAuth, real or demo runs on the server)
 *  - DemoClient: browser-only replay of recorded runs; no network at all
 */
export interface SourceTest { id: McpServerId; ok: boolean; reason?: string; calls: Array<{ tool: string; ok: boolean; summary?: string; count?: number; error?: string }> }

export interface TrackerState { items: TrackerItem[]; suggestions: TrackerSuggestion[]; lastScanAt: string | null; persistent: boolean }
/** Internship / 공모전·대외활동 tracker. Demo: kept in this browser; API: the server's encrypted store. */
export interface TrackerApi {
  get(): Promise<TrackerState>;
  create(input: TrackerItemInput): Promise<TrackerItem>;
  patch(id: string, patch: Partial<TrackerItemInput>): Promise<TrackerItem>;
  remove(id: string): Promise<void>;
  scan(): Promise<{ found: number; read: { gmail: number; calendar: number; notices?: number; notion?: number }; sources: string[] }>;
  accept(id: string, over?: { title?: string; stage?: string }): Promise<TrackerItem>;
  dismiss(id: string): Promise<void>;
}

export interface JarvisStatus { briefTimes: string[]; discord: boolean; /** INSTA_AUTO_DIR is set (real) — the demo always has the sample. */ content?: boolean; persistent: boolean; lastBrief: { at: string; kind: string; text: string; discord: string } | null }
/** Briefs: status and "send now". Demo: composed in the browser from the recorded run, never sent. */
/** 오늘: everything dated in the next 7 days, what waits for the user, what is broken. */
export interface TodayView { now: string; mode: AgentMode; due: Array<{ key: string; from?: 'tracker' | 'lms'; title: string; label: string; at: string; url?: string }>; suggestions: number; broken: Array<{ id: string; reason: string }>; nextBrief: { at: string; kind: string } | null; discord: boolean; lastBrief: { at: string; kind: string; text: string; discord: string } | null }
export interface ContentView { configured: boolean; posts: ContentPost[]; plan: ContentSlot[]; bestTimes?: BestTime[]; ageDays: number | null; summary: string; source?: 'metricool' | 'insta_auto' | null; plannedFrom?: 'insta_auto' | null }
export interface NoticeBoards { sources: Array<{ name: string; url: string }>; keywords: string[] }
export interface JarvisApi {
  status(): Promise<JarvisStatus>;
  notices(): Promise<NoticeBoards>;
  saveNotices(b: NoticeBoards): Promise<void>;
  /** Instagram posts' numbers and the posting plan (insta_auto's files). */
  content(): Promise<ContentView>;
  today(): Promise<TodayView>;
  /** Baekjoon: the saved handle and what solved.ac shows (null when no handle). */
  solvedac(): Promise<{ handle: string | null; /** SOLVEDAC_CLIENT_ID/SECRET set on the server (API v4 needs them). */ credentials?: boolean; study: StudyView | null }>;
  saveSolvedac(handle: string): Promise<void>;
  brief(kind: 'morning' | 'evening' | 'weekly', send: boolean): Promise<{ text: string; sent: { discord: string }; runId: string | null }>;
}

export interface AgentClient {
  readonly tracker: TrackerApi;
  readonly jarvis: JarvisApi;
  readonly kind: 'http' | 'demo';
  getStatus(): Promise<Status>;
  startRun(prompt: string, mode: AgentMode): Promise<StartRunResult>;
  subscribeRun(runId: string, handlers: RunSubscription): () => void;
  fetchRun(runId: string): Promise<RunRecord>;
  /** Recent runs, newest first (without events). */
  listRuns(): Promise<RunSummary[]>;
  disconnect(provider: 'github' | 'google' | 'lms' | 'metricool' | 'notion'): Promise<void>;
  /** The stored audit log (not rebuilt from events). */
  getAudit(): Promise<AuditLog>;
  /** CBNU eCampus (Moodle): exchange id/password for a token on the API server. */
  connectLms?(username: string, password: string): Promise<void>;
  /** One tiny request to the configured model (API server only). */
  checkLlm?(): Promise<{ ok: boolean; provider: string; model: string; error?: string }>;
  /** Real mode: a few read calls to one source, to see what it returns right now (API server only). */
  testSource?(id: McpServerId): Promise<SourceTest>;
}
