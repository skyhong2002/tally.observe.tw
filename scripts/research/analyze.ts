// Combine captures + OCR + reviews into public, traceable research outputs.
// Usage: node scripts/research/analyze.ts [--dir scratch/research/2022] [--data data/research/2022] [--start 16:00:00 --end 24:00:00 --step 300]
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Coverage, Frame, Population, ResearchSource } from '../../src/capture-research.ts';
import { clockSeconds, gridTargets, nightClock, slotFor, taipeiTime } from '../../src/capture-research.ts';
import type { CaptureRecord } from './capture.ts';
import { buildLexicon, matchName, declaredSources, detectOfficialCouncil, detectRaces, isOfficialCouncilSource, readScreenClock, type Box } from './detect.ts';
import { OcrWorker } from './ocr-client.ts';
import { applyReviews, type Review } from './reviews.ts';
import { argMap, readJson, readJsonl } from './tools.ts';

const { flags } = argMap(process.argv.slice(2));
const dir = flags.get('dir') ?? 'scratch/research/2022';
const data = flags.get('data') ?? 'data/research/2022';
const start = flags.get('start') ?? '16:00:00';
const end = flags.get('end') ?? '24:00:00';
const step = Number(flags.get('step') ?? 300);
const CLOCK_TOLERANCE = 15 * 60;

const population = readJson<Population>(join(data, 'population.json'));
const catalog = readJson<{ sources: (ResearchSource & { tier: string })[] }>(join(data, 'sources.json'));
const reviews = existsSync(join(data, 'reviews.json')) ? readJson<{ reviews: Review[] }>(join(data, 'reviews.json')).reviews : [];
const captures = readJsonl<CaptureRecord>(join(dir, 'captures.jsonl'));
const ocr = new Map(readJsonl<{ file: string; boxes?: Box[]; error?: string; engine?: string }>(join(dir, 'ocr.jsonl')).filter(r => !r.error).map(r => [r.file, r]));
const races = population.races.filter(race => race.voteDate === population.races.find(r => r.kind === 'mayor')!.voteDate);

const worker = new OcrWorker();
const strings = [...new Set(races.flatMap(race => [race.city, ...race.candidates.flatMap(c => [c.name, matchName(c.name)])]))];
const normed = await worker.norm(strings);
worker.close();
const lexicon = buildLexicon(races, new Map(strings.map((s, i) => [s, normed[i]])));

const videoMeta = new Map(catalog.sources.flatMap(s => s.videos.map(v => [v.videoId, v])));
const targets = gridTargets(start, end, step);
const latest = new Map<string, CaptureRecord>();
for (const record of captures) latest.set(`${record.videoId}/${record.offsetSeconds}`, record);

// Pass 1: dominant clock position per source (for sources without a platform start time).
const positions = new Map<string, Map<string, number>>();
const bucket = (b: Box) => `${Math.round(b.box[0] / 120)}:${Math.round(b.box[1] / 120)}`;
for (const record of latest.values()) {
  const boxes = ocr.get(record.file)?.boxes;
  if (!boxes) continue;
  for (const { box } of readScreenClock(boxes)) {
    const map = positions.get(record.source) ?? new Map<string, number>();
    map.set(bucket(box), (map.get(bucket(box)) ?? 0) + 1);
    positions.set(record.source, map);
  }
}
const dominant = new Map([...positions].map(([source, map]) => [source, [...map].sort((a, b) => b[1] - a[1])[0]?.[0]]));

const frames: Frame[] = [];
const deltas = new Map<string, number[]>();
for (const record of [...latest.values()].sort((a, b) => a.source.localeCompare(b.source) || a.videoId.localeCompare(b.videoId) || a.offsetSeconds - b.offsetSeconds)) {
  const meta = videoMeta.get(record.videoId);
  const frame: Frame = { id: `${record.source}/${record.videoId}/${record.offsetSeconds}`, source: record.source, videoId: record.videoId, offsetSeconds: record.offsetSeconds, capturedAt: record.capturedAt, timeBasis: 'none', races: [], flags: [] };
  if (meta?.releaseTimestamp) frame.estimatedTime = taipeiTime(meta.releaseTimestamp + record.offsetSeconds);
  if (!record.ok) { frame.flags.push('capture-failed'); frames.push(frame); continue; }
  const result = ocr.get(record.file);
  if (!result?.boxes) { frame.flags.push('ocr-missing'); frames.push(frame); continue; }
  if (!result.boxes.length) frame.flags.push('no-text');
  const estimate = frame.estimatedTime ? clockSeconds(frame.estimatedTime) + (frame.estimatedTime < '06:00:00' ? 86400 : 0) : undefined;
  const clocks = readScreenClock(result.boxes).map(c => {
    let value = clockSeconds(c.clock);
    if (value < 6 * 3600) value += 86400; // after midnight, still election night
    return { ...c, value };
  });
  let chosen: (typeof clocks)[number] | undefined;
  if (estimate !== undefined) {
    chosen = clocks.filter(c => Math.abs(c.value - estimate) <= CLOCK_TOLERANCE).sort((a, b) => Math.abs(a.value - estimate) - Math.abs(b.value - estimate))[0];
    if (!chosen && clocks.length) frame.flags.push('clock-mismatch');
  } else {
    chosen = clocks.filter(c => bucket(c.box) === dominant.get(record.source) && c.value >= 15 * 3600).sort((a, b) => b.box.box[3] - b.box.box[1] - (a.box.box[3] - a.box.box[1]))[0];
  }
  if (chosen) {
    frame.screenClock = chosen.clock;
    frame.screenClockBasis = 'ocr';
    frame.timeBasis = 'screen-clock';
    if (estimate !== undefined) {
      // Minute-only clocks cover [value, value+59]; an estimate inside that minute counts as 0 seconds apart.
      const upper = chosen.value + (chosen.clock.split(':').length === 2 ? 59 : 0);
      const delta = estimate < chosen.value ? chosen.value - estimate : estimate > upper ? upper - estimate : 0;
      deltas.set(record.source, [...(deltas.get(record.source) ?? []), delta]);
    }
  } else if (frame.estimatedTime) frame.timeBasis = 'metadata-estimate';
  const detect = isOfficialCouncilSource(record.source)
    ? detectOfficialCouncil : detectRaces;
  frame.races = detect(result.boxes, lexicon).map(({ score: _score, ...rest }) => rest);
  const declared = declaredSources(result.boxes);
  if (declared.length) frame.declaredSources = declared;
  frames.push(frame);
}

