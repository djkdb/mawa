import type { McpServerId, Source, SourceType, ToolCall, ToolResult } from '@mawa/shared';

/** A normalized unit of context. One per commit / PR / issue / email / event. */
export interface ContextItem {
  sourceId: string;
  type: SourceType;
  kind: string;
  title: string;
  timestamp?: string;
  url?: string;
  /** Short textual payload shown to the LLM. Size-capped. */
  summary: string;
  raw: Record<string, unknown>;
}

export interface AggregatedContext {
  period: { start: string; end: string };
  sources: Source[];
  items: ContextItem[];
  counts: Partial<Record<McpServerId, number>>;
  toolSummaries: Array<{ tool: string; summary: string }>;
}

const MAX_SUMMARY_CHARS = 600;

/**
 * Turns raw tool results into Sources + ContextItems. Items are identified by
 * `sourceId` (emitted by every MCP server), de-duplicated across tools, and
 * sorted newest-first. The returned `sources` array is the only set of ids a
 * report may cite.
 */
export function aggregateContext(
  results: Array<{ call: ToolCall; result: ToolResult }>,
  period: { start: string; end: string },
): AggregatedContext {
  const items = new Map<string, ContextItem>();
  const toolSummaries: Array<{ tool: string; summary: string }> = [];

  for (const { call, result } of results) {
    if (result.status !== 'ok') continue;
    toolSummaries.push({ tool: `${call.server}.${call.name}`, summary: result.output.summary });
    const data = result.output.data;
    const rows = Array.isArray(data) ? data : data && typeof data === 'object' ? [data] : [];
    for (const row of rows) {
      const item = normalize(call, row);
      if (item && !items.has(item.sourceId)) items.set(item.sourceId, item);
    }
  }

  const sorted = [...items.values()].sort((a, b) => (b.timestamp ?? '').localeCompare(a.timestamp ?? ''));
  const counts: Partial<Record<McpServerId, number>> = {};
  for (const it of sorted) counts[it.type] = (counts[it.type] ?? 0) + 1;

  return {
    period,
    sources: sorted.map(toSource),
    items: sorted,
    counts,
    toolSummaries,
  };
}

function toSource(item: ContextItem): Source {
  return {
    id: item.sourceId,
    type: item.type,
    title: item.title,
    ...(item.url ? { url: item.url } : {}),
    ...(item.timestamp ? { timestamp: item.timestamp } : {}),
    metadata: { kind: item.kind, ...displayFields(item.raw) },
  };
}

/** Structured fields the UI renders (state pills, labels, sender, place). Whitelisted and size-capped. */
const DISPLAY_KEYS = ['repo', 'number', 'state', 'labels', 'author', 'assignees', 'createdAt', 'mergedAt', 'reviewComments', 'additions', 'deletions', 'from', 'snippet', 'start', 'end', 'allDay', 'location', 'commitsInPeriod', 'openIssues', 'openPullRequests', 'language', 'course', 'module', 'due', 'action', 'submission'] as const;

function displayFields(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of DISPLAY_KEYS) {
    const v = raw[k];
    if (v === undefined || v === null) continue;
    if (typeof v === 'string') out[k] = v.slice(0, 200);
    else if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else if (Array.isArray(v)) out[k] = v.filter((x): x is string => typeof x === 'string').slice(0, 10);
  }
  if (typeof raw['sha'] === 'string') out['sha'] = raw['sha'].slice(0, 7);
  return out;
}

