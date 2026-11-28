// Clean tonight's raw logs into per-minute timelines for the static 2026 archive.
// Usage: node scripts/clean-archive-2026.ts <readings-luna.jsonl> <history-dir> <out-dir>
//   <history-dir> holds cec-official-history.jsonl, cec-referendum-history.jsonl, media-official-history.jsonl
//   (and optionally cec-council-history.jsonl).
// Writes <out-dir>/mayors.json, referendum.json, councils/<county code>.json (one file per county), councils-index.json and cleaning-report.json.
//
// Time axis: minutes since 16:00 Taipei (index 0 = 16:00). Channel readings (screen recognition plus the newsroom
// APIs of the same channel) are cleaned per race and source:
//   1. unknown race / candidate names are dropped (misreads), all-zero panels after counting starts are dropped;
//   2. impossible values (above 110% + 1,000 of the CEC's final count for that candidate) are dropped;
//   3. a reading below 25% of the other channels' typical total in the same 5 minutes is dropped (other region / partial graphic);
//   4. counts are cumulative: a reading that goes down from the source's previous kept reading is dropped as a misread;
//   5. per source and minute only the last kept reading stays.
// The cross-channel median per minute uses each source's latest kept value within the previous 5 minutes.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CEC_MAYOR_PAGES } from '../src/cec-official.ts';

const [readingsPath, historyDir, outDir] = process.argv.slice(2);
if (!readingsPath || !historyDir || !outDir) throw new Error('usage: clean-archive-2026.ts <readings-luna.jsonl> <history-dir> <out-dir>');
mkdirSync(outDir, { recursive: true });

