// Batch frame capture from public replays (HLS manifest resolved by yt-dlp, single frames by ffmpeg).
// Resumable: frames already captured successfully are skipped. Failures are recorded, never filled in.
// Usage:
//   node scripts/research/capture.ts --sources data/research/2022/sources.json --input config/sources-2022.json \
//     [--out scratch/research/2022] [--interval 60] [--only cec,ttv] [--offsets ttv:rXkRzKwTW5A:3879,3880] [--concurrency 4] [--dry-run]
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ResearchSource } from '../../src/capture-research.ts';
import { clockSeconds } from '../../src/capture-research.ts';
import { argMap, ffmpeg, readJson, readJsonl, retry, run, ytdlp, ytdlpArgs, type SourceInput } from './tools.ts';

export type CaptureRecord = {
  source: string; videoId: string; offsetSeconds: number; file: string; ok: boolean;
  capturedAt: string; sha256?: string; bytes?: number; format?: string; attempts: number; error?: string;
};

const { flags } = argMap(process.argv.slice(2));
const catalog = readJson<{ sources: (ResearchSource & { tier: string })[] }>(flags.get('sources') ?? 'data/research/2022/sources.json');
const input = readJson<SourceInput>(flags.get('input') ?? 'config/sources-2022.json');
const outDir = flags.get('out') ?? 'scratch/research/2022';
const interval = Number(flags.get('interval') ?? 60);
const concurrency = Number(flags.get('concurrency') ?? 4);
if (!Number.isSafeInteger(interval) || interval <= 0 || !Number.isSafeInteger(concurrency) || concurrency <= 0) {
  throw new Error('Capture interval and concurrency must be positive integers');
}
const only = flags.get('only')?.split(',');
const manifestFile = join(outDir, 'captures.jsonl');
mkdirSync(outDir, { recursive: true });

const done = new Set(readJsonl<CaptureRecord>(manifestFile).filter(r => r.ok && existsSync(r.file)).map(r => `${r.videoId}/${r.offsetSeconds}`));
type Job = { source: string; videoId: string; offset: number };
const jobs: Job[] = [];
const windowStart = clockSeconds(input.window.start);
const windowEnd = clockSeconds(input.window.end);

if (flags.has('offsets')) {
  for (const spec of flags.get('offsets')!.split(';')) {
    const [source, videoId, list] = spec.split(':');
    for (const offset of list.split(',').map(Number)) jobs.push({ source, videoId, offset });
  }
} else {
  for (const source of catalog.sources) {
    if (source.tier !== 'core' || (only && !only.includes(source.id))) continue;
    for (const video of source.videos) {
      if (video.tier === 'unavailable' || !video.durationSeconds) continue;
      let from = 0, to = video.durationSeconds - 2;
      if (video.releaseTimestamp) {
        // Metadata start is only used to skip obviously-out-of-window footage; frames keep their own clocks.
        const startClock = (video.releaseTimestamp + 8 * 3600) % 86400;
        from = Math.max(0, windowStart - startClock - 600);
        to = Math.min(to, windowEnd - startClock + 600);
      }
      for (let offset = Math.ceil(from / interval) * interval; offset <= to; offset += interval) jobs.push({ source: source.id, videoId: video.videoId, offset });
    }
  }
}
const pending = jobs.filter(job => !done.has(`${job.videoId}/${job.offset}`));
console.error(`jobs=${jobs.length} already=${jobs.length - pending.length} pending=${pending.length}`);
if (flags.has('dry-run')) process.exit(0);

const manifests = new Map<string, { url: string; format: string; at: number }>();
async function manifest(videoId: string, force = false) {
  const cached = manifests.get(videoId);
  if (cached && !force && Date.now() - cached.at < 2 * 3600_000) return cached;
  const { stdout } = await run(ytdlp, [...ytdlpArgs, '-g', '-f', 'bv*[protocol^=m3u8][height<=1080][vcodec^=avc1]/bv*[protocol^=m3u8][height<=1080]', '--print', 'format_id', `https://www.youtube.com/watch?v=${videoId}`], { timeoutMs: 180_000 });
  const [format, url] = stdout.trim().split('\n');
  const entry = { url, format, at: Date.now() };
  manifests.set(videoId, entry);
  return entry;
}

let completed = 0, failed = 0;
async function worker() {
  for (let job = pending.shift(); job; job = pending.shift()) {
    const dir = join(outDir, 'frames', job.source, job.videoId);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${String(job.offset).padStart(6, '0')}.jpg`);
    let attempts = 0;
    const record: CaptureRecord = { source: job.source, videoId: job.videoId, offsetSeconds: job.offset, file, ok: false, capturedAt: '', attempts: 0 };
    try {
      await retry(`${job.videoId}@${job.offset}`, 4, async attempt => {
        attempts = attempt;
        const stream = await manifest(job.videoId, attempt > 1);
        record.format = stream.format;
        record.capturedAt = new Date().toISOString();
        await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-ss', String(job.offset), '-i', stream.url, '-frames:v', '1', '-q:v', '3', '-y', file], { timeoutMs: 90_000 });
        if (!existsSync(file) || statSync(file).size < 1000) throw new Error('empty frame');
      }, () => {});
      const body = readFileSync(file);
      Object.assign(record, { ok: true, sha256: createHash('sha256').update(body).digest('hex'), bytes: body.length });
      completed++;
    } catch (error) {
      record.error = String((error as Error & { stderr?: string }).stderr || (error as Error).message).split('\n').filter(Boolean).pop()?.slice(0, 300);
      record.capturedAt ||= new Date().toISOString();
      failed++;
    }
    record.attempts = attempts;
    appendFileSync(manifestFile, `${JSON.stringify(record)}\n`);
    if ((completed + failed) % 50 === 0) console.error(`progress ok=${completed} failed=${failed} left=${pending.length}`);
  }
}
await Promise.all(Array.from({ length: concurrency }, worker));
console.error(`done ok=${completed} failed=${failed}`);
