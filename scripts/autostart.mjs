#!/usr/bin/env node
/**
 * npm run autostart -- install | remove | status
 * Start the assistant (API + web) whenever you sign in to this computer, so the 08:00 / 22:00 briefs
 * don't depend on remembering to run npm run start:real. Briefs missed while the computer slept are
 * sent within 3 hours of waking. Log: .tokens/autostart.log
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { autostartFile } from './lib/autostart.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const f = autostartFile({ platform: process.platform, root, node: process.execPath, home: homedir(), appdata: process.env.APPDATA ?? '' });
const cmd = process.argv[2] ?? 'status';

if (process.platform === 'win32' && !process.env.APPDATA) { console.error('✗ APPDATA 가 없어 시작프로그램 폴더를 찾지 못했어요.'); process.exit(1); }
if (cmd === 'install') {
  if (!existsSync(resolve(root, '.env'))) { console.error('✗ .env 가 없어요. 먼저 docs/REAL_RUN.md 대로 .env 를 만들고 npm run start:real 로 한 번 확인하세요.'); process.exit(1); }
  mkdirSync(dirname(f.path), { recursive: true });
  mkdirSync(resolve(root, '.tokens'), { recursive: true });
  writeFileSync(f.path, f.encoding === 'utf16le-bom' ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(f.content, 'utf16le')]) : f.content);
  console.log(`✓ 자동 시작을 켰어요: ${f.path}`);
  if (f.after) console.log(`  한 번만 실행: ${f.after}`);
  console.log('  다음 로그인부터 백그라운드로 켜집니다 (창 없음). 기록: .tokens/autostart.log');
  console.log('  지금 켜져 있는 npm run start:real 창은 닫아도 됩니다 — 다음 로그인 때 대신 켜져요.');
  console.log('  끄기: npm run autostart -- remove');
} else if (cmd === 'remove') {
  if (existsSync(f.path)) { rmSync(f.path); console.log(`✓ 자동 시작을 껐어요 (${f.path} 삭제).`); } else console.log('자동 시작이 켜져 있지 않아요.');
  if (process.platform === 'darwin') console.log('  실행 중이면: launchctl unload ~/Library/LaunchAgents/com.mawa.jarvis.plist');
  if (process.platform === 'linux') console.log('  실행 중이면: systemctl --user disable --now mawa-jarvis.service');
} else {
  console.log(existsSync(f.path) ? `자동 시작: 켜짐 (${f.path})` : '자동 시작: 꺼짐 — 켜기: npm run autostart -- install');
}
