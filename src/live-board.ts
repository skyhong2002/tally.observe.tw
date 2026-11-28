import type { LiveReading, LiveSnapshot } from './live-snapshot.ts';

export const MAYOR_RACES: readonly { id: string; city: string; choices: readonly string[] }[] = [
  { id: '2026-C1-臺北市', city: '臺北市', choices: ['郭璽', '林志成', '沈伯洋', '蕭文乾', '蔣萬安', '唐新民'] },
  { id: '2026-C1-新北市', city: '新北市', choices: ['蘇巧慧', '蘇輝湟', '李四川'] },
  { id: '2026-C1-桃園市', city: '桃園市', choices: ['黃世杰', '張善政'] },
  { id: '2026-C1-臺中市', city: '臺中市', choices: ['何欣純', '洪麗華', '江啟臣'] },
  { id: '2026-C1-臺南市', city: '臺南市', choices: ['蕭燐洪', '謝龍介', '陳亭妃', '葉人文'] },
  { id: '2026-C1-高雄市', city: '高雄市', choices: ['張靜', '王肇民', '柯志恩', '洪方隆', '賴瑞隆'] },
];

export const STALE_AFTER_MS = 2 * 60_000;
export const POLL_MS = 10_000;
/** Only sources whose latest panel is within this window of the race's newest panel count. */
export const RECENT_WINDOW_MS = 5 * 60_000;
export const FOOTNOTE = '票數為各電視台與中選會直播畫面上顯示的數字，經畫面辨識取得，非官方結果。';

export type CandidateRow = { name: string; votes?: number; min?: number; max?: number; reported: number; share?: number; leader: boolean };
export type RaceSummary = { id: string; city: string; sources: string[]; latestAt?: string; latestClock?: string; rows: CandidateRow[] };

const time = (value: string) => Date.parse(value);

export type CandidateInfo = { race: string; no: number; party: string | null; avatar?: string;
  credit?: { source: string; photo?: string; artist?: string; license?: string } };
export type CandidateBook = Record<string, CandidateInfo>;

/** Party colours: `mark` reads on the dark board, `ink` draws the sketch on its white silhouette. */
export const PARTY_STYLE: Record<string, { short: string; mark: string; ink: string }> = {
  中國國民黨: { short: '國民黨', mark: '#5b84ff', ink: '#1f3c9e' },
  民主進步黨: { short: '民進黨', mark: '#3fbf63', ink: '#1b7a34' },
  台灣民眾黨: { short: '民眾黨', mark: '#2fc6c6', ink: '#137f80' },
  時代力量: { short: '時代力量', mark: '#f4c430', ink: '#8a6a00' },
};
export const UNKNOWN_PARTY = { short: '', mark: '#8b919c', ink: '#4b5058' };
export function partyStyle(party: string | null | undefined) {
  return (party && PARTY_STYLE[party]) || UNKNOWN_PARTY;
}

/** Latest reading per source for one race (by capturedAt). */
export function latestPerSource(readings: readonly LiveReading[], raceId: string): LiveReading[] {
  const bySource = new Map<string, LiveReading>();
  for (const reading of readings) {
    if (reading.raceId !== raceId || !reading.votes) continue;
    const current = bySource.get(reading.source);
    if (!current || time(reading.capturedAt) > time(current.capturedAt)) bySource.set(reading.source, reading);
  }
  return [...bySource.values()];
}

