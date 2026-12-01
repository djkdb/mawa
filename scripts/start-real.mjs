#!/usr/bin/env node
/**
 * npm run start:real — one command for a real-mode session on your own machine:
 * build → npm run doctor (stops on ✗) → API from the build output (node, not tsx watch: also the
 * path that works on Windows) + the web app (vite dev on :5173). Ctrl+C stops both.
 *   npm run start:real               full check, including one tiny Claude Code login request
 *   npm run start:real -- --no-login skip the login request
 *   … --background                   what autostart runs at sign-in: no model login request, and a
 *                                    failed check is posted to Discord (no one sees this window)
 */
import { spawn, spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const background = process.argv.includes('--background');
const pass = process.argv.slice(2).filter((a) => a !== '--background').concat(background ? ['--no-login'] : []);
if (background) console.log(`\n===== ${new Date().toISOString()} 자동 시작 =====`);

/** In the background nobody reads this window: say on Discord why the assistant didn't start. */
async function tellDiscord(text) {
  if (!background) return;
  try {
    const { readFileSync } = await import('node:fs');
    const url = readFileSync(resolve(root, '.env'), 'utf8').match(/^DISCORD_WEBHOOK_URL=(.+)$/m)?.[1]?.trim();
    if (url && /^https:\/\/(ptb\.|canary\.)?discord(app)?\.com\/api\/webhooks\//.test(url)) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'mawa', content: text }) });
  } catch { /* the log file still has it */ }
}
const step = (title) => console.log(`\n▶ ${title}`);

step('빌드 (npm run build)');
if (spawnSync('npm run build', { cwd: root, stdio: 'inherit', shell: true }).status !== 0) { await tellDiscord('⚠️ mawa 자동 시작 실패: 빌드 오류 — PC에서 npm run start:real 로 확인하세요 (.tokens/autostart.log).'); process.exit(1); }

step('점검 (npm run doctor)');
if (spawnSync(process.execPath, [resolve(root, 'scripts/doctor.mjs'), ...pass], { cwd: root, stdio: 'inherit' }).status !== 0) {
  console.error('\n✗ doctor가 고칠 것을 찾았습니다. 위 → 안내대로 고친 뒤 다시 실행하세요.');
  await tellDiscord('⚠️ mawa 자동 시작 실패: 점검(doctor)에서 고칠 것이 나왔어요 — PC에서 npm run doctor 로 확인하세요. 오늘 브리핑은 오지 않아요.');
  process.exit(1);
}

step('실행: API :3001 + 웹 http://localhost:5173  (Ctrl+C로 종료)');
const kids = [];
function run(name, cmd, args, cwd) {
  const c = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
  const tag = (d) => String(d).split(/\r?\n/).filter(Boolean).map((l) => `[${name}] ${l}`).join('\n') + '\n';
  c.stdout.on('data', (d) => process.stdout.write(tag(d)));
  c.stderr.on('data', (d) => process.stderr.write(tag(d)));
  let log = '';
  c.stderr.on('data', (d) => { log += String(d); });
  c.stdout.on('data', (d) => { log += String(d); });
  c.on('exit', (code) => {
    if (!code) return;
    const port = log.match(/Port (\d+) is already in use|EADDRINUSE.*?:(\d+)|포트 (\d+)/);
    if (port) {
      const n = port[1] ?? port[2] ?? port[3];
      console.error(`\n✗ [${name}] 포트 ${n}을(를) 이미 다른 프로그램이 쓰고 있습니다. 예전에 켠 npm run dev 창을 닫거나:`);
      console.error(process.platform === 'win32' ? `    netstat -ano | findstr :${n}      (맨 끝 숫자가 PID)\n    taskkill /PID <PID> /F` : `    lsof -i :${n}   →   kill <PID>`);
      console.error('  그다음 npm run start:real 을 다시 실행하세요.');
    } else console.error(`[${name}] 종료 (코드 ${code}) — 위 로그를 확인하세요.`);
    stop();
  });
  kids.push(c);
}
function stop() { for (const c of kids) c.kill(); process.exit(0); }
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
run('api', process.execPath, [resolve(root, 'apps/api/dist/index.js')], root);
run('web', process.execPath, [resolve(root, 'node_modules/vite/bin/vite.js'), '--port', '5173', '--strictPort'], resolve(root, 'apps/web'));
