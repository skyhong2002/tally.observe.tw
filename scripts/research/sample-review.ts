// Draw a reproducible, stratified review sample (seeded) so reviewer effort estimates OCR precision/recall
// instead of cherry-picking. Writes 1280px review copies (local only) and a manifest.
// Usage: node scripts/research/sample-review.ts [--seed 2022] [--per-source 4] [--empty 1] [--council 12] [--dir scratch/research/2022]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Frame } from '../../src/capture-research.ts';
import type { CaptureRecord } from './capture.ts';
import { argMap, ffmpeg, readJson, readJsonl, run } from './tools.ts';

const { flags } = argMap(process.argv.slice(2));
const dir = flags.get('dir') ?? 'scratch/research/2022';
const data = flags.get('data') ?? 'data/research/2022';
let seed = Number(flags.get('seed') ?? 2022);
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = <T>(items: T[], n: number) => { const pool = [...items]; const out: T[] = []; while (pool.length && out.length < n) out.push(pool.splice(Math.floor(random() * pool.length), 1)[0]); return out; };

const frames = readJson<{ frames: Frame[] }>(join(data, 'frames.json')).frames;
const files = new Map(readJsonl<CaptureRecord>(join(dir, 'captures.jsonl')).map(r => [`${r.source}/${r.videoId}/${r.offsetSeconds}`, r.file]));
const sources = [...new Set(frames.map(f => f.source))];
const chosen: { frame: Frame; stratum: string }[] = [];
const isCouncil = (raceId: string) => raceId.includes('-T');
for (const source of sources) {
  const own = frames.filter(f => f.source === source && f.slot && !f.flags.includes('capture-failed'));
  const withPanel = own.filter(f => f.races.some(r => r.status === 'panel-detected' && !isCouncil(r.raceId)));
  const empty = own.filter(f => !f.races.some(r => r.status === 'panel-detected'));
  chosen.push(...pick(withPanel, Number(flags.get('per-source') ?? 4)).map(frame => ({ frame, stratum: 'mayor-detected' })));
  chosen.push(...pick(empty, Number(flags.get('empty') ?? 1)).map(frame => ({ frame, stratum: 'nothing-detected' })));
}
const council = frames.filter(f => f.races.some(r => r.status === 'panel-detected' && isCouncil(r.raceId)) && !chosen.some(c => c.frame.id === f.id));
chosen.push(...pick(council, Number(flags.get('council') ?? 12)).map(frame => ({ frame, stratum: 'council-detected' })));

const outDir = join(dir, 'review');
mkdirSync(outDir, { recursive: true });
const manifest = [];
for (const { frame, stratum } of chosen) {
  const file = files.get(frame.id)!;
  const copy = join(outDir, `${frame.id.replace(/\//g, '_')}.jpg`);
  await run(ffmpeg, ['-loglevel', 'error', '-y', '-i', file, '-vf', 'scale=1280:-1', '-q:v', '3', copy]);
  manifest.push({ id: frame.id, stratum, copy, screenClock: frame.screenClock, slot: frame.slot, timeBasis: frame.timeBasis,
    proposals: frame.races.filter(r => r.status === 'panel-detected').map(r => ({ raceId: r.raceId, votes: r.votes, evidence: r.evidence })),
    link: `https://www.youtube.com/watch?v=${frame.videoId}&t=${frame.offsetSeconds}s` });
}
writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify({ seed: Number(flags.get('seed') ?? 2022), createdAt: new Date().toISOString(), items: manifest }, null, 1)}\n`);
console.log(`review sample: ${manifest.length} frames -> ${outDir}/manifest.json`);
for (const stratum of ['mayor-detected', 'nothing-detected', 'council-detected']) console.log(`  ${stratum}: ${manifest.filter(m => m.stratum === stratum).length}`);
