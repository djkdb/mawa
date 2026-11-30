import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { rebaseDates } from '../rebase-dates.js';
import { NoticeSchema, type Board, type Notice, type NoticesProvider } from '../types.js';

/** Demo provider: a synthetic week of school notices (labelled), served through the same tools. */
export class DemoNoticesProvider implements NoticesProvider {
  private data: Promise<Notice[]>;
  constructor(path = fileURLToPath(new URL('../../fixtures/notices.json', import.meta.url))) {
    this.data = readFile(path, 'utf8').then((raw) => z.array(NoticeSchema).parse(rebaseDates(JSON.parse(raw))));
  }
  async getNotices({ since, board, keyword, limit }: { since: string; board?: string; keyword?: string; limit: number }): Promise<Notice[]> {
    const words = keyword?.split(/\s+|,|\|/).filter(Boolean) ?? [];
    return (await this.data).filter((n) => n.date >= since && (!board || n.board === board) && (!words.length || words.some((w) => n.title.includes(w)))).sort((a, b) => b.date.localeCompare(a.date)).slice(0, limit);
  }
  async listBoards(): Promise<Board[]> {
    const all = await this.data;
    return [...new Set(all.map((n) => n.board))].map((name) => ({ name, url: 'https://example.invalid/demo-board', ok: true, count: all.filter((n) => n.board === name).length }));
  }
}