const proposals = new Map(frames.map(f => [f.id, structuredClone(f.races)]));
const rawOcrRaces = new Set(frames.flatMap(frame => {
  const clock = frame.screenClock ?? frame.estimatedTime;
  if (!clock || !slotFor(nightClock(clock), targets, step)) return [];
  return frame.races.filter(race => race.status === 'panel-detected').map(race => race.raceId);
}));
const reviewed = applyReviews(frames, reviews);

// OCR accuracy measured on reviewed frames only: each confirm/reject is compared with the OCR proposal it judged.
const accuracyRows = new Map<string, { source: string; proposals: number; confirmed: number; rejected: number; missedAdded: number; votesCompared: number; votesExact: number }>();
const latestDecision = new Map<string, Review>();
for (const review of [...reviews].sort((a, b) => a.at.localeCompare(b.at))) if (review.raceId && (review.action === 'confirm-panel' || review.action === 'reject')) latestDecision.set(`${review.frameId}|${review.raceId}`, review);
for (const review of reviews.filter(r => r.action === 'not-a-panel')) for (const race of proposals.get(review.frameId) ?? []) if (race.status === 'panel-detected') latestDecision.set(`${review.frameId}|${race.raceId}`, { ...review, action: 'reject', raceId: race.raceId });
for (const [key, review] of latestDecision) {
  const [frameId, raceId] = key.split('|');
  const source = frameId.split('/')[0];
  const row = accuracyRows.get(source) ?? { source, proposals: 0, confirmed: 0, rejected: 0, missedAdded: 0, votesCompared: 0, votesExact: 0 };
  const proposal = proposals.get(frameId)?.find(r => r.raceId === raceId && r.status === 'panel-detected');
  if (proposal) {
    row.proposals++;
    if (review.action === 'confirm-panel') row.confirmed++; else row.rejected++;
  } else if (review.action === 'confirm-panel') row.missedAdded++;
  for (const [name, value] of Object.entries(review.action === 'confirm-panel' ? review.votes ?? {} : {})) {
    row.votesCompared++;
    if (proposal?.votes?.[name] === value) row.votesExact++;
  }
  accuracyRows.set(source, row);
}
const accuracyList = [...accuracyRows.values()].sort((a, b) => a.source.localeCompare(b.source));
const sum = (k: keyof (typeof accuracyList)[number]) => accuracyList.reduce((s, r) => s + (r[k] as number), 0);
for (const frame of reviewed) {
  const clock = frame.timeBasis === 'screen-clock' ? frame.screenClock : frame.timeBasis === 'metadata-estimate' ? frame.estimatedTime : undefined;
  if (!clock) continue;
  frame.slot = slotFor(nightClock(clock), targets, step);
}

