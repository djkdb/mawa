import { COMMANDS, handleButton, handleCommand, mask, type BotDeps, type BotReply } from './bot-commands.js';

/**
 * The Discord bot, with Node's own WebSocket and fetch (no SDK): the Gateway delivers slash commands
 * and button presses; replies go back over REST. Only DISCORD_OWNER_ID may use it — anyone else in
 * the server gets a refusal and nothing is read. Replies are ephemeral (only the owner sees them).
 * The bot token is a secret: it is sent only to discord.com and never logged.
 */
const API = 'https://discord.com/api/v10';
const STYLE = { primary: 1, secondary: 2, success: 3, danger: 4 } as const;
type WsLike = { send(d: string): void; close(code?: number): void; onopen: (() => void) | null; onmessage: ((e: { data: unknown }) => void) | null; onclose: ((e: { code: number }) => void) | null };
type WsCtor = new (url: string) => WsLike;

export interface BotOptions { token: string; ownerId: string; guildId?: string | undefined; fetchImpl?: typeof fetch; WebSocketImpl?: WsCtor; log?: (m: string) => void; reconnectMs?: number }

export function toDiscord(r: BotReply) {
  return {
    content: r.content,
    components: (r.rows ?? []).slice(0, 5).map((row) => ({ type: 1, components: row.slice(0, 5).map((b) => ({ type: 2, style: STYLE[b.style], label: b.label.slice(0, 80), custom_id: b.id.slice(0, 100) })) })),
    allowed_mentions: { parse: [] },
  };
}

export function startDiscordBot(deps: BotDeps, o: BotOptions): { stop: () => void; ready: Promise<void> } {
  const log = o.log ?? console.log;
  const f = o.fetchImpl ?? fetch;
  const Ws = o.WebSocketImpl ?? (globalThis.WebSocket as unknown as WsCtor);
  let stopped = false;
  let ws: WsLike | null = null;
  let beat: ReturnType<typeof setInterval> | null = null;
  let seq: number | null = null;
  let sessionId: string | null = null;
  let resumeUrl: string | null = null;
  let appId = '';
  let backoff = o.reconnectMs ?? 5000;

  const rest = async (method: string, path: string, body?: unknown) => {
    const res = await f(`${API}${path}`, { method, headers: { authorization: `Bot ${o.token}`, 'content-type': 'application/json', 'user-agent': 'DiscordBot (mawa, 0.1)' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    if (!res.ok && res.status !== 204) throw new Error(`Discord ${method} ${path.replace(/\/[\w-]{40,}/g, '/…')} → ${res.status}: ${(await res.text().catch(() => '')).slice(0, 160)}`);
    return res.status === 204 ? null : res.json().catch(() => null);
  };

  const onInteraction = async (d: Record<string, unknown>) => {
    const user = ((d['member'] as { user?: { id?: string } } | undefined)?.user ?? (d['user'] as { id?: string } | undefined))?.id;
    const id = String(d['id']);
    const token = String(d['token']);
    const callback = (body: unknown) => rest('POST', `/interactions/${id}/${token}/callback`, body);
    const edit = (r: BotReply) => rest('PATCH', `/webhooks/${appId}/${token}/messages/@original`, toDiscord(r));
    if (user !== o.ownerId) {
      await callback({ type: 4, data: { content: '이 봇은 주인만 쓸 수 있어요.', flags: 64 } });
      log(`[bot] refused an interaction from another user`);
      return;
    }
    const type = Number(d['type']);
    try {
      if (type === 2) {
        const data = d['data'] as { name: string; options?: Array<{ name: string; value: string | number }> };
        await callback({ type: 5, data: { flags: 64 } }); // "thinking…", only the owner sees it
        const opts = Object.fromEntries((data.options ?? []).map((x) => [x.name, x.value]));
        await edit(await handleCommand(data.name, opts, deps));
      } else if (type === 3) {
        await callback({ type: 6 });
        await edit(await handleButton(String((d['data'] as { custom_id?: string }).custom_id ?? ''), deps));
      }
    } catch (err) {
      log(`[bot] command failed: ${(err as Error).message}`);
      await edit({ content: mask(`처리하지 못했어요: ${(err as Error).message.slice(0, 300)}`) }).catch(() => {});
    }
  };

  const connect = (url: string) => {
    if (stopped) return;
    ws = new Ws(`${url}/?v=10&encoding=json`);
    ws.onmessage = (e) => {
      const msg = JSON.parse(String(e.data)) as { op: number; d: Record<string, unknown> | null; s: number | null; t: string | null };
      if (msg.s !== null && msg.s !== undefined) seq = msg.s;
      if (msg.op === 10) {
        const every = Number(msg.d?.['heartbeat_interval'] ?? 41250);
        if (beat) clearInterval(beat);
        beat = setInterval(() => ws?.send(JSON.stringify({ op: 1, d: seq })), every);
        if (sessionId) ws?.send(JSON.stringify({ op: 6, d: { token: o.token, session_id: sessionId, seq } }));
        else ws?.send(JSON.stringify({ op: 2, d: { token: o.token, intents: 0, properties: { os: process.platform, browser: 'mawa', device: 'mawa' } } }));
      } else if (msg.op === 1) ws?.send(JSON.stringify({ op: 1, d: seq }));
      else if (msg.op === 7) ws?.close(4000);
      else if (msg.op === 9) { sessionId = null; ws?.close(4000); }
      else if (msg.op === 0 && msg.t === 'READY') { sessionId = String(msg.d?.['session_id'] ?? ''); resumeUrl = String(msg.d?.['resume_gateway_url'] ?? '') || null; backoff = o.reconnectMs ?? 5000; log('[bot] connected to Discord'); }
      else if (msg.op === 0 && msg.t === 'INTERACTION_CREATE' && msg.d) void onInteraction(msg.d);
    };
    ws.onclose = (e) => {
      if (beat) clearInterval(beat);
      if (stopped) return;
      if ([4004, 4010, 4011, 4012, 4013, 4014].includes(e.code)) { log(`[bot] Discord refused the connection (${e.code}) — check DISCORD_BOT_TOKEN`); return; }
      const wait = backoff;
      backoff = Math.min(backoff * 2, 60_000);
      setTimeout(() => connect(resumeUrl ?? gatewayUrl), wait);
    };
  };

  let gatewayUrl = 'wss://gateway.discord.gg';
  const ready = (async () => {
    const app = (await rest('GET', '/oauth2/applications/@me')) as { id: string };
    appId = app.id;
    await rest('PUT', o.guildId ? `/applications/${appId}/guilds/${o.guildId}/commands` : `/applications/${appId}/commands`, COMMANDS);
    gatewayUrl = ((await rest('GET', '/gateway/bot')) as { url?: string } | null)?.url ?? gatewayUrl;
    connect(gatewayUrl);
  })().catch((err: Error) => log(`[bot] could not start: ${err.message}`));

  return { stop: () => { stopped = true; if (beat) clearInterval(beat); ws?.close(1000); }, ready };
}
