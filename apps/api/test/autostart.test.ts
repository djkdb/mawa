import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JS script helper
import { autostartFile } from '../../../scripts/lib/autostart.mjs';

describe('autostart launcher', () => {
  it('Windows: a hidden .vbs in the Startup folder, quoting a node path with spaces and a Korean folder, UTF-16', () => {
    const f = autostartFile({ platform: 'win32', root: 'C:\\Users\\성준\\mawa', node: 'C:\\Program Files\\nodejs\\node.exe', home: '', appdata: 'C:\\Users\\성준\\AppData\\Roaming' });
    expect(f.path).toBe('C:\\Users\\성준\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\mawa-jarvis.vbs');
    expect(f.encoding).toBe('utf16le-bom');
    expect(f.content).toContain('sh.CurrentDirectory = "C:\\Users\\성준\\mawa"');
    // VBS doubles quotes; cmd /c strips the outer pair: ""node.exe" args >> log"
    expect(f.content).toContain('sh.Run "cmd /c """"C:\\Program Files\\nodejs\\node.exe"" scripts\\start-real.mjs --background >> .tokens\\autostart.log 2>&1""", 0, False');
  });
  it('macOS LaunchAgent and Linux systemd user unit point at the same background start', () => {
    const mac = autostartFile({ platform: 'darwin', root: '/Users/a/mawa', node: '/usr/local/bin/node', home: '/Users/a', appdata: '' });
    expect(mac.path).toBe('/Users/a/Library/LaunchAgents/com.mawa.jarvis.plist');
    expect(mac.content).toContain('<string>--background</string>');
    const lin = autostartFile({ platform: 'linux', root: '/home/a/mawa', node: '/usr/bin/node', home: '/home/a', appdata: '' });
    expect(lin.content).toContain('ExecStart=/usr/bin/node scripts/start-real.mjs --background');
    expect(lin.after).toMatch(/systemctl --user enable/);
  });
});
