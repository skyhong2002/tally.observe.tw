// Make a small, public index of the additional replay samples. Keep raw OCR out of it.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Frame, ResearchSource } from '../../src/capture-research.ts';

const [directory = 'scratch/expansion/analysis', output = 'data/research/2022/expansion.json'] = process.argv.slice(2);
const { frames } = JSON.parse(readFileSync(join(directory, 'frames.json'), 'utf8')) as { frames: Frame[] };
const { sources } = JSON.parse(readFileSync(join(directory, 'sources.json'), 'utf8')) as { sources: ResearchSource[] };
const publicFrames = frames.map(frame => ({
  ...frame,
  declaredSources: undefined,
  races: frame.races.flatMap(race => {
    if (race.status === 'confirmed-panel') return [{ ...race, evidence: [] }];
    return race.status === 'panel-detected' ? [{ raceId: race.raceId, status: race.status, evidence: [] }] : [];
  }),
}));
const published = { version: 1, sources, frames: publicFrames };
writeFileSync(output, JSON.stringify(published) + '\n');
