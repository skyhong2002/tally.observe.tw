import { feeds } from './live-feeds.ts';
import type { Feed } from './live-feeds.ts';
import { markWinners } from './council-seats.ts';
import type { LiveReading, LiveSnapshot } from './live-snapshot.ts';
import type { OfficialRace, OfficialSnapshot } from './cec-official.ts';
import type { MediaSnapshot } from './media-official.ts';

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

export type CandidateRow = { name: string; no?: number; officialParty?: string;
  /** Shown number: the channels' median, or the CEC's published count when that is higher (see `fromOfficial`). */
  votes?: number;
  /** Median across channels (the box-plot tick). */
  median?: number;
  /** CEC published count, when the race has a CEC page snapshot. */
  official?: number;
  /** True when `votes` is the CEC count because the channels' median was below it (or no channel showed a number). */
  fromOfficial?: boolean;
  min?: number; q1?: number; q3?: number; max?: number; reported: number; share?: number; leader: boolean;
  /** Each source's value for this candidate, highest first. */
  bySource?: { source: string; votes: number; capturedAt: string }[] };
export type RaceSummary = { id: string; city: string; sources: string[]; latestAt?: string; latestClock?: string; rows: CandidateRow[]; excluded?: { source: string; reason: string }[]; official?: { url: string } };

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
  if (!party) return UNKNOWN_PARTY;
  return PARTY_STYLE[party] ?? { ...UNKNOWN_PARTY, short: /無黨籍|未經政黨推薦/.test(party) ? '無黨籍' : party };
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

/**
 * Lower and upper quartiles by linear interpolation between order statistics (Hyndman–Fan type 7,
 * the default in R and NumPy): for p in {0.25, 0.75}, h = (n - 1) * p and
 * Q(p) = x[floor(h)] + (h - floor(h)) * (x[floor(h) + 1] - x[floor(h)]) over the sorted values.
 * One value gives q1 = q3 = that value; two values give the points a quarter and three quarters of the way between them.
 * Results are rounded to whole votes, like `median`.
 */
export function quartiles(values: readonly number[]): { q1: number; q3: number } | undefined {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => {
    const h = (sorted.length - 1) * p;
    const lo = Math.floor(h);
    const hi = Math.min(lo + 1, sorted.length - 1);
    return Math.round(sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo]));
  };
  return { q1: at(0.25), q3: at(0.75) };
}

/**
 * Median of the channels per candidate. With `official` (the CEC result page), a candidate whose median is below the
 * CEC's published count shows the CEC count instead: the CEC number is a floor no channel should trail.
 */
export function summarizeRace(snapshot: Pick<LiveSnapshot, 'contests' | 'latest' | 'samples'>, race: (typeof MAYOR_RACES)[number] & { n?: number[] }, official?: OfficialRace): RaceSummary {
  const contest = snapshot.contests?.find(item => item.id === race.id);
  const choices = contest?.choices?.length ? contest.choices : race.choices;
  const all = latestPerSource([...(snapshot.samples ?? []), ...(snapshot.latest ?? [])], race.id);
  // A source whose latest panel is much older than the newest one (e.g. a pre-count 0) would drag the median down.
  const newestAt = Math.max(...all.map(reading => time(reading.capturedAt)));
  const recent = all.filter(reading => newestAt - time(reading.capturedAt) <= RECENT_WINDOW_MS);
  // Once any source shows votes, an all-zero panel is a channel that has not started updating, not evidence of 0.
  const counted = recent.filter(reading => Object.values(reading.votes).some(value => value > 0));
  const candidates = counted.length ? counted : recent;
  // A panel far below the other channels is showing another region or a partial graphic, not this race's count.
  const totalOf = (reading: LiveReading) => Object.values(reading.votes).reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0);
  const typical = median(candidates.map(totalOf)) ?? 0;
  const readings = typical > 0 ? candidates.filter(reading => totalOf(reading) >= typical * 0.25) : candidates;
  const excluded = all.filter(reading => !readings.includes(reading)).map(reading => ({
    source: reading.source,
    reason: !recent.includes(reading) ? '距最新取樣超過 5 分鐘' : !candidates.includes(reading) ? '全為零票' : '合計低於各台合計中位數的四分之一',
  }));
  // Council rosters are in ballot order. The CEC may spell the same name with a different separator.
  const council = /^2026-T[12]-/.test(race.id);
  const rows: CandidateRow[] = choices.map((name, index) => {
    const values = readings.map(reading => reading.votes[name]).filter((value): value is number => Number.isFinite(value));
    const quarter = quartiles(values);
    const middle = median(values);
    const rosterIndex = council ? race.choices.indexOf(name) : -1;
    const ballotIndex = rosterIndex < 0 ? index : rosterIndex;
    const no = council ? race.n?.[ballotIndex] ?? ballotIndex + 1 : undefined;
    const candidate = official?.candidates.find(item => no === undefined ? item.name === name : item.no === no);
    const cec = candidate?.votes;
    const fromOfficial = cec !== undefined && cec > 0 && (middle === undefined || cec > middle);
    return { name, ...(no ? { no } : {}), ...(candidate?.party ? { officialParty: candidate.party } : {}), votes: fromOfficial ? cec : middle, median: middle, ...(cec !== undefined ? { official: cec } : {}), ...(fromOfficial ? { fromOfficial } : {}), min: values.length ? Math.min(...values) : undefined, q1: quarter?.q1, q3: quarter?.q3,
      max: values.length ? Math.max(...values) : undefined, reported: values.length, leader: false,
      bySource: readings.flatMap(reading => Number.isFinite(reading.votes[name]) ? [{ source: reading.source, votes: reading.votes[name], capturedAt: reading.capturedAt }] : [])
        .sort((a, b) => b.votes - a.votes) };
  });
  const total = rows.reduce((sum, row) => sum + (row.votes ?? 0), 0);
  for (const row of rows) if (row.votes !== undefined && total > 0) row.share = row.votes / total;
  rows.sort((a, b) => (b.votes ?? -1) - (a.votes ?? -1) || choices.indexOf(a.name) - choices.indexOf(b.name));
  if (rows[0]?.votes && rows[0].votes !== rows[1]?.votes) rows[0].leader = true;
  const newest = readings.reduce<LiveReading | undefined>((best, reading) =>
    !best || time(reading.capturedAt) > time(best.capturedAt) ? reading : best, undefined);
  return { id: race.id, city: race.city, sources: readings.map(reading => reading.source).sort(),
    latestAt: newest?.capturedAt, latestClock: newest?.screenClock, rows, excluded, ...(official ? { official: { url: official.url } } : {}) };
}

