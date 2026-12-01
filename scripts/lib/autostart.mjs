/**
 * What `npm run autostart -- install` writes, per OS, as pure data (tested; the CLI only writes it).
 * The launcher runs `start-real.mjs --background`: build, doctor without the model login, then API +
 * web, with output in .tokens/autostart.log. Nothing needs admin rights; remove deletes the one file.
 *   Windows: a .vbs in the user's Startup folder (runs hidden at sign-in)
 *   macOS:   a LaunchAgent plist (RunAtLoad)
 *   Linux:   a systemd user unit (enable it with the printed command)
 */
import { join, win32 } from 'node:path';

export function autostartFile({ platform, root, node, home, appdata }) {
  if (platform === 'win32') {
    const dir = win32.join(appdata, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
    const q = (s) => s.replace(/"/g, '""'); // VBS string escaping
    const cmd = `cmd /c ""${q(node)}" scripts\\start-real.mjs --background >> .tokens\\autostart.log 2>&1"`;
    return {
      path: win32.join(dir, 'mawa-jarvis.vbs'),
      content: [
        "' mawa: start the assistant at sign-in (npm run autostart -- remove to undo)",
        'Set sh = CreateObject("WScript.Shell")',
        `sh.CurrentDirectory = "${q(root)}"`,
        `sh.Run "${q(cmd)}", 0, False`,
        '',
      ].join('\r\n'),
      // Windows Script Host reads .vbs in the ANSI code page unless it is UTF-16 with a BOM;
      // a Korean user folder (C:\\Users\\성준) would otherwise come out garbled.
      encoding: 'utf16le-bom',
      after: null,
    };
  }
  if (platform === 'darwin') {
    const x = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    return {
      path: join(home, 'Library', 'LaunchAgents', 'com.mawa.jarvis.plist'),
      content: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.mawa.jarvis</string>
  <key>ProgramArguments</key><array><string>${x(node)}</string><string>scripts/start-real.mjs</string><string>--background</string></array>
  <key>WorkingDirectory</key><string>${x(root)}</string>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>${x(join(root, '.tokens', 'autostart.log'))}</string>
  <key>StandardErrorPath</key><string>${x(join(root, '.tokens', 'autostart.log'))}</string>
</dict></plist>
`,
      after: 'launchctl load ~/Library/LaunchAgents/com.mawa.jarvis.plist',
    };
  }
  return {
    path: join(home, '.config', 'systemd', 'user', 'mawa-jarvis.service'),
    content: `[Unit]
Description=mawa personal assistant (API + web)

[Service]
WorkingDirectory=${root}
ExecStart=${node} scripts/start-real.mjs --background
StandardOutput=append:${join(root, '.tokens', 'autostart.log')}
StandardError=append:${join(root, '.tokens', 'autostart.log')}
Restart=on-failure

[Install]
WantedBy=default.target
`,
    after: 'systemctl --user enable --now mawa-jarvis.service',
  };
}