const START = Date.parse('2026-11-28T08:00:00Z');
const minuteOf = (iso: string) => Math.floor((Date.parse(iso) - START) / 60_000);
const lines = <T>(path: string): T[] => {
  try {
    return readFileSync(path, 'utf8').split('\n').filter(Boolean).flatMap(line => { try { return [JSON.parse(line) as T]; } catch { return []; } });
  } catch { return []; }
};
const median = (values: number[]) => {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

type OfficialRace = { raceId: string; city: string; url: string; stationsReported: number; stationsTotal: number;
  candidates: { no: number; name: string; votes: number; party: string }[] };
const root = new URL('..', import.meta.url);
const roster = JSON.parse(readFileSync(new URL('data/roster-2026/national.json', root), 'utf8')) as { races: { id: string; t: string; c: string[] }[] };
const councilMeta = JSON.parse(readFileSync(new URL('data/council-meta-2026.json', root), 'utf8')) as Record<string, { seats: number; candidates: Record<string, { no: number; party: string }> }>;

// ---- CEC timelines (one snapshot per minute) ----
function cecTimeline(file: string) {
  const byRace = new Map<string, { info: OfficialRace; t: number[]; stations: number[]; votes: Map<string, number[]> }>();
  for (const snapshot of lines<{ generatedAt: string; races: OfficialRace[] }>(join(historyDir, file))) {
    const minute = minuteOf(snapshot.generatedAt);
    for (const race of snapshot.races ?? []) {
      let entry = byRace.get(race.raceId);
      if (!entry) byRace.set(race.raceId, entry = { info: race, t: [], stations: [], votes: new Map() });
      entry.info = race;
      if (entry.t.at(-1) === minute) { entry.t.pop(); entry.stations.pop(); for (const list of entry.votes.values()) list.pop(); }
      entry.t.push(minute);
      entry.stations.push(race.stationsReported);
      for (const candidate of race.candidates) {
        const list = entry.votes.get(candidate.name) ?? [];
        while (list.length < entry.t.length - 1) list.push(list.at(-1) ?? 0);
        list.push(candidate.votes);
        entry.votes.set(candidate.name, list);
      }
    }
  }
  return byRace;
}
const cecMayors = cecTimeline('cec-official-history.jsonl');
const cecCouncils = cecTimeline('cec-council-history.jsonl');

// ---- channel readings: screen recognition + newsroom APIs ----
type Point = { minute: number; at: string; votes: Record<string, number>; via: 'screen' | 'api' };
const raw = new Map<string, Map<string, Point[]>>(); // raceId -> source -> points
const report = { screenFrames: 0, panels: 0, droppedUnknownRace: 0, droppedUnknownNames: 0, droppedAllZero: 0, droppedImpossible: 0,
  droppedPartial: 0, droppedDecrease: 0, keptPoints: 0, apiReadings: 0 };
const known = new Map<string, string[]>([
  ...roster.races.filter(race => /^2026-C[12]-/.test(race.id)).map(race => [race.id, race.c] as [string, string[]]),
  ...Object.entries(councilMeta).map(([id, meta]) => [id, Object.keys(meta.candidates)] as [string, string[]]),
]);
const add = (raceId: string, source: string, point: Point) => {
  const bySource = raw.get(raceId) ?? new Map<string, Point[]>();
  raw.set(raceId, bySource);
  const list = bySource.get(source) ?? [];
  bySource.set(source, list);
  list.push(point);
};
for (const reading of lines<{ event: { source: string; at: string }; panels?: { raceId: string; status: string; votes?: Record<string, number> }[] }>(readingsPath)) {
  const { source, at } = reading.event ?? {};
  if (!source || !at || Date.parse(at) < START) continue;
  report.screenFrames++;
  for (const panel of reading.panels ?? []) {
    if (panel.status !== 'panel-detected' || !panel.votes) continue;
    report.panels++;
    const names = known.get(panel.raceId);
    if (!names) { report.droppedUnknownRace++; continue; }
    const votes = Object.fromEntries(Object.entries(panel.votes).filter(([name, count]) => names.includes(name) && Number.isSafeInteger(count) && count >= 0));
    if (Object.keys(votes).length < Object.keys(panel.votes).length) report.droppedUnknownNames++;
    if (!Object.keys(votes).length) continue;
    add(panel.raceId, source, { minute: minuteOf(at), at, votes, via: 'screen' });
  }
}
for (const snapshot of lines<{ readings: { source: string; raceId: string; capturedAt: string; votes: Record<string, number> }[] }>(join(historyDir, 'media-official-history.jsonl'))) {
  for (const reading of snapshot.readings ?? []) {
    const names = known.get(reading.raceId);
    if (!names || Date.parse(reading.capturedAt) < START) continue;
    const votes = Object.fromEntries(Object.entries(reading.votes).filter(([name]) => names.includes(name)));
    if (!Object.keys(votes).length) continue;
    report.apiReadings++;
    // A newsroom API is kept as its own series (e.g. 中天 API next to 中天's screen): they lag differently.
    add(reading.raceId, `${reading.source}-api`, { minute: minuteOf(reading.capturedAt), at: reading.capturedAt, votes, via: 'api' });
  }
}

const finalCec = (raceId: string) => (cecMayors.get(raceId) ?? cecCouncils.get(raceId))?.info;
const total = (votes: Record<string, number>) => Object.values(votes).reduce((sum, value) => sum + value, 0);

function cleanRace(raceId: string) {
  const bySource = raw.get(raceId);
  if (!bySource) return { channels: {} as Record<string, { t: number[]; votes: Record<string, number[]>; via: string[] }>, sources: [] as string[] };
  const cec = finalCec(raceId);
  const ceiling = new Map(cec?.candidates.map(candidate => [candidate.name, candidate.votes * 1.1 + 1000]) ?? []);
  const counting = [...bySource.values()].flat().some(point => total(point.votes) > 0);
  // Typical total per 5-minute bucket across sources (for rule 3).
  const typical = new Map<number, number>();
  const buckets = new Map<number, number[]>();
  for (const points of bySource.values()) for (const point of points) {
    const list = buckets.get(Math.floor(point.minute / 5)) ?? [];
    list.push(total(point.votes));
    buckets.set(Math.floor(point.minute / 5), list);
  }
  for (const [bucket, totals] of buckets) typical.set(bucket, median(totals.filter(value => value > 0)) ?? 0);
  const channels: Record<string, { t: number[]; votes: Record<string, number[]>; via: string[] }> = {};
  for (const [source, points] of bySource) {
    points.sort((a, b) => a.at.localeCompare(b.at));
    const passed: Point[] = [];
    for (const point of points) {
      const sum = total(point.votes);
      if (counting && sum === 0) { report.droppedAllZero++; continue; }
      if (Object.entries(point.votes).some(([name, value]) => ceiling.has(name) && value > ceiling.get(name)!)) { report.droppedImpossible++; continue; }
      const usual = typical.get(Math.floor(point.minute / 5)) ?? 0;
      if (usual > 0 && sum < usual * 0.25) { report.droppedPartial++; continue; }
      passed.push(point);
    }
    // Counts are cumulative: keep the longest run of readings whose total never goes down, so a single misread spike
    // (up or down) is what gets dropped, not everything after it.
    const totals = passed.map(point => total(point.votes));
    const tails: number[] = [];
    const parent: number[] = [];
    for (let i = 0; i < totals.length; i++) {
      let lo = 0, hi = tails.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (totals[tails[mid]] <= totals[i]) lo = mid + 1; else hi = mid; }
      parent[i] = lo > 0 ? tails[lo - 1] : -1;
      tails[lo] = i;
    }
    const chain: number[] = [];
    for (let i = tails.at(-1) ?? -1; i >= 0; i = parent[i]) chain.unshift(i);
    const kept: Point[] = [];
    for (const index of chain) {
      const point = passed[index];
      const previous = kept.at(-1);
      // A candidate's own count going down (total still up) is a misread digit.
      if (previous && Object.entries(point.votes).some(([name, value]) => previous.votes[name] !== undefined && value < previous.votes[name])) continue;
      kept.push(previous ? { ...point, votes: { ...previous.votes, ...point.votes } } : point);
    }
    report.droppedDecrease += passed.length - kept.length;
    const perMinute = new Map<number, Point>();
    for (const point of kept) perMinute.set(point.minute, point);
    if (!perMinute.size) continue;
    report.keptPoints += perMinute.size;
    const minutes = [...perMinute.keys()].sort((a, b) => a - b);
    const names = [...new Set(minutes.flatMap(minute => Object.keys(perMinute.get(minute)!.votes)))];
    channels[source] = { t: minutes, via: minutes.map(minute => perMinute.get(minute)!.via === 'api' ? 'a' : 's'),
      votes: Object.fromEntries(names.map(name => [name, minutes.map(minute => perMinute.get(minute)!.votes[name] ?? -1)])) };
  }
  return { channels, sources: Object.keys(channels).sort() };
}

