// Sample a contiguous archive window with one decoder per video. The manifest uses decoded
// presentation times, so a missing HLS segment cannot silently shift the offsets of later stills.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ResearchSource } from '../../src/capture-research.ts';
import type { CaptureRecord } from './capture.ts';
import { argMap, ffmpeg, readJson, readJsonl, retry, run, ytdlp, ytdlpArgs } from './tools.ts';

const { flags, positional } = argMap(process.argv.slice(2));
const [output, ...catalogs] = positional;
const seconds = Number(flags.get('seconds') ?? 1800);
const interval = Number(flags.get('interval') ?? 5);
const concurrency = Number(flags.get('concurrency') ?? 6);
if (!output || !catalogs.length || [seconds, interval, concurrency].some(n => !Number.isSafeInteger(n) || n < 1)) {
  throw new Error('Usage: capture-sequence.ts OUTPUT CATALOG... [--seconds 1800 --interval 5 --concurrency 6]');
}
const only = flags.get('only')?.split(',');
const vaapi = flags.get('vaapi');
mkdirSync(output, { recursive: true });
const manifest = join(output, 'captures.jsonl');
const done = new Map<string, Set<number>>();
for (const record of readJsonl<CaptureRecord>(manifest)) {
  if (!record.ok || !existsSync(record.file)) continue;
  const keys = done.get(record.videoId) ?? new Set();
  keys.add(record.offsetSeconds);
  done.set(record.videoId, keys);
}
const sources = catalogs.flatMap(path => readJson<{ sources: ResearchSource[] }>(path).sources);
const anchor = Date.parse(flags.get('center') ?? '2022-11-26T18:00:00+08:00') / 1000;
if (!Number.isFinite(anchor)) throw new Error('--center must be an ISO date and time');
const jobs = sources.filter(source => !only || only.includes(source.id)).flatMap(source => source.videos.map(video => ({ source, video })));
let incomplete = 0;

async function capture() {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    const { source, video } = job;
    const center = video.releaseTimestamp ? anchor - video.releaseTimestamp : source.id === 'ctv' ? 3750 : 600;
    const start = Math.max(0, Math.min(video.durationSeconds - seconds, center - Math.floor(seconds / 2)));
    const length = Math.min(seconds, video.durationSeconds - start);
    if (length <= 0 || video.tier === 'unavailable') continue;
    const existing = done.get(video.videoId) ?? new Set<number>();
    const expected = Math.ceil(length / interval);
    let available = [...existing].filter(offset => offset >= start && offset < start + length).length;
    if (available >= Math.max(1, expected - 1)) continue;

    const out = join(output, 'frames', source.id, video.videoId);
    mkdirSync(out, { recursive: true });
    const temporary = mkdtempSync(join(out, '.decode-'));
    try {
      const { stderr, attempt, decodedDirectory } = await retry(video.videoId, 2, async attempt => {
        const { stdout } = await run(ytdlp, [...ytdlpArgs, '-g', '-f',
          'bv*[protocol^=m3u8][height<=720][vcodec^=avc1]/bv*[protocol^=m3u8][height<=720]', video.url], { timeoutMs: 60_000 });
        const decodedDirectory = join(temporary, String(attempt));
        mkdirSync(decodedDirectory);
        const hardware = vaapi && attempt === 1;
        const codec = hardware ? ['-hwaccel', 'vaapi', '-hwaccel_device', vaapi, '-hwaccel_output_format', 'vaapi'] : [];
        const load = hardware ? ',hwdownload,format=nv12' : '';
        const filter = `select=isnan(prev_selected_t)+gte(t-prev_selected_t\\,${interval - 0.001})${load},showinfo`;
        const decoded = await run(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'info', '-threads', '2', ...codec, '-ss', String(start),
          '-i', stdout.trim(), '-map', '0:v:0', '-an', '-t', String(length), '-filter_threads', '1', '-vf', filter,
          '-fps_mode', 'passthrough', '-threads', '1', '-q:v', '3', '-f', 'image2', '-start_number', '0',
          '-y', join(decodedDirectory, '%05d.jpg')], { timeoutMs: Math.max(120_000, length * 500) });
        return { stderr: decoded.stderr, attempt, decodedDirectory };
      }, () => {});
      for (const match of stderr.matchAll(/\bn:\s*(\d+)\s+pts:\s*-?\d+\s+pts_time:\s*(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)\s+/g)) {
        const elapsed = Number(match[2]);
        const offsetSeconds = start + Math.round(elapsed);
        if (elapsed < 0 || elapsed >= length || existing.has(offsetSeconds)) continue;
        const image = join(decodedDirectory, match[1].padStart(5, '0') + '.jpg');
        if (!existsSync(image)) continue;
        const body = readFileSync(image);
        const capturedAt = statSync(image).mtime.toISOString();
        if (body.length < 1000) continue;
        const file = join(out, offsetSeconds + '.jpg');
        renameSync(image, file);
        const row: CaptureRecord = {
          source: source.id, videoId: video.videoId, offsetSeconds, file, ok: true, capturedAt,
          bytes: body.length, sha256: createHash('sha256').update(body).digest('hex'), attempts: attempt,
        };
        appendFileSync(manifest, JSON.stringify(row) + '\n');
        existing.add(offsetSeconds);
        available++;
      }
      if (available < Math.max(1, expected - 2)) incomplete++;
      console.log(`${source.id}/${video.videoId} ${available}/${expected} stills`);
    } catch {
      incomplete++;
      console.error(`${source.id}/${video.videoId} capture failed`);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  }
}

await Promise.all(Array.from({ length: concurrency }, capture));
if (incomplete) console.error(`${incomplete} window(s) shorter than expected; inspect each source before reporting its coverage.`);
