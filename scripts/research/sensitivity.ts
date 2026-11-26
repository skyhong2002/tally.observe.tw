// Sampling-density sensitivity: within each dense burst (10 s step), how many races would a 30/60/300 s
// subsample (every k-th frame of the same burst, all phases) have seen? Reveals aliasing with rotating panels.
// Usage: node scripts/research/sensitivity.ts --frames scratch/research/2022-dense-data/frames.json --out data/research/2022/sampling-sensitivity.json
import { writeFileSync } from 'node:fs';
import type { Frame } from '../../src/capture-research.ts';
import { argMap, readJson } from './tools.ts';

const { flags } = argMap(process.argv.slice(2));
const frames = readJson<{ frames: Frame[] }>(flags.get('frames') ?? 'scratch/research/2022-dense-data/frames.json').frames;
const base = Number(flags.get('step') ?? 10);
const bursts = new Map<string, Frame[]>();
for (const frame of frames) {
  // a burst = contiguous offsets of one video spaced `base` seconds apart
  const key = `${frame.source}/${frame.videoId}`;
  bursts.set(key, [...(bursts.get(key) ?? []), frame]);
}
const out = [];
for (const [key, list] of bursts) {
  list.sort((a, b) => a.offsetSeconds - b.offsetSeconds);
  const groups: Frame[][] = [];
  for (const frame of list) {
    const last = groups.at(-1);
    if (last && frame.offsetSeconds - last.at(-1)!.offsetSeconds === base) last.push(frame); else groups.push([frame]);
  }
  for (const group of groups) {
    const races = (subset: Frame[], kind: 'mayor' | 'council') => new Set(subset.flatMap(f => f.races.filter(r => r.status === 'panel-detected' && (kind === 'council') === r.raceId.includes('-T')).map(r => r.raceId)));
    const row: Record<string, unknown> = {
      burst: key, fromOffset: group[0].offsetSeconds, toOffset: group.at(-1)!.offsetSeconds, frames: group.length,
      fromClock: group.find(f => f.screenClock)?.screenClock ?? null, toClock: [...group].reverse().find(f => f.screenClock)?.screenClock ?? null,
      mayorRaces10s: races(group, 'mayor').size, councilDistricts10s: races(group, 'council').size,
    };
    for (const step of [30, 60, 300]) {
      const k = step / base;
      const phases = Array.from({ length: k }, (_, phase) => group.filter((_, i) => i % k === phase));
      const mayor = phases.map(p => races(p, 'mayor').size);
      const council = phases.map(p => races(p, 'council').size);
      row[`mayorRaces${step}s`] = { min: Math.min(...mayor), max: Math.max(...mayor), mean: +(mayor.reduce((a, b) => a + b, 0) / k).toFixed(2) };
      row[`councilDistricts${step}s`] = { min: Math.min(...council), max: Math.max(...council), mean: +(council.reduce((a, b) => a + b, 0) / k).toFixed(2) };
    }
    out.push(row);
  }
}
const result = { schema: 'tally-sampling-sensitivity/1', generatedAt: new Date().toISOString(), baseStepSeconds: base,
  note: 'Counts are OCR panel detections (unreviewed proposals). Subsamples take every k-th frame of the same 10 s burst at each phase; min/max over phases show aliasing risk.', bursts: out };
writeFileSync(flags.get('out') ?? 'data/research/2022/sampling-sensitivity.json', `${JSON.stringify(result, null, 1)}\n`);
console.log(JSON.stringify(out, null, 1));
