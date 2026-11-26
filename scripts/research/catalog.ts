// Probe every video in a source input file and write the public source catalog.
// Tiers: link-found (configured) -> playable (platform metadata says public with video formats)
//        -> programmatic (a stream manifest URL was resolved) -> sampled (frames exist; set by analyze.ts).
// Usage: node scripts/research/catalog.ts config/sources-2022.json data/research/2022/sources.json
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ResearchSource, SourceVideo } from '../../src/capture-research.ts';
import { readJson, retry, run, versions, ytdlp, ytdlpArgs, type SourceInput } from './tools.ts';

const [inputFile = 'config/sources-2022.json', out = 'data/research/2022/sources.json'] = process.argv.slice(2);
const input = readJson<SourceInput>(inputFile);
const sources: (ResearchSource & { tier: string })[] = [];

for (const source of input.sources) {
  const videos: SourceVideo[] = [];
  for (const videoId of source.videos) {
    const url = `https://www.youtube.com/watch?v=${videoId}`;
    const checkedAt = new Date().toISOString();
    try {
      const meta = JSON.parse((await retry(`meta ${videoId}`, 3, () => run(ytdlp, [...ytdlpArgs, '-J', '--skip-download', url], { timeoutMs: 180_000 }))).stdout);
      const heights = (meta.formats ?? []).filter((f: { vcodec?: string; height?: number }) => f.vcodec !== 'none' && f.height).map((f: { height: number }) => f.height);
      const video: SourceVideo = {
        videoId, url, title: meta.title, channel: meta.channel, channelId: meta.channel_id, uploadDate: meta.upload_date,
        liveStatus: meta.live_status, releaseTimestamp: meta.release_timestamp ?? null, durationSeconds: meta.duration,
        maxHeight: heights.length ? Math.max(...heights) : null, checkedAt, tier: meta.availability === 'public' && heights.length ? 'playable' : 'link-found',
      };
      try {
        const manifest = (await run(ytdlp, [...ytdlpArgs, '-g', '-f', 'bv*[protocol^=m3u8]', url], { timeoutMs: 180_000 })).stdout.trim();
        if (/^https:\/\//.test(manifest)) video.tier = 'programmatic';
      } catch (error) { video.note = `stream manifest not resolved: ${String((error as Error).message).split('\n')[0]}`; }
      videos.push(video);
    } catch (error) {
      videos.push({ videoId, url, title: '', channel: '', channelId: '', uploadDate: '', liveStatus: 'unknown', releaseTimestamp: null, durationSeconds: 0, maxHeight: null, checkedAt, tier: 'unavailable', note: String((error as Error & { stderr?: string }).stderr ?? (error as Error).message).split('\n').filter(Boolean).pop() });
    }
    console.error(`${source.id} ${videoId}: ${videos.at(-1)!.tier}`);
  }
  sources.push({ id: source.id, name: source.name, publisher: source.publisher, kind: source.kind as ResearchSource['kind'], videos, limitations: source.limitations, tier: source.tier });
}

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify({ schema: 'tally-sources/1', input: inputFile, election: input.election, timezone: input.timezone, generatedAt: new Date().toISOString(), tools: await versions(), sources }, null, 1)}\n`);
console.log(`wrote ${out}`);