export type ChannelPace = { source: string; name: string; ratio: number; races: number; latestAt: string; videoId?: string };
export type OfficialPace = { ratio: number; stationsReported: number; stationsTotal: number; races: number; updatedAt?: string };
export type PaceBoard = { channels: ChannelPace[]; official?: OfficialPace };
/** Ignore a channel's panel for a race when it is older than this (it may have switched to other races). */
export const PACE_MAX_AGE_MS = 15 * 60_000;
const isCec = (source: string) => source === 'cec' || source.startsWith('cec-');

/**
 * Each channel's six-city mayor counts relative to a baseline: the CEC broadcast when it has a panel
 * for the race, otherwise the median channel. For every race, a channel's latest top-two total is divided
 * by the baseline total, then averaged over the races it shows. 1 = the same count as the baseline.
 */
export function channelPace(snapshot: LiveSnapshot, official?: OfficialSnapshot): PaceBoard {
  const officialRatios: number[] = [];
  let stationsReported = 0;
  let stationsTotal = 0;
  let officialUpdated: string | undefined;
  const names = new Map((snapshot.sources ?? []).map(source => [source.id, source.name]));
  const perSource = new Map<string, { ratios: number[]; latestAt: string; videoId?: string }>();
  for (const race of MAYOR_RACES) {
    const summary = summarizeRace(snapshot, race);
    const top = summary.rows.filter(row => row.votes !== undefined).slice(0, 2).map(row => row.name);
    if (top.length < 2) continue;
    const all = latestPerSource([...(snapshot.samples ?? []), ...(snapshot.latest ?? [])], race.id);
    const newest = Math.max(...all.map(reading => time(reading.capturedAt)));
    const totals = all
      .filter(reading => newest - time(reading.capturedAt) <= PACE_MAX_AGE_MS && top.every(name => Number.isFinite(reading.votes[name])))
      .map(reading => ({ reading, total: top.reduce((sum, name) => sum + reading.votes[name], 0) }))
      .filter(item => item.total > 0);
    const channels = totals.filter(item => !isCec(item.reading.source));
    const baseline = median(channels.map(item => item.total));
    if (!baseline || channels.length < 3) continue;
    const officialRace = official?.races.find(item => item.raceId === race.id);
    if (officialRace) {
      const officialTotal = top.reduce((sum, name) => sum + (officialRace.candidates.find(candidate => candidate.name === name)?.votes ?? 0), 0);
      officialRatios.push(officialTotal / baseline);
      stationsReported += officialRace.stationsReported;
      stationsTotal += officialRace.stationsTotal;
      if (officialRace.updatedAt && (!officialUpdated || officialRace.updatedAt > officialUpdated)) officialUpdated = officialRace.updatedAt;
    }
    for (const { reading, total } of channels) {
      const entry = perSource.get(reading.source) ?? { ratios: [], latestAt: reading.capturedAt, videoId: reading.videoId };
      entry.ratios.push(total / baseline);
      if (time(reading.capturedAt) >= time(entry.latestAt)) {
        entry.latestAt = reading.capturedAt;
        entry.videoId = reading.videoId ?? entry.videoId;
      }
      perSource.set(reading.source, entry);
    }
  }
  const channels = [...perSource.entries()]
    // A channel far below the others is not showing these races (another graphic or region), not counting slowly.
    .filter(([, entry]) => entry.ratios.length >= 2 && entry.ratios.reduce((sum, value) => sum + value, 0) / entry.ratios.length >= 0.25)
    .map(([source, entry]) => ({ source, name: (names.get(source) ?? source).replace(/（.*?）|\(.*?\)/g, '').replace(/新聞$/, ''), races: entry.ratios.length,
      latestAt: entry.latestAt, videoId: entry.videoId, ratio: entry.ratios.reduce((sum, value) => sum + value, 0) / entry.ratios.length }))
    .sort((a, b) => b.ratio - a.ratio || a.source.localeCompare(b.source));
  const officialPace = officialRatios.length ? { ratio: officialRatios.reduce((sum, value) => sum + value, 0) / officialRatios.length,
    stationsReported, stationsTotal, races: officialRatios.length, updatedAt: officialUpdated } : undefined;
  return { channels, official: officialPace };
}

export function paceLabel(ratio: number): string {
  const delta = Math.round((ratio - 1) * 100);
  return delta === 0 ? '相同' : `${delta > 0 ? '多' : '少'} ${Math.abs(delta)}%`;
}

