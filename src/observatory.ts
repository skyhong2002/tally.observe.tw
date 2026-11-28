import type { LiveSnapshot } from './live-monitor.ts';

export type Year = '2020' | '2022' | '2026';
export type Reading = {
  source: string;
  time: string;
  votes: Record<string, number>;
  evidence?: string;
  evidenceLabel?: string;
  screenClock?: string;
  replayClock?: string;
  capturedAt?: string;
};
export type Slot = { time: string; readings: Reading[] };
export type Result = { votes: Record<string, number>; url: string };
export type ContestKind = '總統' | '立委' | '政黨票' | '縣市首長' | '縣市議員' | '鄉鎮市區' | '公投'
  | '直轄市長' | '縣市長' | '直轄市議員' | '鄉鎮市長' | '鄉鎮市民代表' | '村里長'
  | '直轄市山地原住民區長' | '直轄市山地原住民區民代表' | '憲法複決';
export type Contest = { county?: string; kind?: ContestKind; id: string; label: string; choices: string[]; slots: Slot[]; latest?: Reading[]; official?: Result };
export type ContestCatalog = Omit<Contest, 'slots' | 'latest'>[];
export type Edition = {
  year: Year;
  date: string;
  sourceNames: Record<string, string>;
  contests: Contest[];
  status: string;
  timeLabel: string;
  scheduledStart?: string;
  rehearsal?: RehearsalProgress;
  analysis?: LiveSnapshot['analysis'];
  sources?: LiveSnapshot['sources'];
};

export type PresidentArchive = {
  electionDate: string;
  sources: { id: string; name: string }[];
  official: Result;
  slots: { time: string; archiveUrl: string; readings: { sourceId: string; recordedAt: string; votes: Record<string, number> }[] }[];
};
export type Official2020 = {
  counties: Record<string, Record<string, number>>;
  districts: { name: string; candidates: { name: string; votes: number }[] }[];
  parties: { name: string; votes: number }[];
};

export const taipeiTime = (timestamp: string) => new Date(Date.parse(timestamp) + 8 * 3600_000).toISOString().slice(11, 19);

export function make2020(archive: PresidentArchive, official: Official2020): Edition {
  function result(id: string, label: string, votes: Result['votes'], url: string): Contest {
    return { id, label, choices: Object.keys(votes), official: { votes, url }, slots: [] };
  }
  const president = result('president', '總統・全臺', archive.official.votes, archive.official.url);
  president.kind = '總統';
  president.slots = archive.slots.map(slot => ({
    time: slot.time,
    readings: slot.readings.map(row => ({ source: row.sourceId, time: row.recordedAt, votes: row.votes, evidence: slot.archiveUrl, evidenceLabel: '原始登錄' })),
  }));
  const legislature = 'https://web.cec.gov.tw/central/article/30477';
  return {
    year: '2020', date: archive.electionDate, timeLabel: '登錄時間', status: '歷史回放・每十分鐘一格',
    sourceNames: Object.fromEntries(archive.sources.map(source => [source.id, source.name])),
    contests: [president,
      ...Object.entries(official.counties).map(([county, votes]) => ({ ...result(county, `總統・${county}`, votes, archive.official.url), kind: '總統' as const, county })),
      ...official.districts.map(district => ({ ...result(district.name, `立委・${district.name}`, Object.fromEntries(district.candidates.map(c => [c.name, c.votes])), legislature), kind: '立委' as const })),
      { ...result('party', '全國不分區・政黨票', Object.fromEntries(official.parties.map(party => [party.name, party.votes])), legislature), kind: '政黨票' },
    ],
  };
}

function recognitionStatus(snapshot: LiveSnapshot) {
  return snapshot.recognizer === 'gpt-6-luna' ? 'GPT-6 Luna 讀圖待複核' : '畫面辨識待複核';
}

type RehearsalProgress = {
  phase: 'waiting' | 'running' | 'delayed' | 'finished';
  frames: number;
  lastCapture?: string;
  clock?: string;
  position?: number;
};
const rehearsalClock = /^16:([0-5]\d)(?::([0-5]\d))?$/;
function rehearsalSlots(snapshot?: LiveSnapshot): Slot[] {
  let max = 0;
  for (const item of [...(snapshot?.latest ?? []), ...(snapshot?.samples ?? [])]) {
    const match = rehearsalClock.exec(replayTime(item) ?? '');
    if (match) max = Math.max(max, Number(match[1]) * 60 + Number(match[2] ?? 0));
  }
  const count = Math.max(1, Math.min(6, Math.floor(max / 600) + 1));
  return Array.from({ length: count }, (_, index) => ({ time: `16:${String(index * 10).padStart(2, '0')}`, readings: [] }));
}