/** Median across sources per minute, using each source's latest value from the previous 5 minutes. */
function medianLine(channels: Record<string, { t: number[]; votes: Record<string, number[]> }>, names: string[], end: number) {
  const t: number[] = [];
  const votes: Record<string, number[]> = Object.fromEntries(names.map(name => [name, []]));
  const sources = Object.values(channels);
  for (let minute = 0; minute <= end; minute++) {
    const current = sources.map(series => {
      let index = -1;
      for (let i = 0; i < series.t.length && series.t[i] <= minute; i++) index = i;
      return index >= 0 && minute - series.t[index] <= 5 ? index : -1;
    });
    if (current.every(index => index < 0)) continue;
    t.push(minute);
    for (const name of names) {
      const values = sources.flatMap((series, i) => current[i] >= 0 && (series.votes[name]?.[current[i]] ?? -1) >= 0 ? [series.votes[name][current[i]]] : []);
      votes[name].push(median(values) ?? -1);
    }
  }
  return { t, votes };
}

let lastMinute = 0;
let screenEnd = 0;
for (const bySource of raw.values()) for (const points of bySource.values()) for (const point of points) {
  lastMinute = Math.max(lastMinute, point.minute);
  if (point.via === 'screen') screenEnd = Math.max(screenEnd, point.minute);
}
for (const entry of cecMayors.values()) lastMinute = Math.max(lastMinute, entry.t.at(-1) ?? 0);