function renderOfficialPace(official: OfficialPace, top: number): HTMLElement {
  const item = el('li', 'lb-pace-row is-official');
  const link = el('a', 'lb-pace-link');
  link.href = 'https://vote.cec.gov.tw/2026-local/zh-TW/indexP.html';
  link.target = '_blank';
  link.rel = 'noopener';
  const thumb = el('span', 'lb-pace-thumb is-official');
  const logo = el('img', 'lb-pace-logo');
  logo.addEventListener('error', () => thumb.replaceChildren('官方'), { once: true });
  logo.src = '/channels/cec.webp';
  logo.alt = '';
  thumb.append(logo);
  const bar = el('span', 'lb-pace-bar');
  bar.setAttribute('aria-hidden', 'true');
  const fill = el('span');
  fill.style.width = `${Math.min(100, (official.ratio / top) * 100).toFixed(1)}%`;
  const mid = el('i');
  mid.style.left = `${100 / top}%`;
  bar.append(fill, mid);
  link.append(thumb, el('span', 'lb-pace-name', '中選會'), bar,
    el('span', 'lb-pace-delta', paceLabel(official.ratio)));
  const progress = official.stationsTotal ? `（${((official.stationsReported / official.stationsTotal) * 100).toFixed(1)}%）` : '';
  const scope = `納入比較的 ${official.races} 市`;
  link.append(el('small', 'lb-stations', `${scope}・已送投票所 ${formatVotes(official.stationsReported)} / ${formatVotes(official.stationsTotal)}${progress}`));
  link.title = `中選會計票網站・${scope}・已送投票所 ${formatVotes(official.stationsReported)}/${formatVotes(official.stationsTotal)}・票數為各台中位數的 ${Math.round(official.ratio * 100)}%`;
  item.append(link);
  return item;
}

function renderPace(board: PaceBoard): HTMLElement[] {
  const top = Math.max(1, board.official?.ratio ?? 0, ...board.channels.map(pace => pace.ratio));
  const official = board.official ? [renderOfficialPace(board.official, top)] : [];
  return [...official, ...board.channels.map(pace => {
    const item = el('li', 'lb-pace-row');
    const link = el('a', 'lb-pace-link');
    if (pace.videoId) {
      link.href = `https://youtube.observe.tw/videos/${encodeURIComponent(pace.videoId)}`;
      link.target = '_blank';
      link.rel = 'noopener';
    }
    const thumb = el('span', 'lb-pace-thumb');
    thumb.dataset.fallback = pace.name.slice(0, 2);
    if (pace.videoId) {
      const shot = el('img');
      shot.src = `https://i.ytimg.com/vi/${encodeURIComponent(pace.videoId)}/mqdefault_live.jpg`;
      shot.alt = '';
      shot.loading = 'lazy';
      shot.addEventListener('error', () => shot.remove(), { once: true });
      thumb.append(shot);
    }
    const logo = el('img', 'lb-pace-logo');
    logo.src = `/channels/${pace.source.replace(/-api$/, '')}.webp`;
    logo.alt = '';
    logo.addEventListener('error', () => logo.remove(), { once: true });
    thumb.append(logo);
    const delta = Math.round((pace.ratio - 1) * 100);
    const bar = el('span', 'lb-pace-bar');
    bar.setAttribute('aria-hidden', 'true');
    const fill = el('span');
    fill.style.width = `${Math.min(100, (pace.ratio / top) * 100).toFixed(1)}%`;
    bar.append(fill);
    const mid = el('i');
    mid.style.left = `${Math.min(100, (1 / top) * 100).toFixed(1)}%`;
    bar.append(mid);
    item.classList.toggle('is-ahead', delta >= 5);
    link.append(thumb, el('span', 'lb-pace-name', pace.name), bar, el('span', 'lb-pace-delta', paceLabel(pace.ratio)));
    link.title = `${pace.races} 市・最新畫面 ${taipeiClock(pace.latestAt)}`;
    link.append(el('small', 'lb-stations', `${pace.races} 市・最新取樣 ${taipeiClock(pace.latestAt)}${pace.videoId ? ' ↗' : ''}`));
    item.append(link);
    return item;
  })];
}

/**
 * Replace screen-recognized panels with the newsroom's own published counts where a channel publishes data
 * (same source id), keeping the channel's stream id for thumbnails. Readings older than the window are kept as is.
 */
export function withMediaReadings(snapshot: LiveSnapshot, media?: MediaSnapshot): LiveSnapshot {
  if (!media?.readings?.length) return snapshot;
  const key = (reading: LiveReading) => `${reading.source}|${reading.raceId}`;
  const newest = new Map<string, number>();
  const videoBySource = new Map<string, string>();
  for (const reading of [...(snapshot.samples ?? []), ...(snapshot.latest ?? []), ...media.readings]) {
    const at = time(reading.capturedAt);
    if (at > (newest.get(reading.raceId) ?? -Infinity)) newest.set(reading.raceId, at);
    if ('videoId' in reading && reading.videoId) videoBySource.set(reading.source, reading.videoId);
  }
  const current = media.readings.filter(reading => (newest.get(reading.raceId) ?? -Infinity) - time(reading.capturedAt) <= RECENT_WINDOW_MS);
  const replaced = new Set(current.map(key));
  const keep = (reading: LiveReading) => !replaced.has(key(reading));
  // Keep older API panels for the exclusion list and the 15-minute pace comparison.
  // latestPerSource picks a newer screen for that channel if one exists.
  const added: LiveReading[] = media.readings.map(reading => ({ source: reading.source, raceId: reading.raceId, capturedAt: reading.capturedAt,
    votes: reading.votes, ...(videoBySource.get(reading.source) ? { videoId: videoBySource.get(reading.source) } : {}) }));
  return { ...snapshot, latest: [...(snapshot.latest ?? []).filter(keep), ...added], samples: (snapshot.samples ?? []).filter(keep) };
}