function replayTime(item: LiveSnapshot['latest'][number]) {
  return item.screenClock ?? item.replayClock;
}

function youtubeEvidence(item: LiveSnapshot['latest'][number]) {
  if (!item.videoId) return undefined;
  const video = new URL('https://www.youtube.com/watch');
  video.searchParams.set('v', item.videoId);
  if (item.offsetSeconds !== undefined) video.searchParams.set('t', `${item.offsetSeconds}s`);
  return video.href;
}

export function rehearsalProgress(snapshot?: LiveSnapshot, now = Date.now()): RehearsalProgress {
  const sources = snapshot?.sources ?? [];
  const frames = sources.reduce((sum, source) => sum + source.frames, 0);
  const lastCapture = sources.map(source => source.lastCapture ?? '').sort().at(-1) || undefined;
  const phase = !snapshot || !sources.length ? 'waiting'
    : sources.every(source => source.state === 'stopped') ? 'finished'
      : Date.parse(lastCapture ?? snapshot.generatedAt) + 20_000 < now ? 'delayed'
        : sources.some(source => source.state === 'capturing') ? 'running' : 'waiting';
  const scheduled = Date.parse(snapshot?.scheduledStart ?? '');
  if (Number.isFinite(scheduled)) {
    const position = Math.max(0, Math.min(3600, Math.floor((now - scheduled) / 1000)));
    const clock = new Date(16 * 3600_000 + position * 1000).toISOString().slice(11, 19);
    return { phase, frames, lastCapture, clock, position };
  }
  const clocks = [...(snapshot?.latest ?? []), ...(snapshot?.samples ?? [])].flatMap(item => {
    const match = rehearsalClock.exec(replayTime(item) ?? '');
    return match ? [{ clock: match[0], position: Number(match[1]) * 60 + Number(match[2] ?? 0) }] : [];
  });
  const latest = clocks.sort((a, b) => b.position - a.position)[0];
  return { phase, frames, lastCapture, ...latest };
}

export function make2022(snapshot?: LiveSnapshot, catalog: ContestCatalog = []): Edition {
  const latest = new Map<string, Reading[]>();
  const samples = new Map<string, Slot[]>();
  const slots = rehearsalSlots(snapshot);
  const prepare = (item: LiveSnapshot['latest'][number], time: string): Reading => ({
    source: item.source, time, votes: item.votes, capturedAt: item.capturedAt,
    screenClock: item.screenClock, replayClock: item.replayClock,
    evidence: youtubeEvidence(item), evidenceLabel: '原始回放',
  });
  for (const item of snapshot?.latest ?? []) {
    const time = replayTime(item);
    if (!time || !rehearsalClock.test(time)) continue;
    if (!latest.has(item.raceId)) latest.set(item.raceId, []);
    latest.get(item.raceId)!.push(prepare(item, time));
  }
  for (const item of snapshot?.samples ?? []) {
    const time = replayTime(item);
    if (!time || !rehearsalClock.test(time)) continue;
    if (!samples.has(item.raceId)) samples.set(item.raceId, slots.map(slot => ({ time: slot.time, readings: [] })));
    samples.get(item.raceId)![Math.min(Number(time[3]), slots.length - 1)].readings.push(prepare(item, time));
  }
  return {
    year: '2022', date: '2022-11-26', timeLabel: '報票時間', rehearsal: rehearsalProgress(snapshot),
    status: snapshot ? `${snapshot.sources.length && snapshot.sources.every(source => source.state === 'stopped') ? '演練已結束' : Date.now() - Date.parse(snapshot.generatedAt) > 20_000 ? '演練資料更新延遲' : '即時演練'}・每 5 秒截圖・${recognitionStatus(snapshot)}・更新於 ${taipeiTime(snapshot.generatedAt)}・待辨識 ${snapshot.pending} 張${snapshot.deferred ? `・留待補辨識 ${snapshot.deferred} 張` : ''}`
      : '等候即時演練・每 5 秒截圖',
    sourceNames: Object.fromEntries(snapshot?.sources.map(source => [source.id, source.name]) ?? []), sources: snapshot?.sources, analysis: snapshot?.analysis,
    contests: catalog.map(contest => ({ ...contest, slots: samples.get(contest.id) ?? slots, latest: latest.get(contest.id) ?? [] })),
  };
}