const mayors = roster.races.filter(race => /^2026-C[12]-/.test(race.id)).map(race => {
  const cec = cecMayors.get(race.id);
  const { channels, sources } = cleanRace(race.id);
  return {
    id: race.id, city: race.id.split('-')[2], office: race.id.includes('-C1-') ? '直轄市長' : '縣市長', url: cec?.info.url,
    candidates: race.c.map(name => {
      const official = cec?.info.candidates.find(candidate => candidate.name === name);
      return { name, no: official?.no, party: official?.party };
    }),
    stationsTotal: cec?.info.stationsTotal,
    cec: cec ? { t: cec.t, stations: cec.stations, votes: Object.fromEntries(cec.votes) } : undefined,
    // Stop the median where screen capture stopped: afterwards only the lagging newsroom APIs would remain and drag it down.
    median: medianLine(channels, race.c, screenEnd),
    channels, sources,
  };
});
const councils = Object.entries(councilMeta).map(([id, meta]) => {
  const cec = cecCouncils.get(id);
  const { channels, sources } = cleanRace(id);
  return { id, seats: meta.seats, url: cec?.info.url, stationsTotal: cec?.info.stationsTotal,
    candidates: Object.entries(meta.candidates).map(([name, info]) => ({ name, no: info.no, party: info.party })),
    cec: cec ? { t: cec.t, stations: cec.stations, votes: Object.fromEntries(cec.votes) } : undefined, channels, sources };
});
type Ref = { generatedAt: string; question?: string; results: { area: string; stationsReported: number; stationsTotal: number; agree: number; disagree: number; invalid: number; turnoutPct?: number; agreeOfElectoratePct?: number; electorate?: number }[] };
const refHistory = lines<Ref>(join(historyDir, 'cec-referendum-history.jsonl'));
const areas = [...new Set(refHistory.flatMap(snapshot => snapshot.results.map(result => result.area)))];
const referendum = {
  question: refHistory.at(-1)?.question,
  areas: areas.map(area => {
    const rows = refHistory.flatMap(snapshot => snapshot.results.filter(result => result.area === area).map(result => ({ minute: minuteOf(snapshot.generatedAt), ...result })));
    return { area, t: rows.map(row => row.minute), stations: rows.map(row => row.stationsReported), stationsTotal: rows.at(-1)?.stationsTotal,
      agree: rows.map(row => row.agree), disagree: rows.map(row => row.disagree), agreeOfElectoratePct: rows.map(row => row.agreeOfElectoratePct ?? null),
      turnoutPct: rows.at(-1)?.turnoutPct };
  }),
};

const sourceNames: Record<string, string> = {
  cec: '中選會直播', 'cec-municipal-council': '中選會議員直播', 'cec-county-council': '中選會縣市議員直播', ttv: '台視', ctv: '中視', cts: '華視', pts: '公視',
  'setn-board': '三立', setn: '三立（特別節目）', 'ctinews-api': '中天 API', 'cna-api': '中央社（試算表）', 'ebc-api': '東森（聯合 API）', 'cts-api': '華視（聯合 API）', tvbs: 'TVBS', ebc: '東森', ctinews: '中天', ftv: '民視', hakka: '客家', titv: '原視', cna: '中央社', udn: '聯合',
};
const meta = { start: '2026-11-28T16:00:00+08:00', minuteZero: '16:00', lastMinute, screenEnd, sourceNames,
  rules: ['未知選區或候選人姓名（辨識錯字）剔除', '開票後全為 0 的畫面剔除', '超過中選會最終票數 110%＋1,000 的數字剔除',
    '同 5 分鐘內低於各台典型總票數 25% 的畫面剔除（其他選區或局部圖卡）', '比該台前一筆還少的票數剔除（累計票數不應下降）', '每台每分鐘只留最後一筆'] };
writeFileSync(join(outDir, 'mayors.json'), JSON.stringify({ ...meta, races: mayors }));
// Councils: one file per county so the archive page loads only the county being viewed.
mkdirSync(join(outDir, 'councils'), { recursive: true });
const counties = [...new Set(councils.map(race => race.id.split('-')[2]))];
for (const county of counties) {
  const code = CEC_MAYOR_PAGES.find(([city]) => city === county)?.[1] ?? county;
  writeFileSync(join(outDir, 'councils', `${code}.json`), JSON.stringify({ ...meta, races: councils.filter(race => race.id.split('-')[2] === county) }));
}
writeFileSync(join(outDir, 'councils-index.json'), JSON.stringify({ districts: councils.length,
  counties: CEC_MAYOR_PAGES.filter(([city]) => counties.includes(city)).map(([city, code]) => ({ city, code })) }));
writeFileSync(join(outDir, 'referendum.json'), JSON.stringify({ ...meta, ...referendum }));
writeFileSync(join(outDir, 'cleaning-report.json'), JSON.stringify({ ...report, lastMinute }, null, 2));
console.log(JSON.stringify(report));