// Coverage
const coreSources = catalog.sources.filter(s => s.tier === 'core');
const isPanel = (status: string) => status === 'panel-detected' || status === 'confirmed-panel';
const raceKind = new Map(population.races.map(r => [r.id, r.kind]));
const cells = new Map<string, { detected: Set<string>; confirmed: Set<string> }>();
for (const frame of reviewed) for (const race of frame.races) {
  if (!isPanel(race.status) || !frame.slot) continue;
  const key = `${race.raceId}|${frame.source}`;
  const cell = cells.get(key) ?? { detected: new Set<string>(), confirmed: new Set<string>() };
  cell.detected.add(frame.slot);
  if (race.status === 'confirmed-panel') cell.confirmed.add(frame.slot);
  cells.set(key, cell);
}
const median = (values: number[]) => { const s = [...values].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
const coverage: Coverage & Record<string, unknown> = {
  schema: 'tally-coverage/1',
  generatedAt: new Date().toISOString(),
  window: { start, end, stepSeconds: step, timezone: 'Asia/Taipei' },
  denominators: {
    mayorRaces: population.races.filter(r => r.kind === 'mayor').length,
    mayorRacesOnElectionDay: races.filter(r => r.kind === 'mayor').length,
    councilDistricts: population.races.filter(r => r.kind === 'council').length,
    sources: coreSources.length,
    slotsPerSource: targets.length,
  },
  bySource: coreSources.map(source => {
    const own = reviewed.filter(f => f.source === source.id);
    const raceSet = (kind: string, confirmed: boolean) => new Set([...cells].filter(([key, cell]) => key.endsWith(`|${source.id}`) && raceKind.get(key.split('|')[0]) === kind && (confirmed ? cell.confirmed.size : cell.detected.size)).map(([key]) => key.split('|')[0])).size;
    return {
      source: source.id,
      framesCaptured: own.filter(f => !f.flags.includes('capture-failed')).length,
      framesWithClock: own.filter(f => f.timeBasis === 'screen-clock').length,
      slotsWithFrames: new Set(own.map(f => f.slot).filter(Boolean)).size,
      mayorRacesDetected: raceSet('mayor', false), mayorRacesConfirmed: raceSet('mayor', true),
      councilDistrictsDetected: raceSet('council', false), councilDistrictsConfirmed: raceSet('council', true),
    };
  }),
  byRace: population.races.map(race => {
    const own = [...cells].filter(([key]) => key.startsWith(`${race.id}|`));
    return {
      raceId: race.id, kind: race.kind,
      sourcesDetected: own.filter(([, c]) => c.detected.size).map(([key]) => key.split('|')[1]),
      sourcesConfirmed: own.filter(([, c]) => c.confirmed.size).map(([key]) => key.split('|')[1]),
      slotsDetected: own.reduce((sum, [, c]) => sum + c.detected.size, 0),
      slotsConfirmed: own.reduce((sum, [, c]) => sum + c.confirmed.size, 0),
    };
  }),
  totals: { mayorRacesDetectedAny: 0, mayorRacesConfirmedAny: 0, councilDistrictsDetectedAny: 0, councilDistrictsConfirmedAny: 0 },
  matrix: [...cells].map(([key, cell]) => ({ raceId: key.split('|')[0], source: key.split('|')[1], slotsDetected: cell.detected.size, slotsConfirmed: cell.confirmed.size, slots: [...cell.detected].sort() })),
  timing: [...deltas].map(([source, values]) => ({ source, samples: values.length, medianScreenMinusMetadataSeconds: median(values), min: Math.min(...values), max: Math.max(...values) })),
  rawOcr: {
    mayorDistricts: races.filter(race => race.kind === 'mayor' && rawOcrRaces.has(race.id)).length,
    councilDistricts: races.filter(race => race.kind === 'council' && rawOcrRaces.has(race.id)).length,
  },
  reviewCount: reviews.length,
};
coverage.totals = {
  mayorRacesDetectedAny: coverage.byRace.filter(r => r.kind === 'mayor' && r.sourcesDetected.length).length,
  mayorRacesConfirmedAny: coverage.byRace.filter(r => r.kind === 'mayor' && r.sourcesConfirmed.length).length,
  councilDistrictsDetectedAny: coverage.byRace.filter(r => r.kind === 'council' && r.sourcesDetected.length).length,
  councilDistrictsConfirmedAny: coverage.byRace.filter(r => r.kind === 'council' && r.sourcesConfirmed.length).length,
};

mkdirSync(data, { recursive: true });
writeFileSync(join(data, 'frames.json'), `${JSON.stringify({ schema: 'tally-frames/1', generatedAt: coverage.generatedAt, ocrEngine: [...ocr.values()][0]?.engine ?? null, frames: reviewed })}\n`);
writeFileSync(join(data, 'coverage.json'), `${JSON.stringify(coverage, null, 1)}\n`);
writeFileSync(join(data, 'review-accuracy.json'), `${JSON.stringify({ schema: 'tally-review-accuracy/1', generatedAt: coverage.generatedAt, note: 'Only frames with review decisions. proposals = OCR panel-detected (race x frame) that a reviewer judged; missedAdded = races a reviewer confirmed that OCR had not proposed.', bySource: accuracyList, total: { proposals: sum('proposals'), confirmed: sum('confirmed'), rejected: sum('rejected'), missedAdded: sum('missedAdded'), votesCompared: sum('votesCompared'), votesExact: sum('votesExact') } }, null, 1)}\n`);
const queue = reviewed.filter(f => f.races.some(r => r.status === 'panel-detected')).map(f => ({ id: f.id, file: latest.get(`${f.videoId}/${f.offsetSeconds}`)?.file, slot: f.slot, screenClock: f.screenClock, races: f.races.filter(r => r.status === 'panel-detected').map(r => ({ raceId: r.raceId, votes: r.votes, evidence: r.evidence })) }));
writeFileSync(join(dir, 'review-queue.json'), `${JSON.stringify(queue, null, 1)}\n`);
console.log(JSON.stringify({ frames: reviewed.length, totals: coverage.totals, bySource: coverage.bySource, timing: coverage.timing }, null, 1));
