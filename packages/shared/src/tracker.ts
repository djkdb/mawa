import { z } from 'zod';

/**
 * Personal trackers: internship / job applications and 공모전·대외활동. Items are the user's own
 * records; suggestions are what the agent found in mail and calendar and the user has not confirmed
 * yet. Nothing found automatically becomes an item without the user's say-so.
 */

/** job = 인턴·취업, activity = 공모전·대외활동, collab = 협업·광고 (sponsored content: brand, deliverable, payment). */
export const TrackerKindSchema = z.enum(['job', 'activity', 'collab']);
export type TrackerKind = z.infer<typeof TrackerKindSchema>;

export const JOB_STAGES = ['관심', '지원 준비', '지원 완료', '서류 합격', '코딩테스트', '면접', '최종 합격', '불합격', '포기'] as const;
export const ACTIVITY_STAGES = ['관심', '지원 준비', '지원 완료', '선발', '진행 중', '결과물 제출', '수상·수료', '탈락', '포기'] as const;
export const COLLAB_STAGES = ['제안', '협의', '가이드 확인', '제작', '업로드 완료', '정산 대기', '정산 완료', '거절'] as const;
export const ACTIVITY_CATEGORIES = ['공모전', '대외활동', '해커톤', '서포터즈', '교육·캠프', '기타'] as const;
/** Stages after which an item is closed (no reminders). */
export const CLOSED_STAGES = new Set<string>(['최종 합격', '불합격', '포기', '수상·수료', '탈락', '정산 완료', '거절']);

export const stagesOf = (kind: TrackerKind): readonly string[] => (kind === 'job' ? JOB_STAGES : kind === 'collab' ? COLLAB_STAGES : ACTIVITY_STAGES);

export const TrackerDateSchema = z.object({
  /** What the date is: 지원 마감, 코딩테스트, 면접, 결과 발표, 제출 마감, 활동 시작 … */
  label: z.string().trim().min(1).max(30),
  /** ISO date or date-time. */
  at: z.string().min(10).max(40),
});
export type TrackerDate = z.infer<typeof TrackerDateSchema>;

export const TrackerItemInputSchema = z.object({
  kind: TrackerKindSchema,
  /** Company or activity name. */
  title: z.string().trim().min(1).max(120),
  /** Role (job) or field/track (activity). */
  role: z.string().trim().max(120).optional(),
  /** Organiser (activity) or team (job). */
  org: z.string().trim().max(120).optional(),
  category: z.enum(ACTIVITY_CATEGORIES).optional(),
  stage: z.string().trim().min(1).max(20),
  dates: z.array(TrackerDateSchema).max(12).default([]),
  url: z.url().max(500).optional(),
  notes: z.string().max(2000).optional(),
});
export type TrackerItemInput = z.infer<typeof TrackerItemInputSchema>;

