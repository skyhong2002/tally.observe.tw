import { readFileSync, writeFileSync } from 'node:fs';
import type { ResearchSource } from '../../src/capture-research.ts';

const [catalogPath] = process.argv.slice(2);
if (!catalogPath) throw new Error('Usage: five-second-offsets.ts OUTPUT_CATALOG');
const base = JSON.parse(readFileSync('data/research/2022/sources.json', 'utf8')) as {
  sources: (ResearchSource & { tier: string })[];
};
const expansion = JSON.parse(readFileSync('data/research/2022/expansion.json', 'utf8')) as { sources: ResearchSource[] };
const sources = [...new Map([...base.sources.filter(source => source.tier === 'core'), ...expansion.sources]
  .map(source => [source.id, source])).values()];
const target = Date.parse('2022-11-26T18:00:00+08:00') / 1000;
const offsets = sources.flatMap(source => source.videos.map(video => {
  const start = video.releaseTimestamp === null ? source.id === 'ctv' ? 3750 : 600
    : Math.max(0, Math.min(video.durationSeconds - 182, target - video.releaseTimestamp));
  const positions = Array.from({ length: 36 }, (_, i) => start + 5 * i);
  return `${source.id}:${video.videoId}:${positions.join(',')}`;
}));
writeFileSync(catalogPath, JSON.stringify({ ...base, sources }) + '\n');
console.log(offsets.join(';'));