/** The readings every view counts: screen readings with newsroom data on top, or newsroom data alone while there are no screens. */
export function voteSnapshot(live?: LiveSnapshot, media?: MediaSnapshot): Pick<LiveSnapshot, 'contests' | 'latest' | 'samples'> | undefined {
  if (live) return withMediaReadings(live, media);
  return media?.readings?.length ? { contests: [], latest: media.readings, samples: [] } : undefined;
}

export const feedTrouble = (feed: Feed) => feed.late || feed.state === 'failed' || feed.state === 'missing';

/** One wording for a file that failed or is late. An optional file that was never published needs no notice. */
export function feedNote(label: string, feed: Feed<{ generatedAt: string }>, kind: '快照' | '讀值', optional = false): string {
  if (!feedTrouble(feed)) return '';
  if (feed.data) return `${label}${/[a-z]$/i.test(label) ? ' ' : ''}${feed.late ? '尚未回應' : '更新失敗'}，沿用 ${taipeiClock(feed.data.generatedAt)} ${kind}`;
  if (feed.late) return `${label}${/[a-z]$/i.test(label) ? ' ' : ''}尚未回應`;
  return optional && feed.state === 'missing' ? '' : `未取得${label}${kind === '快照' ? kind : ''}`;
}

export function summarizeBoard(snapshot: Pick<LiveSnapshot, 'contests' | 'latest' | 'samples'>, official?: OfficialSnapshot): RaceSummary[] {
  return MAYOR_RACES.map(race => summarizeRace(snapshot, race, official?.races.find(item => item.raceId === race.id)));
}

export function isStale(snapshot: Pick<LiveSnapshot, 'generatedAt' | 'archivedAt'>, now: number): boolean {
  if (snapshot.archivedAt) return false;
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
  if (!summary.sources.length) return summary.official ? '僅有中選會快照' : '尚無各台讀值';
  // Our capture time, not the on-screen clock: a replayed segment or misread clock would show a wrong time.
  const clock = summary.latestAt ? taipeiClock(summary.latestAt) : summary.latestClock ?? '';
  return `${summary.sources.length} 台回報${clock ? `・最新 ${clock}` : ''}`;
}

export function spreadLine(row: CandidateRow): string | undefined {
  if (row.min === undefined || row.max === undefined || row.min === row.max) return undefined;
  return `各台 ${formatVotes(row.min)}–${formatVotes(row.max)}`;
}

/** Short visible caption under the box plot: full range, then the middle half of the channels. */
export function boxCaption(row: CandidateRow): string | undefined {
  const spread = spreadLine(row);
  if (!spread || row.q1 === undefined || row.q3 === undefined) return spread;
  return row.q1 === row.q3 ? spread : `${spread}・中間一半 ${formatVotes(row.q1)}–${formatVotes(row.q3)}`;
}

/** Screen-reader text for the box plot. */
export function boxLabel(row: CandidateRow): string | undefined {
  const middle = row.median ?? row.votes;
  if (middle === undefined || row.min === undefined || row.max === undefined || row.q1 === undefined || row.q3 === undefined) return undefined;
  return `各台最低 ${formatVotes(row.min)}、四分位 ${formatVotes(row.q1)}–${formatVotes(row.q3)}、中位數 ${formatVotes(middle)}、最高 ${formatVotes(row.max)}`
    + (row.official !== undefined ? `、中選會 ${formatVotes(row.official)}` : '');
}

/** Counting begins 16:00 Asia/Taipei (08:00Z) on election day. */
export function countingStart(snapshot: Pick<LiveSnapshot, 'election'>): number {
  return Date.parse(`${snapshot.election}T08:00:00Z`);
}

