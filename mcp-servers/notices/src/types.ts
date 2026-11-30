import { z } from 'zod';

export const NoticeSchema = z.object({
  sourceId: z.string(),
  board: z.string(),
  title: z.string(),
  /** Posting date (ISO). */
  date: z.string(),
  url: z.string(),
  /** First deadline-like date written in the title, if any (ISO). */
  due: z.string().nullable(),
});
export type Notice = z.infer<typeof NoticeSchema>;

export const BoardSchema = z.object({ name: z.string(), url: z.string(), ok: z.boolean(), count: z.number().int(), error: z.string().optional() });
export type Board = z.infer<typeof BoardSchema>;

export interface NoticesProvider {
  getNotices(input: { since: string; board?: string; keyword?: string; limit: number }): Promise<Notice[]>;
  listBoards(): Promise<Board[]>;
}
