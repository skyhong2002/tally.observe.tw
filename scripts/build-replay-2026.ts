// Turn tonight's screen-recognition log into the /status replay edition for 2026 (real data, refreshed while counting).
// Usage: node scripts/build-replay-2026.ts <readings-luna.jsonl> <out.json> [--archive]
// Each district gets one observation per source per 5-minute slot: the source's last reading for that race in the slot,
// with the capture time and a YouTube link to the live DVR at that moment as provenance.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { CEC_MAYOR_PAGES } from '../src/cec-official.ts';
import { readEditions, type District, type Edition } from '../src/research.ts';
import type { Observation, Replay, Source } from '../src/replay.ts';

const INTERVAL = 300;
const START = '16:00:00';
const PANEL = '畫面辨識';
const args = process.argv.slice(2);
const archive = args.includes('--archive');
const [input, out] = args.filter(arg => !arg.startsWith('--'));
if (!input || !out) throw new Error('usage: build-replay-2026.ts <readings-luna.jsonl> <out.json> [--archive]');

type Panel = { raceId: string; status: string; votes?: Record<string, number> };
type Reading = { event: { source: string; at: string; videoId?: string; estimatedOffsetSeconds?: number }; panels?: Panel[] };

const root = new URL('..', import.meta.url);
const roster = JSON.parse(readFileSync(new URL('data/roster-2026/national.json', root), 'utf8')) as { races: { id: string; c: string[] }[] };
const council = JSON.parse(readFileSync(new URL('data/council-meta-2026.json', root), 'utf8')) as Record<string, { candidates: Record<string, unknown>; url: string }>;
const codeOf = new Map(CEC_MAYOR_PAGES);
const NAMES: Record<string, string> = {
  cec: '中選會直播', 'cec-municipal-council': '中選會直轄市議員直播', 'cec-county-council': '中選會縣市議員直播', 'cec-referendum': '中選會公投直播',
  ttv: '台視', ctv: '中視', cts: '華視', pts: '公視', 'setn-board': '三立', setn: '三立', tvbs: 'TVBS', ebc: '東森', ctinews: '中天',
  ftv: '民視', hakka: '客家', titv: '原視', cna: '中央社', udn: '聯合',
};
const PALETTE = ['#e5b971', '#7fb3d5', '#e07a5f', '#81b29a', '#c39bd3', '#f2cc8f', '#5dade2', '#ec7063', '#48c9b0', '#af7ac5',
  '#f5b041', '#58d68d', '#dc7633', '#85c1e9', '#f1948a', '#a3e4d7', '#d7bde2', '#f8c471'];

/** Mayors and councils only: other offices are read too rarely to chart. */
function districtOf(raceId: string): { id: string; name: string; election: string; candidates: string[] } | undefined {
  const mayor = /^2026-(C[12])-(.+)$/.exec(raceId);
  if (mayor) {
    const race = roster.races.find(item => item.id === raceId);
    const code = codeOf.get(mayor[2]);
    if (!race || !code) return undefined;
    return { id: `${mayor[1].toLowerCase()}-${code}`, name: mayor[2], election: mayor[1] === 'C1' ? '直轄市長' : '縣市長', candidates: race.c };
  }
  const seat = /^2026-(T[12])-(.+)-(\d+)$/.exec(raceId);
  const meta = council[raceId];
  if (seat && meta) {
    const code = codeOf.get(seat[2]);
    if (!code) return undefined;
    return { id: `${seat[1].toLowerCase()}-${code}-${seat[3]}`, name: `${seat[2]} 第${Number(seat[3])}選舉區`,
      election: seat[1] === 'T1' ? '直轄市議員' : '縣市議員', candidates: Object.keys(meta.candidates) };
  }
}

const taipei = (iso: string) => new Date(Date.parse(iso) + 8 * 3600_000).toISOString().slice(11, 19);
const toSeconds = (clock: string) => clock.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
const toClock = (value: number) => new Date(value * 1000).toISOString().slice(11, 19);
const start = toSeconds(START);