export function boardStatus(snapshot: LiveSnapshot, now: number, fetchFailed = false): string {
  const parts: string[] = [];
  const summaries = summarizeBoard(snapshot);
  const reporting = summaries.filter(summary => summary.sources.length).length;
  if (snapshot.archivedAt) {
    parts.push(`各台畫面已封存・最後辨識 ${taipeiClock(snapshot.generatedAt)}`);
  } else if (!reporting) {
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

/**
 * The CEC result pages we poll (…/TC/<code>….html) are fragments the CEC app loads into its shell; opened directly
 * they render unstyled. Link readers to the app instead, opened on the county ("依地區", cr=1) by its tree node id.
 */
const CEC_AREA_NODES: Record<string, string> = {
  臺北市: 'i000', 新北市: 'j000', 桃園市: 'k000', 臺中市: 'l000', 臺南市: 'm000', 高雄市: 'n000', 新竹縣: 'o000', 苗栗縣: 'p000',
  彰化縣: 'q000', 南投縣: 'r000', 雲林縣: 's000', 嘉義縣: 't000', 屏東縣: 'u000', 宜蘭縣: 'v000', 花蓮縣: 'w000', 臺東縣: 'x000',
  澎湖縣: 'y000', 金門縣: 'z000', 連江縣: 'A000', 基隆市: 'B000', 新竹市: 'C000', 嘉義市: 'D000',
};
export function cecViewUrl(raceId: string): string | undefined {
  const place = raceId.split('-')[2] ?? '';
  // Township and village race ids name the place as 縣市+鄉鎮(+村里): the county is the first three characters.
  const node = CEC_AREA_NODES[place] ?? CEC_AREA_NODES[place.slice(0, 3)];
  return node ? `https://vote.cec.gov.tw/2026-local/zh-TW/indexP.html?cr=1&nid=${node}` : undefined;
}

/** Every candidate links to their person page on tag.observe.tw. */
export function personUrl(name: string): string {
  return `https://tag.observe.tw/tag/${encodeURIComponent(name)}/`;
}

function personLink(name: string, className: string): HTMLAnchorElement {
  const link = el('a', className);
  link.href = personUrl(name);
  link.target = '_blank';
  link.rel = 'noopener';
  return link;
}

function renderAvatar(info: CandidateInfo, name: string, ink: string): HTMLElement {
  const wrap = personLink(name, 'lb-avatar');
  const credit = [info.credit?.artist, info.credit?.license].filter(Boolean).join('・');
  wrap.title = `${name}・素描取自 tag.observe.tw，照片：${credit || 'Wikimedia Commons'}`;
  wrap.setAttribute('aria-hidden', 'true');
  wrap.tabIndex = -1;
  for (const layer of ['fill', 'ink'] as const) {
    const span = el('span', `lb-avatar-${layer}`);
    span.setAttribute('aria-hidden', 'true');
    span.style.setProperty('--layer', `url("/candidates/${info.avatar}-${layer}.webp")`);
    if (layer === 'ink') span.style.background = ink;
    wrap.append(span);
  }
  return wrap;
}

/** Horizontal box plot on a 0…scale axis: whisker min–max, box q1–q3, tick at the median. */
let sourceNames = new Map<string, string>();
/** Newsroom feeds carry no names of their own, and may arrive without the monitor file that lists them. */
const MEDIA_NAMES: Record<string, string> = { ebc: '東森', cts: '華視', ctinews: '中天', cna: '中央社' };
const channelName = (source: string) => sourceNames.get(source) ?? MEDIA_NAMES[source] ?? source;

let distributionSerial = 0;
function renderDistribution(row: CandidateRow, scale: number, updatedAt?: string): HTMLElement {
  const panel = el('span', 'lb-dist');
  panel.id = `distribution-${++distributionSerial}`;
  panel.append(el('small', 'lb-dist-note', '各台列取樣時間，中選會快照列更新時間。'));
  const items = [...(row.official !== undefined ? [{ source: 'cec', votes: row.official, capturedAt: updatedAt, web: true }] : []), ...(row.bySource ?? [])];
  for (const item of items) {
    const web = 'web' in item;
    const line = el('span', web ? 'lb-dist-row is-official' : 'lb-dist-row');
    const logo = el('img', 'lb-dist-logo');
    logo.src = `/channels/${item.source.replace(/^cec-.*/, 'cec').replace(/-api$/, '')}.webp`;
    logo.alt = '';
    logo.addEventListener('error', () => logo.remove(), { once: true });
    const bar = el('span', 'lb-dist-bar');
    const fill = el('span');
    fill.style.width = `${Math.min(100, (item.votes / scale) * 100).toFixed(1)}%`;
    bar.append(fill);
    const label = web ? '中選會快照' : item.source === 'cec' ? '中選會直播' : channelName(item.source);
    const name = el('span', 'lb-dist-name', label.replace(/（.*?）|\(.*?\)/g, '').replace(/新聞$/, ''));
    name.append(el('small', undefined, item.capturedAt ? taipeiClock(item.capturedAt) : '時間未提供'));
    line.append(logo, name, bar, el('span', 'lb-dist-votes', formatVotes(item.votes)));
    panel.append(line);
  }
  return panel;
}

function renderBox(row: CandidateRow, scale: number, panel: HTMLElement): HTMLElement {
  const pct = (value: number) => `${Math.min(100, Math.max(0, (value / scale) * 100)).toFixed(2)}%`;
  const box = el('button', 'lb-box');
  box.type = 'button';
  box.id = panel.id + '-toggle';
  box.setAttribute('aria-label', `${row.name}各台票數明細，${boxLabel(row)}`);
  box.setAttribute('aria-controls', panel.id);
  box.setAttribute('aria-expanded', 'false');
  const close = () => {
    box.setAttribute('aria-expanded', 'false');
    box.classList.add('dismissed');
  };
  box.addEventListener('pointerenter', () => box.classList.remove('dismissed'));
  box.addEventListener('click', () => {
    if (box.getAttribute('aria-expanded') === 'true') close();
    else {
      box.focus({ preventScroll: true });
      box.setAttribute('aria-expanded', 'true');
    }
  });
  box.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  const part = (className: string, from: number, to?: number) => {
    const span = el('span', className);
    span.setAttribute('aria-hidden', 'true');
    span.style.left = pct(from);
    if (to !== undefined) span.style.width = `calc(${pct(to)} - ${pct(from)})`;
    box.append(span);
  };
  part('lb-box-whisker', row.min!, row.max!);
  part('lb-box-iqr', row.q1!, row.q3!);
  part('lb-box-median', row.median ?? row.votes!);
  if (row.official) part('lb-box-official', row.official);
  return box;
}

export type RaceCardOptions = { seats?: number; book?: CandidateBook; official?: OfficialRace; numbers?: Record<string, number>;
  /** CEC result page for races without a polled snapshot (the header and the numbers link there). */
  officialUrl?: string;
  /** What to say instead of "no readings" while the readings have not arrived. */
  unknown?: string };

/** The shared race card: used by the mayor board, the map panel and the council board. */
export function renderRaceCard(summary: RaceSummary, options: RaceCardOptions = {}): HTMLElement {
  const card = renderCard(summary, options.book, options.official, options.numbers, options.officialUrl);
  if (options.unknown && !summary.sources.length && !options.official) card.querySelector('.lb-meta')!.textContent = options.unknown;
  if (options.seats) {
    card.querySelector('.lb-city')?.after(el('span', 'cb-seats', `應選 ${options.seats} 席`));
    const marked = markWinners(summary.rows, options.seats);
    const items = card.querySelectorAll<HTMLElement>('.lb-row');
    const cutoff = summary.rows[options.seats - 1]?.votes;
    if (cutoff && cutoff === summary.rows[options.seats]?.votes) card.querySelector('.cb-seats')?.append('・末席同票待定');
    marked.forEach((row, index) => {
      if (!row.elected) return;
      items[index].classList.add('cb-in');
      items[index].append(el('span', 'sr-only', '目前排名在應選席次內'));
      if (index + 1 === options.seats && index < marked.length - 1) items[index].classList.add('cb-line');
    });
  }
  return card;
}

/** Channel names for popovers; call with each fresh snapshot. */
export function useSourceNames(snapshot: Pick<LiveSnapshot, 'sources'>) {
  sourceNames = new Map((snapshot.sources ?? []).map(source => [source.id, source.name]));
}

/** Details a reader opened stay open when the cards are drawn again. */
export function openBoxes(root: ParentNode): Set<string | undefined> {
  return new Set([...root.querySelectorAll<HTMLElement>('.lb-box[aria-expanded="true"]')].map(box => box.dataset.key));
}
export function reopenBoxes(root: ParentNode, open: Set<string | undefined>): void {
  if (open.size) for (const box of root.querySelectorAll<HTMLElement>('.lb-box')) if (open.has(box.dataset.key)) box.setAttribute('aria-expanded', 'true');
}

let cardSerial = 0;
function renderCard(summary: RaceSummary, book: CandidateBook = {}, official?: OfficialRace, numbers?: Record<string, number>, officialUrl?: string): HTMLElement {
  const card = el('li', 'lb-card');
  const head = el('div', 'lb-head');
  const title = el('h3', 'lb-city', summary.city);
  title.id = `lb-card-${++cardSerial}`;
  const [first, second] = summary.rows;
  const tied = first?.votes && first.votes === second?.votes && comparable(first, second);
  head.append(title, el('p', 'lb-meta', reportLine(summary) + (tied ? '・首位同票' : '')));
  // Every card links to its CEC result page.
  const cecUrl = (official?.url ?? summary.official?.url ?? officialUrl) && (cecViewUrl(summary.id) ?? 'https://vote.cec.gov.tw/2026-local/zh-TW/indexP.html');
  const cecLink = (className: string, text: string) => {
    const link = el('a', className, text);
    link.href = cecUrl!;
    link.target = '_blank';
    link.rel = 'noopener';
    return link;
  };
  if (cecUrl) {
    const progress = cecLink('lb-official', official ? `中選會 ${formatVotes(official.stationsReported)}/${formatVotes(official.stationsTotal)} 所` : '中選會開票');
    progress.append(' ↗');
    progress.title = official ? '中選會已送投票所數／總投票所數' : '中選會開票結果';
    head.append(progress);
  }
  const list = el('ol', 'lb-rows');
  list.setAttribute('aria-labelledby', title.id);
  // One axis per card (0 … highest single-channel number) so candidates compare by position.
  const scale = Math.max(0, ...summary.rows.map(row => Math.max(row.max ?? 0, row.official ?? 0)));
  for (const row of summary.rows) {
    const item = el('li', row.leader ? 'lb-row is-leader' : 'lb-row');
    const officialParty = row.officialParty;
    const entry = book[row.name]?.race === summary.id ? book[row.name] : undefined;
    const number = entry?.no ?? numbers?.[row.name];
    const info: CandidateInfo | undefined = entry
      ? { ...entry, ...(officialParty ? { party: officialParty } : {}) }
      : number !== undefined || officialParty ? { race: summary.id, no: number ?? 0, party: officialParty ?? null } : undefined;
    const style = partyStyle(info?.party);
    item.style.setProperty('--party', style.mark);
    if (info?.avatar) item.append(renderAvatar(info, row.name, style.ink));
    else item.append(el('span', 'lb-avatar is-none'));
    const name = el('span', 'lb-name');
    if (info?.no) name.append(el('span', 'lb-no', `${info.no}號`));
    const person = personLink(row.name, 'lb-person');
    person.textContent = row.name;
    person.setAttribute('aria-label', `${row.name}，前往外部人物資料`);
    name.append(person);
    if (style.short) name.append(el('span', 'lb-party', style.short));
    const label = row.votes === undefined ? (summary.sources.length ? '未顯示' : '暫無讀值') : formatVotes(row.votes);
    const votes = el('label', 'lb-votes', label);
    if (row.votes === undefined) votes.classList.add('is-empty');
    if (row.fromOfficial) {
      votes.classList.add('is-official');
      votes.title = row.median === undefined ? '中選會公開票數' : `中選會公開票數（各台中位數 ${formatVotes(row.median)}）`;
    }
    if (row.votes !== undefined) votes.append(el('small', undefined, row.fromOfficial ? '中選會' : '各台中位數'));
    item.append(name, votes);
    const plotted = row.reported + (row.official !== undefined ? 1 : 0) >= 2 && row.reported >= 1 && scale > 0 && (row.max ?? 0) > 0 && boxLabel(row) !== undefined;
    if (plotted) {
      const panel = renderDistribution(row, scale, official?.updatedAt);
      const box = renderBox(row, scale, panel);
      box.dataset.key = `${summary.id}|${row.name}`;
      votes.htmlFor = box.id;
      votes.title = '展開或收合各台票數與取樣時間';
      votes.addEventListener('mousedown', event => event.preventDefault());
      item.append(box, panel);
    } else if (row.votes !== undefined && row.reported < summary.sources.length) item.append(el('span', 'lb-spread is-inline', `${row.reported} 台顯示`));
    else if (row.share !== undefined) item.append(el('span', 'lb-gap'));
    if (row.share !== undefined) item.append(el('span', 'lb-share', `${(row.share * 100).toFixed(1)}%`));
    // Keep the board text-light: the numbers behind the plot are in its label and tooltip.
    const caption = plotted ? boxCaption(row) : undefined;
    if (caption) item.title = caption;
    list.append(item);
  }
  card.append(head, list);
  if (summary.excluded?.length) {
    const details = el('details', 'lb-excluded');
    details.append(el('summary', `未納入比較的 ${summary.excluded.length} 個來源`));
    for (const { source, reason } of summary.excluded) details.append(el('p', undefined, `${channelName(source)}・${reason}`));
    card.append(details);
  }
  if (MAYOR_RACES.some(race => race.id === summary.id && race.city === summary.city)) {
    const replay = el('a', 'lb-replay', '回看時間軸 →');
    replay.href = '/archive?' + new URLSearchParams({ city: summary.city });
    replay.setAttribute('aria-label', `回看${summary.city}開票時間軸`);
    card.append(replay);
  }
  return card;
}

type GapRow = Pick<CandidateRow, 'votes' | 'fromOfficial' | 'bySource'>;

/** Two medians with different reporting panels are not a like-for-like vote gap. */
export function comparable(first: GapRow, second: GapRow): boolean {
  if (first.fromOfficial || second.fromOfficial) return Boolean(first.fromOfficial && second.fromOfficial);
  const a = first.bySource ?? [], b = second.bySource ?? [];
  return a.length === b.length && a.every(item => b.some(other => item.source === other.source));
}

/** The leader and the lead for one race. Votes counted on different bases are never subtracted from each other. */
export function raceLead(rows: readonly (GapRow & { name: string })[]) {
  const [first, second] = rows;
  if (first?.votes === undefined) return { text: '尚無讀值' };
  if (!first.votes) return { votes: 0, text: '尚未開出票數' };
  const basis = first.fromOfficial ? '中選會' : '各台中位數';
  if (second?.votes === undefined) return { leader: first, basis, text: '其他人尚無讀值' };
  if (first.votes === second.votes) return comparable(first, second)
    ? { basis, votes: first.votes, text: '首位同票' }
    : { votes: first.votes, text: '前兩名來源不同，不計差距' };
  if (!comparable(first, second)) return { leader: first, basis, text: '前兩名來源不同，不計差距' };
  return { leader: first, basis, text: `領先 ${formatVotes(first.votes - second.votes)}` };
}

/** The first two as a share of all shown votes. Undefined when `raceLead` would not subtract them either. */
export function raceMargin(rows: readonly GapRow[]): number | undefined {
  const [first, second] = rows;
  if (!first?.votes) return undefined;
  if (rows.length > 1 && (second.votes === undefined || !comparable(first, second))) return undefined;
  return (first.votes - (second?.votes ?? 0)) / rows.reduce((sum, row) => sum + (row.votes ?? 0), 0);
}

let catalog: Promise<CandidateBook> | undefined;
export function mayorBook(): Promise<CandidateBook> {
  return catalog ??= fetch('/candidates/2026-mayors.json').then(response => response.ok ? response.json() : {}).catch(() => ({}));
}

export function mayorParty(row: Pick<CandidateRow, 'name' | 'officialParty'>, id: string, book: CandidateBook) {
  const entry = book[row.name];
  return row.officialParty ?? (entry?.race === id ? entry.party ?? undefined : undefined);
}

export function mountLiveBoard(root: HTMLElement): void {
  const status = root.querySelector<HTMLElement>('[data-live-status]') ?? root.appendChild(el('p', 'lb-status'));
  status.setAttribute('aria-live', 'polite');
  const pace = root.querySelector<HTMLElement>('[data-live-pace]');
  const paceTitle = root.querySelector<HTMLElement>('[data-live-pace-title]');
  const grid = root.querySelector<HTMLElement>('[data-live-grid]') ?? root.appendChild(el('ol', 'lb-grid'));
  const focusCard = (index: number) => {
    const title = grid.children[index]?.querySelector<HTMLElement>('.lb-city');
    if (!title) return;
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
    return title;
  };
  // A heading reached from the overview is only a place marker. Refresh the cards and return to it.
  const placed = () => [...grid.children].findIndex(card => card.querySelector('.lb-city:focus'));
  const overview = root.querySelector<HTMLElement>('[data-live-overview]');
  // The buttons stay in place between polls, so a refresh never drops keyboard focus.
  const leads = overview ? MAYOR_RACES.map((race, index) => {
    const button = el('button', 'lb-lead');
    button.type = 'button';
    button.addEventListener('click', () => {
      focusCard(index)?.scrollIntoView({ block: 'start' });
    });
    const item = el('li');
    item.append(button);
    overview.append(item);
    return button;
  }) : [];
  const renderLeads = (summaries: RaceSummary[], unknown?: string) => {
    for (const [index, button] of leads.entries()) {
      const { city, id, rows } = summaries[index];
      const { leader, votes = leader?.votes, basis, text } = raceLead(rows);
      const cec = officialFor(id);
      const party = leader && partyStyle(mayorParty(rows[0], id, book));
      const who = el('span', 'lb-lead-who', leader?.name ?? '—');
      if (party?.short) who.append(' ', el('span', 'lb-party', party.short));
      button.style.setProperty('--party', party?.mark ?? 'var(--dark-line)');
      const official = basis === '中選會';
      const place = el('span', 'lb-lead-place');
      place.append(el('strong', undefined, city), ' ', who);
      button.replaceChildren(place, ' ', el('span', official ? 'lb-lead-votes is-official' : 'lb-lead-votes', votes === undefined ? '—' : formatVotes(votes)),
        ' ', el('small', undefined, official ? `${text}（中選會票數）` : votes === undefined ? unknown ?? text : text));
      if (cec) button.append(' ', el('small', undefined, `中選會 ${formatVotes(cec.stationsReported)}/${formatVotes(cec.stationsTotal)} 所`));
    }
  };
  const liveFeed = feeds.get<LiveSnapshot>('/live-monitor.json');
  const mediaFeed = feeds.get<MediaSnapshot>('/media-official.json');
  const cecFeed = feeds.get<OfficialSnapshot>('/cec-official.json');
  let book: CandidateBook = {};
  const officialFor = (id: string) => cecFeed.data?.races.find(race => race.raceId === id);
  void mayorBook().then(data => {
    book = data;
    render();
  });
  let lastStatus = '';
  const setStatus = (text: string) => { if (text !== lastStatus) status.textContent = lastStatus = text; };
  const render = () => {
    const trouble = feedTrouble(liveFeed);
    const official = cecFeed.data;
    const last = liveFeed.data && withMediaReadings(liveFeed.data, mediaFeed.data);
    const cecNote = feedNote('中選會', cecFeed, '快照');
    const notes = [cecNote && !official && last ? `${cecNote}，目前只列各台讀值` : cecNote, feedNote('媒體 API', mediaFeed, '讀值', true)].filter(Boolean);
    const warnings = notes.map(note => `。${note}`).join('');
    const retry = root.querySelector<HTMLElement>('[data-live-retry]');
    if (retry) retry.hidden = !trouble && !notes.length;
    if (!last) {
      const place = placed();
      const open = openBoxes(grid);
      const unknown = trouble ? '資料暫時無法取得' : '讀取中';
      const summaries = summarizeBoard(voteSnapshot(undefined, mediaFeed.data) ?? { contests: [], samples: [], latest: [] }, official);
      if (place >= 0 || !grid.matches(':focus-within')) grid.replaceChildren(...summaries.map(summary => {
        const cec = officialFor(summary.id);
        const card = renderCard(summary, book, cec, undefined, cecViewUrl(summary.id));
        if (!summary.sources.length && !cec) card.querySelector('.lb-meta')!.textContent = unknown;
        return card;
      }));
      reopenBoxes(grid, open);
      if (place >= 0) focusCard(place);
      renderLeads(summaries, unknown);
      const shown = [mediaFeed.data?.readings.length && `目前先列媒體 API ${taipeiClock(mediaFeed.data.generatedAt)} 讀值`,
        official && `中選會快照 ${taipeiClock(official.generatedAt)}`].filter(Boolean).map(text => `・${text}`).join('');
      setStatus(trouble ? `各台畫面${liveFeed.late ? '尚未回應' : '暫時無法取得'}，稍後自動重試${shown}${warnings}` : '載入中…');
      return;
    }
    sourceNames = new Map((last.sources ?? []).map(source => [source.id, source.name]));
    // Do not pull the distribution popover out from under the reader; refresh on the next poll instead.
    const paused = Boolean(grid.querySelector('.lb-box:hover, .lb-dist:hover, :focus:not(.lb-city)'));
    const place = placed();
    const summaries = summarizeBoard(last, official);
    const open = openBoxes(grid);
    if (!paused) grid.replaceChildren(...summaries.map(summary => renderCard(summary, book, officialFor(summary.id))));
    if (!paused) reopenBoxes(grid, open);
    if (!paused && place >= 0) focusCard(place);
    renderLeads(summaries);
    if (pace && !pace.matches(':focus-within')) {
      pace.replaceChildren(...renderPace(channelPace(last, official)));
      if (paceTitle) paceTitle.textContent = '各來源與中位數差距';
    }
    setStatus(boardStatus(last, Date.now(), trouble) + warnings + (paused ? '。查看明細或聚焦卡片時暫停更新卡片。' : ''));
  };
  const refresh = feeds.watch(() => ['/live-monitor.json', '/media-official.json', '/cec-official.json'], render);
  const poll = () => document.hidden ? undefined : refresh();
  root.querySelector('[data-live-retry]')?.addEventListener('click', () => void poll());
  render();
  void poll();
  setInterval(() => void poll(), POLL_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void poll(); });
}

if (typeof document !== 'undefined') {
  const root = document.getElementById('live');
  if (root) mountLiveBoard(root);
}
