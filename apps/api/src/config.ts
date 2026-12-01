import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { llmConfigFromEnv, type LLMConfig } from '@mawa/agent-core';
import { githubScopesFromEnv } from './auth/scopes.js';
import { AgentModeSchema, DataPolicySchema, type AgentMode, type DataPolicy } from '@mawa/shared';

/** Load ../../.env (repo root) if present. Secrets never leave process.env. */
export function loadDotenv(): void {
  const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
  const file = resolve(root, '.env');
  if (existsSync(file)) process.loadEnvFile(file);
}

const EnvSchema = z.object({
  AGENT_MODE: AgentModeSchema.default('demo'),
  API_PORT: z.coerce.number().int().positive().default(3001),
  /** Interface to bind. Loopback by default: run records contain mail and calendar data. */
  API_HOST: z.string().default('127.0.0.1'),
  /** Optional shared secret. When set, /api/* and disconnect require it (Bearer header, or access_token query for SSE). */
  API_ACCESS_TOKEN: z.string().min(16).optional(),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  API_PUBLIC_URL: z.string().optional(),
  GITHUB_CLIENT_ID: z.string().optional(),
  GITHUB_CLIENT_SECRET: z.string().optional(),
  /** Test-only overrides (a local fake GitHub). Must be https, or http on localhost. */
  GITHUB_OAUTH_URL: z.string().optional(),
  GITHUB_API_URL: z.string().optional(),
  /**
   * Headless runs (a cloud session recording the web UI) cannot click "Authorize" on github.com.
   * A read-only fine-grained token here stands in for the OAuth connection. Deliberately not
   * GITHUB_TOKEN: CI and cloud containers set that one for their own use.
   */
  MAWA_GITHUB_TOKEN: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  SESSION_ENCRYPTION_KEY: z.string().optional(),
  TOKEN_STORE_PATH: z.string().optional(),
  RUN_STORE_PATH: z.string().optional(),
  /** The assistant's own state (trackers, sent briefs): encrypted like the run store. */
  JARVIS_STORE_PATH: z.string().optional(),
  /** Where briefs go. Discord: Server settings → Integrations → Webhooks → Copy URL. A secret: .env only. */
  DISCORD_WEBHOOK_URL: z.string().optional(),
  /** Two-way Discord: a bot of your own (secret), and your Discord user id — the only person it answers. */
  DISCORD_BOT_TOKEN: z.string().optional(),
  DISCORD_OWNER_ID: z.string().optional(),
  DISCORD_GUILD_ID: z.string().optional(),
  /** Brief times in Asia/Seoul, e.g. "08:00,22:00". "off" disables the schedule. */
  JARVIS_BRIEF_TIMES: z.string().default('08:00,22:00'),
  /** The insta_auto folder on this PC: its Metricool snapshots and weekly plan are read (never written). */
  INSTA_AUTO_DIR: z.string().optional(),
  /** Rising-post alert: a new post at this many times the usual reach (Metricool). "off" to disable. */
  JARVIS_SPIKE_FACTOR: z.string().default('3'),
  LMS_BASE_URL: z.string().default('https://lms.chungbuk.ac.kr'),
  /** Metricool's MCP server (OAuth with dynamic registration, nothing to set up); a fake one in tests. */
  METRICOOL_MCP_URL: z.string().optional(),
  /** Which Metricool brand, when the account has several (default: the one with Instagram). */
  METRICOOL_BRAND_ID: z.string().optional(),
  /** Notion's MCP server (same kind of sign-in as Metricool); a fake one in tests. */
  NOTION_MCP_URL: z.string().optional(),
  /** solved.ac API v4 needs the user's own registered app (backstage.solved.ac → 애플리케이션). A secret. */
  SOLVEDAC_CLIENT_ID: z.string().optional(),
  SOLVEDAC_CLIENT_SECRET: z.string().optional(),
  /** Hash-chained audit log (JSONL). Default: .tokens/audit.jsonl (git-ignored). */
  AUDIT_LOG_PATH: z.string().optional(),
  /** Ed25519 key that signs audit lines (PEM). Created on first start. Default: .tokens/audit-signing-key.pem. */
  AUDIT_SIGNING_KEY_PATH: z.string().optional(),
  /** Server-owned data policy (JSON). Requests can only make it stricter. */
  POLICY_PATH: z.string().optional(),
});