export const TrackerItemSchema = TrackerItemInputSchema.extend({
  id: z.string(),
  origin: z.enum(['manual', 'gmail', 'calendar', 'notice', 'notion']),
  /** Source ids (gmail:msg:…, calendar:event:…) that back this item. */
  sources: z.array(z.string()).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TrackerItem = z.infer<typeof TrackerItemSchema>;

export const TrackerSuggestionSchema = z.object({
  id: z.string(),
  kind: TrackerKindSchema,
  title: z.string(),
  stage: z.string(),
  category: z.enum(ACTIVITY_CATEGORIES).optional(),
  dates: z.array(TrackerDateSchema).default([]),
  /** The existing item this would update (same organisation), if any. */
  updates: z.string().optional(),
  evidence: z.object({ sourceId: z.string(), subject: z.string(), from: z.string(), date: z.string(), url: z.string().optional() }),
  why: z.string(),
});
export type TrackerSuggestion = z.infer<typeof TrackerSuggestionSchema>;

// ------------------------------------------------------------------ dates in Korean mail text

/**
 * Dates written in mail ("11월 30일(일) 23:59까지", "12/3 오후 2시", "2026.12.05"), each with the
 * word around it that says what the date is. Years are inferred relative to `now` (a month more than
 * two months in the past means next year). Times default to 23:59 for deadlines, else 09:00.
 */
export function extractDates(text: string, now: Date): TrackerDate[] {
  const out: TrackerDate[] = [];
  const seen = new Set<string>();
  const re = /(?:(20\d{2})[.\-/년]\s*)?(\d{1,2})\s*(?:월|[./-])\s*(\d{1,2})\s*일?(?:\s*\([월화수목금토일]\))?(?:\s*(오전|오후)?\s*(\d{1,2})(?::(\d{2})|\s*시(?:\s*(\d{1,2})\s*분)?))?/g;
  for (const m of text.matchAll(re)) {
    const month = Number(m[2]), day = Number(m[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) continue;
    // "1.5배", "3/4 분기" style false positives: require a date-ish neighbour when there is no 월/일.
    if (!/월/.test(m[0]) && !m[1] && !/일|\(|까지|마감|오전|오후|:/.test(text.slice(m.index ?? 0, (m.index ?? 0) + m[0].length + 4))) continue;
    let year = m[1] ? Number(m[1]) : now.getFullYear();
    if (!m[1] && month < now.getMonth() + 1 - 2) year += 1;
    let hour = m[5] !== undefined ? Number(m[5]) : null;
    const minute = m[6] !== undefined ? Number(m[6]) : m[7] !== undefined ? Number(m[7]) : 0;
    if (hour !== null && m[4] === '오후' && hour < 12) hour += 12;
    const start = m.index ?? 0;
    const label = labelFor(text.slice(Math.max(0, start - 18), start), text.slice(start + m[0].length, start + m[0].length + 8));
    if (hour === null) hour = /마감|까지|제출|업로드/.test(label) ? 23 : 9;
    const at = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(hour === 23 && m[5] === undefined ? 59 : minute).padStart(2, '0')}:00+09:00`;
    const key = `${label}|${at}`;
    if (!seen.has(key)) { seen.add(key); out.push({ label, at }); }
  }
  return out;
}

const LABELS: Array<[RegExp, string]> = [
  [/코딩\s*테스트|코테|온라인\s*테스트|과제\s*전형/g, '코딩테스트'],
  [/면접|인터뷰/g, '면접'],
  [/발표|결과/g, '결과 발표'],
  [/업로드|게시일|게재|포스팅/g, '업로드'],
  [/정산|입금|지급/g, '정산'],
  [/제출/g, '제출 마감'],
  [/마감|접수/g, '마감'],
  [/발대식|오리엔테이션|OT|시작|개강/g, '시작'],
];
/** The label word nearest before the date wins; "…까지" right after it means a deadline. */
function labelFor(before: string, after: string): string {
  let best: { at: number; label: string } | null = null;
  for (const [re, label] of LABELS) for (const m of before.matchAll(re)) if (!best || (m.index ?? 0) > best.at) best = { at: m.index ?? 0, label };
  if (best) return best.label;
  if (/까지|마감/.test(after)) return '마감';
  // "12월 5일 업로드 희망": the word right after the date names it when nothing before does.
  for (const [re, label] of LABELS) { re.lastIndex = 0; if (re.test(after)) return label; }
  return '일정';
}

// ------------------------------------------------------------------ detection

const JOB_PLATFORMS = /greetinghr|ninehire|wanted\.co\.kr|programmers\.co\.kr|jobkorea|saramin|rocketpunch|jumpit|lever\.co|greenhouse\.io|recruit|careers?\b|채용/i;
const JOB_WORDS = /인턴|채용|전형|서류|코딩\s*테스트|코테|면접|지원서|입사|recruit|interview|application/i;
const ACT_PLATFORMS = /linkareer|wevity|thinkcontest|allcon|campuspick|contestkorea|dacon|devpost|wanted\.co\.kr\/events/i;
const ACT_WORDS: Array<[RegExp, (typeof ACTIVITY_CATEGORIES)[number]]> = [
  [/해커톤|아이디어톤|메이커톤/, '해커톤'],
  [/서포터즈|기자단|홍보대사|앰배서더|ambassador/i, '서포터즈'],
  [/공모전|경진대회|챌린지|contest|competition/i, '공모전'],
  [/부트캠프|캠프|교육생|아카데미|SSAFY|소프트웨어\s*마에스트로|부스트캠프/i, '교육·캠프'],
  [/대외활동|동아리|봉사단/, '대외활동'],
];
const NOISE = /광고|\(광고\)|뉴스레터|newsletter|unsubscribe|수신\s*거부|프로모션|할인/i;
/** A brand asking to work together (not an ad mailed to me: those start with the legal "(광고)" mark). */
const COLLAB_WORDS = /협찬|광고\s*(제안|문의|협업|집행|의뢰|캠페인)|유료\s*광고|브랜디드|콘텐츠\s*(제작\s*)?(의뢰|제안|협업)|협업\s*(제안|문의|요청)|원고료|체험단|파트너십|인플루언서|PPL|sponsor|collab(oration)?|paid\s*partnership/i;
const isCollabMail = (subject: string, snippet: string) => !/^\s*[([]\s*광고\s*[)\]]/.test(subject) && (COLLAB_WORDS.test(subject) || /원고료|협찬|광고\s*제안/.test(snippet));
function collabStage(text: string): string {
  if (/입금\s*(완료|되었|드렸)|지급\s*완료|정산\s*완료|송금\s*완료/.test(text)) return '정산 완료';
  if (/아쉽게도|진행이\s*어렵|보류|취소|다음\s*기회/.test(text)) return '거절';
  if (/정산|세금계산서|원천징수|입금\s*(예정|안내|일)|지급\s*(예정|안내)|계좌|신분증\s*사본/.test(text)) return '정산 대기';
  if (/업로드\s*(확인|완료)|게시\s*(확인|완료)|게재\s*확인|링크\s*(전달|공유)/.test(text)) return '업로드 완료';
  if (/검수|초안|시안|촬영|편집\s*본/.test(text)) return '제작';
  if (/가이드|브리프|brief|키\s*메시지|필수\s*(문구|해시태그|멘션)/i.test(text)) return '가이드 확인';
  if (/단가|견적|금액|조건|일정\s*(조율|협의)|계약/.test(text)) return '협의';
  return '제안';
}

function jobStage(text: string): string {
  if (/최종\s*(합격|선발)|입사를\s*축하|offer/i.test(text)) return '최종 합격';
  if (/불합격|아쉽게도|함께하지\s*못|모시지\s*못|unfortunately|not\s+moving\s+forward/i.test(text)) return '불합격';
  if (/면접|인터뷰|interview/i.test(text)) return '면접';
  if (/코딩\s*테스트|코테|과제\s*전형|온라인\s*테스트|coding\s*test|assessment/i.test(text)) return '코딩테스트';
  if (/서류\s*(전형\s*)?(합격|통과)/.test(text)) return '서류 합격';
  if (/지원(이)?\s*(완료|접수)|접수\s*완료|지원해\s*주셔서|application\s*(received|submitted)/i.test(text)) return '지원 완료';
  return '관심';
}
function activityStage(text: string): string {
  if (/수상|입상|우수상|대상|최우수|수료/.test(text)) return '수상·수료';
  if (/불합격|탈락|아쉽게도|함께하지\s*못/.test(text)) return '탈락';
  if (/(최종\s*)?(선발|합격)/.test(text)) return '선발';
  if (/제출\s*(완료|확인)|접수\s*확인/.test(text)) return '결과물 제출';
  if (/지원(이)?\s*(완료|접수)|접수\s*완료|신청\s*완료/.test(text)) return '지원 완료';
  if (/발대식|오리엔테이션|활동\s*안내|미션/.test(text)) return '진행 중';
  return '관심';
}

/** "[QueryPie] 서류 전형 결과 안내" → QueryPie; "그리팅 <noreply@greetinghr.com>" on behalf of X → subject bracket wins. */
export function orgOf(subject: string, from: string): string {
  const br = subject.match(/^\s*[[【(]([^\]】)]{2,30})[\]】)]/);
  if (br?.[1] && !/광고|안내|공지|알림/.test(br[1])) return br[1].trim();
  const name = from.match(/^"?([^"<]+?)"?\s*</)?.[1]?.trim();
  if (name && !/no-?reply|notification|알림|greeting|그리팅|원티드|wanted|프로그래머스|programmers|잡코리아|사람인|링커리어/i.test(name)) return name.replace(/\s*(채용|인사)?(팀|담당자?)$/, '').trim();
  const dom = from.match(/@([a-z0-9-]+)\./i)?.[1];
  return dom && !/gmail|naver|daum|hanmail|greetinghr|ninehire|wanted|programmers/i.test(dom) ? dom : (subject.replace(/\s+/g, ' ').slice(0, 30) || from);
}

const ACT_PLATFORM_NAMES = /링커리어|위비티|씽굿|올콘|캠퍼스픽|콘테스트코리아|데이콘|원티드|linkareer|wevity|dacon/i;
/** For 공모전·대외활동 the subject names the activity; a platform's [bracket] is dropped, status words too. */
export function activityTitle(subject: string, from: string): string {
  const br = subject.match(/^\s*[[【(]([^\]】)]{2,30})[\]】)]\s*/);
  const rest = (br && ACT_PLATFORM_NAMES.test(br[1] ?? '') ? subject.slice(br[0].length) : subject)
    .replace(/\s*(접수|지원|신청)\s*(완료|확인).*$|\s*(합격|선발|결과|발표|안내|공지)(\s*(안내|공지|드립니다))?\s*$/g, '')
    .trim();
  return rest || orgOf(subject, from);
}

export const normOrg = (s: string) => s.toLowerCase().replace(/\(주\)|주식회사|㈜|inc\.?|corp\.?|co\.,?\s*ltd\.?|\s+|[^\p{L}\p{N}]/gu, '');

export interface DetectInput {
  emails: Array<{ sourceId: string; subject: string; from: string; date: string; snippet: string; url?: string }>;
  events?: Array<{ sourceId: string; title: string; start: string; description?: string | null }>;
  items: TrackerItem[];
  /** Source ids the user dismissed or already accepted. */
  handled: Set<string>;
  now: Date;
}

/**
 * Rules, not a model: mail from hiring platforms or with hiring words becomes a job suggestion; mail
 * with 공모전·대외활동 words or from those platforms an activity suggestion. Stage and dates come
 * from the text; when the organisation matches an open item, the suggestion updates that item.
 * Calendar events titled 면접/코딩테스트 attach to a matching job. Every suggestion keeps its evidence.
 */
export function detectSuggestions({ emails, events = [], items, handled, now }: DetectInput): TrackerSuggestion[] {
  const out: TrackerSuggestion[] = [];
  const byOrg = new Map(items.filter((i) => !CLOSED_STAGES.has(i.stage)).map((i) => [`${i.kind}:${normOrg(i.title)}`, i]));
  const collabOrgs = new Set(items.filter((i) => i.kind === 'collab' && !CLOSED_STAGES.has(i.stage)).map((i) => normOrg(i.title)));
  for (const m of emails) {
    if (handled.has(m.sourceId)) continue;
    const text = `${m.subject} ${m.snippet}`;
    // Mail from a brand already being worked with is part of that work, even without offer words ("광고 정산 안내").
    const isCollab = isCollabMail(m.subject, m.snippet) || collabOrgs.has(normOrg(orgOf(m.subject, m.from)));
    if (!isCollab && NOISE.test(m.subject)) continue;
    const isActivity = !isCollab && (ACT_PLATFORMS.test(m.from) || ACT_WORDS.some(([re]) => re.test(m.subject)));
    const isJob = !isCollab && !isActivity && (JOB_PLATFORMS.test(m.from) || JOB_WORDS.test(m.subject));
    if (!isCollab && !isActivity && !isJob) continue;
    const kind: TrackerKind = isCollab ? 'collab' : isActivity ? 'activity' : 'job';
    const title = kind === 'activity' ? activityTitle(m.subject, m.from) : orgOf(m.subject, m.from);
    const stage = kind === 'job' ? jobStage(text) : kind === 'collab' ? collabStage(text) : activityStage(text);
    const category = kind === 'activity' ? (ACT_WORDS.find(([re]) => re.test(text))?.[1] ?? '기타') : undefined;
    const existing = byOrg.get(`${kind}:${normOrg(title)}`);
    // An update that does not move the item forward (same or earlier stage) is not worth a card.
    if (existing) {
      const order = stagesOf(kind);
      const terminal = CLOSED_STAGES.has(stage);
      if (!terminal && order.indexOf(stage) <= order.indexOf(existing.stage) && !extractDates(text, now).length) continue;
    }
    out.push({
      id: `sug_${m.sourceId}`,
      kind,
      title: existing?.title ?? title,
      stage: existing && stage === '관심' ? existing.stage : stage,
      ...(category ? { category } : {}),
      dates: extractDates(text, now),
      ...(existing ? { updates: existing.id } : {}),
      evidence: { sourceId: m.sourceId, subject: m.subject, from: m.from, date: m.date, ...(m.url ? { url: m.url } : {}) },
      why: existing ? `「${existing.title}」의 새 소식 (${stage})` : kind === 'job' ? `채용 관련 메일 (${stage})` : kind === 'collab' ? `협업·광고 메일 (${stage})` : `${category} 관련 메일 (${stage})`,
    });
  }
  for (const e of events) {
    if (handled.has(e.sourceId)) continue;
    const m = e.title.match(/(면접|코딩\s*테스트|코테|인터뷰)/);
    if (!m) continue;
    const job = [...byOrg.values()].find((i) => i.kind === 'job' && normOrg(e.title).includes(normOrg(i.title)));
    if (!job) continue;
    const label = /면접|인터뷰/.test(m[1] ?? '') ? '면접' : '코딩테스트';
    if (job.dates.some((d) => d.label === label && d.at.slice(0, 10) === e.start.slice(0, 10))) continue;
    out.push({ id: `sug_${e.sourceId}`, kind: 'job', title: job.title, stage: label, dates: [{ label, at: e.start }], updates: job.id, evidence: { sourceId: e.sourceId, subject: e.title, from: '캘린더', date: e.start }, why: `캘린더에 「${job.title}」 ${label} 일정` });
  }
  // Newest evidence first; one suggestion per organisation and stage.
  const seen = new Set<string>();
  return out.sort((a, b) => b.evidence.date.localeCompare(a.evidence.date)).filter((s) => { const k = `${s.kind}:${normOrg(s.title)}:${s.stage}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

// ------------------------------------------------------------------ deadlines

export interface Upcoming { item: TrackerItem; date: TrackerDate; days: number }

/** Dates of open items from today on, soonest first; `days` is whole days in Asia/Seoul. */
export function upcomingDates(items: TrackerItem[], now: Date, horizonDays = 30): Upcoming[] {
  const dayOf = (t: number) => Math.floor((t + 9 * 3600_000) / 86_400_000);
  const today = dayOf(now.getTime());
  return items
    .filter((i) => !CLOSED_STAGES.has(i.stage))
    .flatMap((item) => item.dates.map((date) => ({ item, date, days: dayOf(Date.parse(date.at)) - today })))
    .filter((u) => Number.isFinite(u.days) && u.days >= 0 && u.days <= horizonDays)
    .sort((a, b) => Date.parse(a.date.at) - Date.parse(b.date.at));
}

export const dday = (days: number) => (days === 0 ? 'D-day' : `D-${days}`);