function normalize(call: ToolCall, row: unknown): ContextItem | null {
  if (!row || typeof row !== 'object') return null;
  const r = row as Record<string, unknown>;
  const sourceId = typeof r['sourceId'] === 'string' ? r['sourceId'] : null;
  if (!sourceId) return null;
  const kind = sourceId.split(':')[1] ?? 'item';
  const str = (k: string) => (typeof r[k] === 'string' ? (r[k] as string) : undefined);
  const url = str('url');
  const timestamp = str('date') ?? str('start') ?? str('due') ?? str('updatedAt') ?? str('lastPushedAt');

  let title: string;
  let summary: string;
  switch (kind) {
    case 'commit':
      title = (str('message') ?? '').split('\n')[0] ?? '';
      summary = `commit ${String(r['sha']).slice(0, 7)} in ${str('repo')}: ${title}`;
      break;
    case 'pr':
      title = str('title') ?? '';
      summary = `PR #${r['number']} (${str('state')}) in ${str('repo')}: ${title}; labels=${JSON.stringify(r['labels'] ?? [])}; reviewComments=${r['reviewComments'] ?? 0}`;
      break;
    case 'issue':
      title = str('title') ?? '';
      summary = `Issue #${r['number']} (${str('state')}) in ${str('repo')}: ${title}; labels=${JSON.stringify(r['labels'] ?? [])}`;
      break;
    case 'repo':
      title = str('repo') ?? '';
      summary = `Repo ${title}: ${r['commitsInPeriod']} commits this period, ${r['openIssues']} open issues, last push ${str('lastPushedAt')}`;
      break;
    case 'msg':
      title = str('subject') ?? '';
      summary = `Email from ${str('from')} on ${str('date')}: "${title}" — ${str('snippet') ?? ''}`;
      break;
    case 'due':
      title = `${str('course') ?? ''} ${str('title') ?? ''}`.trim();
      summary = `LMS deadline: ${title} (${str('module')}) due ${str('due')}${str('action') ? `, action: ${str('action')}` : ''}`;
      break;
    case 'assign':
      title = `${str('course') ?? ''} ${str('title') ?? ''}`.trim();
      summary = `LMS assignment: ${title} due ${str('due') ?? 'none'}, my submission: ${str('submission')}`;
      break;
    case 'course':
      title = str('title') ?? '';
      summary = `Course ${title} (${str('shortName')})`;
      break;
    case 'post':
      title = str('title') ?? '';
      summary = `Notice [${str('board') ?? ''}] "${title}" posted ${str('date')}${str('due') ? `, deadline ${str('due')}` : ''}`;
      break;
    case 'media':
      title = str('title') ?? '';
      summary = `Instagram ${str('fmt') ?? 'post'} "${title}" posted ${str('date')}: reach ${r['reach'] ?? '?'}, saves ${r['saved'] ?? '?'} (save rate ${r['saveRate'] ?? '?'}%), shares ${r['shares'] ?? '?'}, comments ${r['comments'] ?? '?'}`;
      break;
    case 'slot':
      title = str('title') || `${str('fmt') ?? ''} (no topic yet)`;
      summary = `Planned Instagram ${str('fmt') ?? 'post'} on ${str('date')}: ${title}; to do: ${str('kind')}${r['done'] ? ' (done)' : ''}`;
      break;
    case 'user':
      title = `${str('handle') ?? ''} (${str('tierName') ?? ''})`;
      summary = `Baekjoon (solved.ac) ${str('handle')}: ${str('tierName')}, rating ${r['rating']}, ${r['solvedCount']} problems solved, CLASS ${r['class']}, longest streak ${r['maxStreak'] ?? '?'} days`;
      break;
    case 'day':
      title = `${str('day')} 백준 ${r['solved']}문제`;
      summary = `Baekjoon solves on ${str('day')} (solved.ac day, from 06:00 KST): ${r['solved']}${r['frozen'] ? ' (streak freeze used)' : ''}`;
      break;
    case 'page':
      title = str('title') ?? '';
      summary = `Notion page "${title}"${str('path') ? ` in ${str('path')}` : ''}, edited ${str('date') ?? '?'}: ${(str('snippet') ?? str('text') ?? '').slice(0, 400)}`;
      break;
    case 'besttime':
      title = `${str('day')} ${r['hour']}:00`;
      summary = `Metricool best time to post on Instagram: ${str('day')} ${r['hour']}:00 KST (rank ${r['rank']} that day, score ${r['value']})`;
      break;
    case 'event':
      title = str('title') ?? '';
      summary = `Event "${title}" ${str('start')} → ${str('end')}${str('location') ? ` @ ${str('location')}` : ''}${str('description') ? `: ${str('description')}` : ''}`;
      break;
    default:
      title = str('title') ?? str('name') ?? sourceId;
      summary = JSON.stringify(r);
  }

  return {
    sourceId,
    type: call.server,
    kind,
    title,
    ...(timestamp ? { timestamp } : {}),
    ...(url ? { url } : {}),
    summary: summary.slice(0, MAX_SUMMARY_CHARS),
    raw: r,
  };
}
