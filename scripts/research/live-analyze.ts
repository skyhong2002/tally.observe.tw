// OCR + detection for frames written by live.ts (native live or replay simulation).
// Output keeps three clocks apart: our capture clock (capturedAt / captureTaipei), the on-screen clock (OCR),
// and, for replay simulation, the VOD offset. Screen-minus-capture deltas are reported per source; they mix
// stream latency and broadcaster clock error and are NOT corrected for.
// Usage: node scripts/research/live-analyze.ts scratch/live/2026-11-28 --population data/research/2026/population.json [--out data/research/2026/live-frames.json]
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Frame, Population } from '../../src/capture-research.ts';
import { clockSeconds, gridTargets, nightClock, slotFor } from '../../src/capture-research.ts';
import { buildLexicon, matchName, detectOfficialCouncil, detectRaces, isOfficialCouncilSource, readScreenClock } from './detect.ts';
import type { LiveEvent } from './live.ts';
import { OcrWorker } from './ocr-client.ts';
import { argMap, readJson, readJsonl } from './tools.ts';

const { flags, positional } = argMap(process.argv.slice(2));
const dir = positional[0] ?? 'scratch/live/2026-11-28';
const population = readJson<Population>(flags.get('population') ?? 'data/research/2026/population.json');
const out = flags.get('out') ?? join(dir, 'live-frames.json');
const step = Number(flags.get('step') ?? 300);
const targets = gridTargets(flags.get('start') ?? '16:00:00', flags.get('end') ?? '25:00:00', step);
const events = readJsonl<LiveEvent>(join(dir, 'events.jsonl'));

const worker = new OcrWorker();
const races = population.races.filter(r => r.voteDate === population.races.find(x => x.kind === 'mayor')?.voteDate);
const strings = [...new Set(races.flatMap(r => [r.city, ...r.candidates.flatMap(c => [c.name, matchName(c.name)])]))];
const normed = await worker.norm(strings);
const lexicon = buildLexicon(races, new Map(strings.map((s, i) => [s, normed[i]])));

const frames: (Frame & { mode: string; captureTaipei: string; screenMinusCaptureSeconds?: number })[] = [];
for (const event of events.filter(e => e.type === 'frame' && e.file && existsSync(e.file))) {
  const result = await worker.ocr(event.file!);
  const capture = clockSeconds(nightClock(event.taipeiTime));
  const clocks = readScreenClock(result.boxes).map(c => ({ ...c, value: clockSeconds(nightClock(c.clock)) }))
    .filter(c => event.mode === 'live' ? Math.abs(c.value - capture) < 30 * 60 : c.value >= 15 * 3600).sort((a, b) => Math.abs(a.value - capture) - Math.abs(b.value - capture));
  const detect = isOfficialCouncilSource(event.source) ? detectOfficialCouncil : detectRaces;
  const frame: (typeof frames)[number] = {
    id: `${event.source}/${event.videoId}/${event.offsetSeconds ?? 'live'}@${event.at}`, source: event.source, videoId: event.videoId ?? '',
    offsetSeconds: event.offsetSeconds ?? -1, capturedAt: event.at, captureTaipei: event.taipeiTime, mode: event.mode,
    timeBasis: 'none', races: detect(result.boxes, lexicon).map(({ score: _s, ...rest }) => rest), flags: result.boxes.length ? [] : ['no-text'],
  };
  if (event.mode === 'live') {
    // Native live: our capture clock is the primary time basis; the screen clock is recorded next to it.
    frame.slot = slotFor(nightClock(event.taipeiTime), targets, step);
    frame.timeBasis = 'metadata-estimate';
    frame.flags.push('time-from-capture-clock');
  }
  if (clocks[0]) {
    frame.screenClock = clocks[0].clock;
    frame.screenClockBasis = 'ocr';
    if (event.mode === 'live') frame.screenMinusCaptureSeconds = clocks[0].value - capture;
    else { frame.timeBasis = 'screen-clock'; frame.slot = slotFor(nightClock(clocks[0].clock), targets, step); }
  }
  frames.push(frame);
}
worker.close();

const bySource = [...new Set(frames.map(f => f.source))].map(source => {
  const own = frames.filter(f => f.source === source);
  const deltas = own.map(f => f.screenMinusCaptureSeconds).filter((v): v is number => v !== undefined).sort((a, b) => a - b);
  const gaps = events.filter(e => e.source === source && e.type === 'gap' && e.error).length;
  return { source, mode: own[0]?.mode, frames: own.length, framesWithClock: own.filter(f => f.screenClock).length, gapEvents: gaps,
    screenMinusCapture: deltas.length ? { samples: deltas.length, min: deltas[0], median: deltas[Math.floor(deltas.length / 2)], max: deltas.at(-1) } : null,
    racesDetected: [...new Set(own.flatMap(f => f.races.filter(r => r.status === 'panel-detected').map(r => r.raceId)))] };
});
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify({ schema: 'tally-live-frames/1', generatedAt: new Date().toISOString(), population: population.election, bySource, frames }, null, 1)}\n`);
console.log(JSON.stringify(bySource, null, 1));