export interface AppConfig {
  defaultMode: AgentMode;
  port: number;
  host: string;
  accessToken?: string;
  webOrigin: string;
  publicUrl: string;
  llm: LLMConfig;
  github: { clientId?: string; clientSecret?: string; envToken?: string; oauthUrl: string; apiUrl: string; /** [] for a GitHub App (permissions come from the app). */ scopes: string[] };
  google: { clientId?: string; clientSecret?: string };
  lms: { baseUrl: string };
  metricool: { mcpUrl: string; brandId?: string };
  notion: { mcpUrl: string };
  solvedac: { clientId?: string; clientSecret?: string };
  encryptionKey?: string;
  tokenStorePath: string;
  runStorePath: string;
  jarvis: { storePath: string; discordWebhook?: string; bot?: { token: string; ownerId: string; guildId?: string }; briefTimes: string[]; instaAutoDir?: string; /** null = off */ spikeFactor: number | null };
  auditLogPath: string;
  auditSigningKeyPath: string;
  /** The base policy every run starts from, and where it came from. */
  policy: { base: DataPolicy; source: string };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  // `KEY=` copied from .env.example means "not set", not an empty path or URL.
  // GITHUB_OAUTH_SCOPES is the exception: empty is meaningful (a GitHub App asks for no scope).
  const e = EnvSchema.parse(Object.fromEntries(Object.entries(env).filter(([k, v]) => k === 'GITHUB_OAUTH_SCOPES' || (v ?? '').trim() !== '')));
  const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
  return {
    defaultMode: e.AGENT_MODE,
    port: e.API_PORT,
    host: e.API_HOST,
    ...(e.API_ACCESS_TOKEN ? { accessToken: e.API_ACCESS_TOKEN } : {}),
    webOrigin: e.WEB_ORIGIN,
    publicUrl: e.API_PUBLIC_URL ?? `http://localhost:${e.API_PORT}`,
    llm: llmConfigFromEnv(env),
    github: {
      ...(e.GITHUB_CLIENT_ID ? { clientId: e.GITHUB_CLIENT_ID } : {}),
      ...(e.GITHUB_CLIENT_SECRET ? { clientSecret: e.GITHUB_CLIENT_SECRET } : {}),
      ...(e.MAWA_GITHUB_TOKEN ? { envToken: e.MAWA_GITHUB_TOKEN.trim() } : {}),
      oauthUrl: safeBaseUrl(e.GITHUB_OAUTH_URL, 'https://github.com', 'GITHUB_OAUTH_URL'),
      apiUrl: safeBaseUrl(e.GITHUB_API_URL, 'https://api.github.com', 'GITHUB_API_URL'),
      scopes: githubScopesFromEnv(env),
    },
    lms: { baseUrl: e.LMS_BASE_URL },
    solvedac: { ...(e.SOLVEDAC_CLIENT_ID ? { clientId: e.SOLVEDAC_CLIENT_ID.trim() } : {}), ...(e.SOLVEDAC_CLIENT_SECRET ? { clientSecret: e.SOLVEDAC_CLIENT_SECRET.trim() } : {}) },
    notion: { mcpUrl: mcpServerUrl(e.NOTION_MCP_URL, 'https://mcp.notion.com/mcp', 'NOTION_MCP_URL') },
    metricool: { mcpUrl: metricoolUrl(e.METRICOOL_MCP_URL), ...(e.METRICOOL_BRAND_ID ? { brandId: e.METRICOOL_BRAND_ID.trim() } : {}) },
    google: { ...(e.GOOGLE_CLIENT_ID ? { clientId: e.GOOGLE_CLIENT_ID } : {}), ...(e.GOOGLE_CLIENT_SECRET ? { clientSecret: e.GOOGLE_CLIENT_SECRET } : {}) },
    ...(e.SESSION_ENCRYPTION_KEY ? { encryptionKey: e.SESSION_ENCRYPTION_KEY } : {}),
    tokenStorePath: e.TOKEN_STORE_PATH ?? resolve(root, '.tokens', 'tokens.enc.json'),
    runStorePath: e.RUN_STORE_PATH ?? resolve(root, '.tokens', 'runs.enc.json'),
    jarvis: {
      storePath: e.JARVIS_STORE_PATH ?? resolve(root, '.tokens', 'jarvis.enc.json'),
      ...(e.DISCORD_WEBHOOK_URL ? { discordWebhook: discordUrl(e.DISCORD_WEBHOOK_URL) } : {}),
      ...(e.DISCORD_BOT_TOKEN && e.DISCORD_OWNER_ID && /^\d{15,22}$/.test(e.DISCORD_OWNER_ID.trim()) ? { bot: { token: e.DISCORD_BOT_TOKEN.trim(), ownerId: e.DISCORD_OWNER_ID.trim(), ...(e.DISCORD_GUILD_ID && /^\d{15,22}$/.test(e.DISCORD_GUILD_ID.trim()) ? { guildId: e.DISCORD_GUILD_ID.trim() } : {}) } } : {}),
      ...(e.INSTA_AUTO_DIR ? { instaAutoDir: resolve(e.INSTA_AUTO_DIR) } : {}),
      spikeFactor: e.JARVIS_SPIKE_FACTOR.trim() === 'off' ? null : Math.max(1.5, Number(e.JARVIS_SPIKE_FACTOR) || 3),
      briefTimes: e.JARVIS_BRIEF_TIMES.trim() === 'off' ? [] : e.JARVIS_BRIEF_TIMES.split(',').map((t) => t.trim()).filter((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)),
    },
    auditLogPath: e.AUDIT_LOG_PATH ?? resolve(root, '.tokens', 'audit.jsonl'),
    auditSigningKeyPath: e.AUDIT_SIGNING_KEY_PATH ?? (e.AUDIT_LOG_PATH ? `${e.AUDIT_LOG_PATH}.key.pem` : resolve(root, '.tokens', 'audit-signing-key.pem')),
    policy: loadPolicy(e.POLICY_PATH),
  };
}

