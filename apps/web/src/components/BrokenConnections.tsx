import type { McpServerId } from '@mawa/shared';
import type { Status } from '../lib/client.js';
import { SERVER_NAME } from '../lib/copy.js';
import { hrefFor } from '../lib/useHashRoute.js';

/** A connection that worked and stopped (Google's 7-day expiry, a revoked token): said up front. */
export function BrokenConnections({ status }: { status: Status | null }) {
  const broken = status?.realMode.skipped.filter((s) => s.broken) ?? [];
  if (!broken.length) return null;
  const names = [...new Set(broken.map((s) => SERVER_NAME[s.id as McpServerId] ?? s.id))];
  return (
    <p role="alert" className="rounded-lg bg-danger/10 px-4 py-2.5 text-sm text-text">
      <b className="text-danger">연결이 끊긴 곳이 있어요:</b> {names.join(', ')} — <a href={hrefFor('connections')} className="text-accent hover:underline">연결 화면</a>에서 해제 후 다시 연결하세요. 그동안 리포트·브리핑에서 빠집니다.
    </p>
  );
}
