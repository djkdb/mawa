#!/usr/bin/env node
/**
 * npm run brief -- [morning|evening|weekly] [--preview]
 * Asks the running API (npm run start:real) for a brief now and sends it to Discord, or only prints
 * it with --preview. The scheduled briefs need nothing from this script; it is for "send one now".
 */
const kind = process.argv.slice(2).find((a) => ['morning', 'evening', 'weekly'].includes(a)) ?? 'morning';
const send = !process.argv.includes('--preview');
const base = process.env.MAWA_API ?? `http://127.0.0.1:${process.env.API_PORT ?? 3001}`;
try {
  const res = await fetch(`${base}/api/jarvis/brief`, { method: 'POST', headers: { 'content-type': 'application/json', ...(process.env.API_ACCESS_TOKEN ? { authorization: `Bearer ${process.env.API_ACCESS_TOKEN}` } : {}) }, body: JSON.stringify({ kind, send }) });
  const r = await res.json();
  if (!res.ok) throw new Error(r.error ?? `status ${res.status}`);
  console.log(r.text);
  console.log(`\n→ Discord: ${r.sent.discord === 'sent' ? '보냄' : r.sent.discord === 'not_configured' ? (send ? 'DISCORD_WEBHOOK_URL 없음 (미리보기만)' : '미리보기') : r.sent.discord}`);
} catch (err) {
  console.error(`✗ API(${base})에 연결하지 못했어요: ${err.message}\n  먼저 다른 창에서 npm run start:real 을 켜 두세요.`);
  process.exit(1);
}