export function make2026(snapshot?: LiveSnapshot, catalog: ContestCatalog = []): Edition {
  const sources = snapshot?.sources;
  const sourceNames = Object.fromEntries((sources ?? []).map(source => [source.id, source.name]));
  const scheduled = snapshot?.scheduledStart && Date.parse(snapshot.scheduledStart) > Date.now();
  const status = !snapshot ? '等候開票資料'
    : scheduled ? `預定 ${taipeiTime(snapshot.scheduledStart!)} 開始採集`
    : `${Date.now() - Date.parse(snapshot.generatedAt) > 45_000 ? '資料更新延遲・' : ''}${recognitionStatus(snapshot)}・更新於 ${taipeiTime(snapshot.generatedAt)}・待辨識 ${snapshot.pending} 張${snapshot.deferred ? `・留待補辨識 ${snapshot.deferred} 張` : ''}`;
  const reading = (item: LiveSnapshot['latest'][number]): Reading => ({
    source: item.source, time: taipeiTime(item.capturedAt), screenClock: item.screenClock, votes: item.votes,
    evidence: youtubeEvidence(item), evidenceLabel: '原始影片', capturedAt: item.capturedAt,
  });
  const buckets = new Map<string, Map<number, Reading[]>>();
  const latest = new Map<string, Reading[]>();
  for (const item of snapshot?.latest ?? []) {
    const values = latest.get(item.raceId) ?? [];
    values.push(reading(item));
    latest.set(item.raceId, values);
  }
  for (const item of snapshot?.samples ?? []) {
    const bucket = Math.floor(Date.parse(item.capturedAt) / 600_000) * 600_000;
    if (!Number.isFinite(bucket)) continue;
    const slots = buckets.get(item.raceId) ?? new Map<number, Reading[]>();
    const values = slots.get(bucket) ?? [];
    values.push(reading(item));
    slots.set(bucket, values);
    buckets.set(item.raceId, slots);
  }
  const contests = new Map(catalog.map(contest => [contest.id, contest]));
  for (const item of snapshot?.contests ?? []) contests.set(item.id, { ...contests.get(item.id), ...item });
  return {
    year: '2026', date: snapshot?.election ?? '2026-11-28', status, sourceNames, sources,
    scheduledStart: snapshot?.scheduledStart, timeLabel: '擷取時間', analysis: snapshot?.analysis,
    contests: [...contests.values()].map(contest => {
      const group = buckets.get(contest.id);
      const times = [...(group?.keys() ?? [])];
      const slots: Slot[] = [];
      for (let stamp = Math.min(...times), end = Math.max(...times); stamp <= end; stamp += 600_000) {
        slots.push({ time: taipeiTime(new Date(stamp).toISOString()).slice(0, 5), readings: group?.get(stamp) ?? [] });
      }
      return { ...contest, slots, latest: latest.get(contest.id) ?? [] };
    }),
  };
}

export function completeTotal(reading: Reading, choices: string[]) {
  if (!choices.every(choice => Object.hasOwn(reading.votes, choice))) return undefined;
  return choices.reduce((total, choice) => total + reading.votes[choice], 0);
}

export type ChartMetric = 'votes' | 'share' | 'total' | 'ratio';

export function chartPoints(slots: Slot[], choices: string[], choice: string, metric: ChartMetric) {
  if (metric === 'ratio') return slots.flatMap(slot => {
    const rows = slot.readings.flatMap(reading => {
      const total = completeTotal(reading, choices);
      return total === undefined || /^cec(?:-|$)/.test(reading.source) ? [] : [{ source: reading.source, total }];
    });
    if (rows.length < 2) return [];
    const average = rows.reduce((sum, row) => sum + row.total, 0) / rows.length;
    return average ? rows.map(row => ({ time: slot.time, source: row.source, value: row.total / average })) : [];
  });
  return slots.flatMap(slot => slot.readings.flatMap(reading => {
    const votes = Object.hasOwn(reading.votes, choice) ? reading.votes[choice] : undefined;
    const total = completeTotal(reading, choices);
    const value = metric === 'total' ? total : metric === 'votes' ? votes : total && votes !== undefined ? votes / total : undefined;
    return value === undefined ? [] : [{ time: slot.time, source: reading.source, value }];
  }));
}