// raceId -> source -> slot -> latest reading in that slot
const slots = new Map<string, Map<string, Map<number, { at: string; votes: Record<string, number>; videoId?: string; offset?: number }>>>();
const latestVideo = new Map<string, { at: string; videoId: string }>();
let last = start;
for (const line of readFileSync(input, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  let reading: Reading;
  try { reading = JSON.parse(line) as Reading; } catch { continue; }
  const { source, at, videoId, estimatedOffsetSeconds } = reading.event ?? {};
  if (!source || !at || !Number.isFinite(Date.parse(at))) continue;
  const clock = toSeconds(taipei(at));
  if (clock < start || at.slice(0, 10) !== '2026-11-28') continue;
  if (videoId && /^[\w-]{11}$/.test(videoId) && (!latestVideo.has(source) || latestVideo.get(source)!.at < at)) latestVideo.set(source, { at, videoId });
  const slot = Math.floor((clock - start) / INTERVAL);
  last = Math.max(last, start + slot * INTERVAL);
  for (const panel of reading.panels ?? []) {
    if (panel.status !== 'panel-detected' || !panel.votes || !districtOf(panel.raceId)) continue;
    const bySource = slots.get(panel.raceId) ?? new Map();
    slots.set(panel.raceId, bySource);
    const bySlot = bySource.get(source) ?? new Map();
    bySource.set(source, bySlot);
    const current = bySlot.get(slot);
    if (!current || current.at < at) bySlot.set(slot, { at, votes: panel.votes, videoId, offset: estimatedOffsetSeconds });
  }
}

const sourceIds = [...new Set([...slots.values()].flatMap(bySource => [...bySource.keys()]))].sort();
const sourceOf = (id: string, index: number): Source => {
  const video = latestVideo.get(id)?.videoId;
  return { id, name: NAMES[id] ?? id, color: PALETTE[index % PALETTE.length], dash: '', kind: 'tv-live',
    ...(video ? { videoId: video } : { url: 'https://www.youtube.com/' }) };
};
const catalogue = sourceIds.map(sourceOf);
const end = toClock(last);
const districts: District[] = [];
for (const [raceId, bySource] of slots) {
  const district = districtOf(raceId)!;
  const observations: Observation[] = [];
  for (const [source, bySlot] of bySource) {
    for (const [slot, entry] of bySlot) {
      const votes = Object.fromEntries(Object.entries(entry.votes)
        .filter(([name, count]) => district.candidates.includes(name) && Number.isSafeInteger(count) && count >= 0));
      if (!Object.keys(votes).length) continue;
      const evidenceUrl = entry.videoId && /^[\w-]{11}$/.test(entry.videoId)
        ? `https://www.youtube.com/watch?v=${entry.videoId}${Number.isSafeInteger(entry.offset) && entry.offset! >= 0 ? `&t=${entry.offset}s` : ''}`
        : `https://youtube.observe.tw/`;
      observations.push({ source, target: toClock(start + slot * INTERVAL), status: 'observed', capturedAt: entry.at,
        evidenceUrl, panelLabel: PANEL, votes });
    }
  }
  if (!observations.length) continue;
  observations.sort((a, b) => a.target.localeCompare(b.target) || a.source.localeCompare(b.source));
  const used = new Set(observations.map(entry => entry.source));
  const replay: Replay = { date: '2026-11-28', timezone: 'Asia/Taipei', utcOffset: '+08:00', election: district.election, district: district.name,
    panelLabels: [PANEL], start: START, end, intervalSeconds: INTERVAL, candidates: district.candidates,
    sources: catalogue.filter(source => used.has(source.id)), observations };
  districts.push({ id: district.id, name: district.name, election: district.election, candidates: district.candidates, replay });
}
const order = (id: string) => (id.startsWith('c1') ? 0 : id.startsWith('c2') ? 1 : id.startsWith('t1') ? 2 : 3);
districts.sort((a, b) => order(a.id) - order(b.id) || a.id.localeCompare(b.id, 'en', { numeric: true }));

const edition: Edition = { year: 2026, phase: archive ? 'archive' : 'collecting', updatedAt: new Date().toISOString(),
  note: `各電視台開票畫面的辨識讀值，每 5 分鐘取各台最後一筆；未經人工複核。${archive ? '' : '開票期間每幾分鐘更新，結束後封存。'}`,
  districts };
const manifest = { version: 1, editions: [edition] };
readEditions(manifest);
const body = JSON.stringify(manifest);
writeFileSync(`${out}.tmp`, body + '\n');
renameSync(`${out}.tmp`, out);
console.log(`${districts.length} districts, ${districts.reduce((sum, d) => sum + d.replay!.observations.length, 0)} observations, ${(body.length / 1e6).toFixed(1)} MB, until ${end}`);