/** A Discord webhook URL, or a test override on localhost; anything else is refused (the brief carries personal data). */
export function discordUrl(raw: string): string {
  const u = new URL(raw.trim());
  const ok = (u.protocol === 'https:' && ['discord.com', 'discordapp.com', 'ptb.discord.com', 'canary.discord.com'].includes(u.hostname) && u.pathname.startsWith('/api/webhooks/'))
    || (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname));
  if (!ok) throw new Error('DISCORD_WEBHOOK_URL must be a https://discord.com/api/webhooks/… URL');
  return u.toString();
}

/** Tokens are sent to these hosts, so an override must be https, or plain http only on this machine. */
/** Tokens are sent there: https only (http://localhost for tests); path kept (…/mcp). */
function mcpServerUrl(raw: string | undefined, fallback: string, name: string): string {
  if (!raw) return fallback;
  const origin = safeBaseUrl(raw, fallback, name);
  return `${origin}${new URL(raw).pathname}`;
}
const metricoolUrl = (raw: string | undefined) => mcpServerUrl(raw, 'https://ai.metricool.com/mcp', 'METRICOOL_MCP_URL');

export function safeBaseUrl(raw: string | undefined, fallback: string, name: string): string {
  if (!raw) return fallback;
  const u = new URL(raw);
  const local = u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !local) throw new Error(`${name} must be https:// (or http://localhost for tests)`);
  return u.origin;
}

/** The server's base policy: POLICY_PATH if given (validated), else masking on, nothing excluded. */
function loadPolicy(path: string | undefined): { base: DataPolicy; source: string } {
  if (!path) return { base: DataPolicySchema.parse({}), source: 'default' };
  return { base: DataPolicySchema.parse(JSON.parse(readFileSync(path, 'utf8'))), source: path };
}