export function median(values: readonly number[]): number | undefined {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export function summarizeRace(snapshot: Pick<LiveSnapshot, 'contests' | 'latest' | 'samples'>, race: (typeof MAYOR_RACES)[number]): RaceSummary {
  const contest = snapshot.contests?.find(item => item.id === race.id);
  const choices = contest?.choices?.length ? contest.choices : race.choices;
  const all = latestPerSource([...(snapshot.samples ?? []), ...(snapshot.latest ?? [])], race.id);
  // A source whose latest panel is much older than the newest one (e.g. a pre-count 0) would drag the median down.
  const newestAt = Math.max(...all.map(reading => time(reading.capturedAt)));
  const recent = all.filter(reading => newestAt - time(reading.capturedAt) <= RECENT_WINDOW_MS);
  // Once any source shows votes, an all-zero panel is a channel that has not started updating, not evidence of 0.
  const counted = recent.filter(reading => Object.values(reading.votes).some(value => value > 0));
  const readings = counted.length ? counted : recent;
  const rows: CandidateRow[] = choices.map(name => {
    const values = readings.map(reading => reading.votes[name]).filter((value): value is number => Number.isFinite(value));
    return { name, votes: median(values), min: values.length ? Math.min(...values) : undefined,
      max: values.length ? Math.max(...values) : undefined, reported: values.length, leader: false };
  });
  const total = rows.reduce((sum, row) => sum + (row.votes ?? 0), 0);
  for (const row of rows) if (row.votes !== undefined && total > 0) row.share = row.votes / total;
  rows.sort((a, b) => (b.votes ?? -1) - (a.votes ?? -1) || choices.indexOf(a.name) - choices.indexOf(b.name));
  if (rows[0]?.votes) rows[0].leader = true;
  const newest = readings.reduce<LiveReading | undefined>((best, reading) =>
    !best || time(reading.capturedAt) > time(best.capturedAt) ? reading : best, undefined);
  return { id: race.id, city: race.city, sources: readings.map(reading => reading.source).sort(),
    latestAt: newest?.capturedAt, latestClock: newest?.screenClock, rows };
}

export function summarizeBoard(snapshot: LiveSnapshot): RaceSummary[] {
  return MAYOR_RACES.map(race => summarizeRace(snapshot, race));
}

export function isStale(snapshot: Pick<LiveSnapshot, 'generatedAt'>, now: number): boolean {
  const generated = time(snapshot.generatedAt);
  return !Number.isFinite(generated) || now - generated > STALE_AFTER_MS;
}

const clockFormat = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const voteFormat = new Intl.NumberFormat('zh-TW');

export function taipeiClock(iso: string): string {
  const value = time(iso);
  return Number.isFinite(value) ? clockFormat.format(value) : '';
}

export const formatVotes = (votes: number) => voteFormat.format(votes);

export function reportLine(summary: RaceSummary): string {
  if (!summary.sources.length) return '尚未開出';
  const clock = summary.latestClock || (summary.latestAt ? taipeiClock(summary.latestAt) : '');
  return `${summary.sources.length} 台回報${clock ? `・最新 ${clock}` : ''}`;
}

export function spreadLine(row: CandidateRow): string | undefined {
  if (row.min === undefined || row.max === undefined || row.min === row.max) return undefined;
  return `各台 ${formatVotes(row.min)}–${formatVotes(row.max)}`;
}

/** Counting begins 16:00 Asia/Taipei (08:00Z) on election day. */
export function countingStart(snapshot: Pick<LiveSnapshot, 'election'>): number {
  return Date.parse(`${snapshot.election}T08:00:00Z`);
}

export function boardStatus(snapshot: LiveSnapshot, now: number, fetchFailed = false): string {
  const parts: string[] = [];
  const summaries = summarizeBoard(snapshot);
  const reporting = summaries.filter(summary => summary.sources.length).length;
  if (!reporting) {
    const start = countingStart(snapshot);
    parts.push(Number.isFinite(start) && now < start ? '16:00 開票，等候第一筆畫面' : '已開票，等候第一筆畫面');
  } else {
    const capturing = snapshot.sources.filter(source => source.state === 'capturing').length;
    parts.push(`${reporting} / 6 市已有畫面・${capturing} 個來源擷取中・資料更新 ${taipeiClock(snapshot.generatedAt)}`);
  }
  if (fetchFailed) parts.push('暫時無法取得最新資料，顯示上一次結果');
  else if (isStale(snapshot, now)) parts.push(`資料已超過 2 分鐘未更新`);
  return parts.join('。');
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderAvatar(info: CandidateInfo, name: string, ink: string): HTMLElement {
  const wrap = info.credit?.photo ? el('a', 'lb-avatar') : el('span', 'lb-avatar');
  if (wrap instanceof HTMLAnchorElement) {
    wrap.href = info.credit!.photo!;
    wrap.target = '_blank';
    wrap.rel = 'noopener';
    const credit = [info.credit!.artist, info.credit!.license].filter(Boolean).join('・');
    wrap.title = `${name}素描（tag.observe.tw）・照片：${credit || 'Wikimedia Commons'}`;
    wrap.setAttribute('aria-label', `${name}照片出處`);
  }
  for (const layer of ['fill', 'ink'] as const) {
    const span = el('span', `lb-avatar-${layer}`);
    span.setAttribute('aria-hidden', 'true');
    span.style.setProperty('--layer', `url("/candidates/${info.avatar}-${layer}.webp")`);
    if (layer === 'ink') span.style.background = ink;
    wrap.append(span);
  }
  return wrap;
}

function renderCard(summary: RaceSummary, book: CandidateBook = {}): HTMLElement {
  const card = el('li', 'lb-card');
  const head = el('div', 'lb-head');
  const title = el('h3', 'lb-city', summary.city);
  title.id = `lb-${summary.city}`;
  head.append(title, el('p', 'lb-meta', reportLine(summary)));
  const list = el('ol', 'lb-rows');
  list.setAttribute('aria-labelledby', title.id);
  for (const row of summary.rows) {
    const item = el('li', row.leader ? 'lb-row is-leader' : 'lb-row');
    const info = book[row.name];
    const style = partyStyle(info?.party);
    item.style.setProperty('--party', style.mark);
    if (info?.avatar) item.append(renderAvatar(info, row.name, style.ink));
    else item.append(el('span', 'lb-avatar is-blank', info ? String(info.no) : ''));
    const name = el('span', 'lb-name');
    if (info) name.append(el('span', 'lb-no', `${info.no}號`));
    name.append(el('span', 'lb-person', row.name));
    if (style.short) name.append(el('span', 'lb-party', style.short));
    const votes = el('span', 'lb-votes', row.votes === undefined ? (summary.sources.length ? '未顯示' : '尚未開出') : formatVotes(row.votes));
    if (row.votes === undefined) votes.classList.add('is-empty');
    item.append(name, votes);
    if (row.share !== undefined) {
      const bar = el('span', 'lb-bar');
      bar.setAttribute('aria-hidden', 'true');
      const fill = el('span');
      fill.style.width = `${(row.share * 100).toFixed(1)}%`;
      bar.append(fill);
      item.append(bar, el('span', 'lb-share', `${(row.share * 100).toFixed(1)}%`));
    }
    const spread = spreadLine(row);
    if (spread) item.append(el('span', 'lb-spread', spread));
    else if (row.votes !== undefined && row.reported < summary.sources.length) item.append(el('span', 'lb-spread', `${row.reported} 台顯示`));
    list.append(item);
  }
  card.append(head, list);
  return card;
}

export function mountLiveBoard(root: HTMLElement): void {
  const status = root.querySelector<HTMLElement>('[data-live-status]') ?? root.appendChild(el('p', 'lb-status'));
  status.setAttribute('aria-live', 'polite');
  const grid = root.querySelector<HTMLElement>('[data-live-grid]') ?? root.appendChild(el('ol', 'lb-grid'));
  let last: LiveSnapshot | undefined;
  let book: CandidateBook = {};
  void fetch('/candidates/2026-mayors.json').then(response => response.ok ? response.json() : {}).then((data: CandidateBook) => {
    book = data;
    render(false);
  }).catch(() => undefined);
  let lastStatus = '';
  const setStatus = (text: string) => { if (text !== lastStatus) status.textContent = lastStatus = text; };
  const render = (fetchFailed: boolean) => {
    if (!last) {
      grid.replaceChildren(...MAYOR_RACES.map(race => renderCard({ id: race.id, city: race.city, sources: [],
        rows: race.choices.map(name => ({ name, reported: 0, leader: false })) }, book)));
      setStatus(fetchFailed ? '暫時無法取得開票資料，稍後自動重試' : '載入中…');
      return;
    }
    grid.replaceChildren(...summarizeBoard(last).map(summary => renderCard(summary, book)));
    setStatus(boardStatus(last, Date.now(), fetchFailed));
  };
  const poll = async () => {
    if (document.hidden) return;
    try {
      const response = await fetch('/live-monitor.json', { cache: 'no-store' });
      if (!response.ok) throw new Error(String(response.status));
      last = await response.json() as LiveSnapshot;
      render(false);
    } catch {
      render(true);
    }
  };
  render(false);
  void poll();
  setInterval(() => void poll(), POLL_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void poll(); });
}

if (typeof document !== 'undefined') {
  const root = document.getElementById('live');
  if (root) mountLiveBoard(root);
}
