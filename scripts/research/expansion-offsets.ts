// Reproduce the additional sampling plan in video seconds, holding screen time separate.
import { readFileSync } from 'node:fs';
import type { ResearchSource } from '../../src/capture-research.ts';

const { sources } = JSON.parse(readFileSync(process.argv[2] ?? 'scratch/expansion/sources.json', 'utf8')) as {
  sources: ResearchSource[];
};
const officialStarts = ['17:55', '16:10', '19:45'];
const toEpochSeconds = (clock: string) => Date.parse(`2022-11-26T${clock}:00+08:00`) / 1000;

const specs = sources.flatMap(source => source.videos.flatMap(video => {
  if (video.tier !== 'programmatic' && video.tier !== 'sampled') return [];
  const official = source.kind === 'official-stream';
  if (official && video.releaseTimestamp === null) throw new Error(`Missing platform start: ${video.videoId}`);
  const offsets = (official ? officialStarts : ['17:55']).flatMap(clock => {
    const from = video.releaseTimestamp !== null ? Math.max(0, toEpochSeconds(clock) - video.releaseTimestamp) : 600;
    return Array.from({ length: official ? 60 : 9 }, (_, index) => from + index * (official ? 10 : 20));
  }).filter(offset => offset < video.durationSeconds - 10);
  return offsets.length ? [`${source.id}:${video.videoId}:${offsets.join(',')}`] : [];
}));
console.log(specs.join(';'));
