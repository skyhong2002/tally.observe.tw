// Live (or replay-simulated) frame capture for election night.
// - One decoder per live source samples every N seconds of video. It reconnects on exit or stall and promotes a preferred feed when it goes live.
//   Gaps are logged while a source is unavailable.
// - capturedAt is our own clock (UTC ISO); taipeiTime is the same instant in Asia/Taipei. The on-screen clock
//   is read later by OCR and kept separately. Stream latency is NOT corrected and is unknown.
// - Website sources (kind "website") are fetched as raw snapshots on the same schedule, never mixed with video.
// - mode "replay-simulation" plays a past VOD forward in real time from a start offset; outputs are tagged so
//   they can never be mistaken for native live captures.
//
// Usage: node scripts/research/live.ts config/live-2026.json [--out scratch/live/2026] [--duration 600] [--only ttv,cec]
//        [--interval 30] [--simulate-drop 3]   (forces one reconnect after 3 frames per source, for testing)
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, fstatSync, ftruncateSync, mkdirSync, mkdtempSync,
  openSync, readFileSync, readSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { taipeiTime } from '../../src/capture-research.ts';
import { argMap, ffmpeg, readJson, run, sleep, ytdlp, ytdlpArgs } from './tools.ts';

export type LiveResolve =
  | { type: 'video'; videoId: string }
  | { type: 'channel-streams'; channelId: string; match: string }
  | { type: 'channel-live'; channelId: string };
export type LiveSource = {
  id: string; name: string; kind: 'official-stream' | 'tv-news-stream' | 'online-media-stream' | 'website';
  resolve?: LiveResolve[];            // video sources: tried in order at every (re)connect
  url?: string;                       // website sources
  replay?: { videoId: string; startOffset: number; continuous?: boolean; startDelaySeconds?: number; alignedClock?: boolean };
  note?: string;
  reference?: string;
};
export type LiveConfig = {
  schema: 'tally-live-config/1';
  websiteIntervalSeconds?: number;
  election: string; timezone: string; intervalSeconds: number; recognitionIntervalSeconds?: number; recognitionWorkers?: number;
  window: { start: string; end: string };   // Asia/Taipei wall clock; end may exceed 24:00
  sources: LiveSource[];
};
export type LiveEvent = {
  type: 'frame' | 'gap' | 'resolve' | 'snapshot' | 'stop';
  mode: 'live' | 'replay-simulation' | 'website';
  source: string; at: string; taipeiTime: string;
  videoId?: string; liveStatus?: string; offsetSeconds?: number; estimatedOffsetSeconds?: number; file?: string; sha256?: string; bytes?: number;
  httpStatus?: number; error?: string; attempt?: number; note?: string;
};

// The callers are the sole writers of their respective journals. Preserve a complete
// final record even if the process stopped before its newline, and drop a torn record.
export function recoverJsonLineTail(file: string) {
  const descriptor = openSync(file, 'a+');
  try {
    const size = fstatSync(descriptor).size;
    if (!size) return;
    const tail = Buffer.alloc(Math.min(size, 1024 * 1024));
    const offset = size - tail.length;
    const read = readSync(descriptor, tail, 0, tail.length, offset);
    if (tail[read - 1] === 10) return;
    const boundary = tail.lastIndexOf(10, read - 1);
    if (boundary < 0 && offset > 0) throw new Error(`JSONL tail exceeds 1 MiB: ${file}`);
    try {
      JSON.parse(tail.subarray(boundary + 1, read).toString('utf8'));
    } catch {
      ftruncateSync(descriptor, offset + boundary + 1);
      return;
    }
    writeSync(descriptor, '\n');
  } finally {
    closeSync(descriptor);
  }
}

type ResolvedStream = {
  videoId: string;
  manifest: string;
  liveStatus: string;
  releaseTimestamp?: number;
  optionIndex: number;
};

const now = () => new Date();
export function eventBase(source: string, mode: LiveEvent['mode'], at = now()) {
  return { source, mode, at: at.toISOString(), taipeiTime: taipeiTime(Math.floor(at.getTime() / 1000)) };
}

export async function resolveReplay(videoId: string) {
  const { stdout } = await run(ytdlp, ['--no-playlist', '--no-warnings', '-f',
    'bestvideo[height=720][ext=mp4]/best[height<=720]', '-g', `https://www.youtube.com/watch?v=${videoId}`]);
  const manifest = stdout.trim();
  if (!manifest.startsWith('https://') || manifest.includes('\n')) throw new Error('no usable replay video');
  return { videoId, manifest, liveStatus: 'archive', optionIndex: 0 };
}

export async function resolveStream(options: LiveResolve[], timeoutMs = 120_000, requireLive = false): Promise<ResolvedStream> {
  const errors: string[] = [];
  for (const [optionIndex, option] of options.entries()) {
    try {
      let url: string;
      if (option.type === 'video') url = `https://www.youtube.com/watch?v=${option.videoId}`;
      else if (option.type === 'channel-live') url = `https://www.youtube.com/channel/${option.channelId}/live`;
      else {
        const { stdout } = await run(ytdlp, [...ytdlpArgs, '--flat-playlist', '--playlist-end', '30', '--print', '%(id)s\t%(live_status)s\t%(title)s', `https://www.youtube.com/channel/${option.channelId}/streams`], { timeoutMs });
        const pattern = new RegExp(option.match);
        const hit = stdout.split('\n').map(line => line.split('\t')).find(([, status, title]) => status === 'is_live' && pattern.test(title ?? ''));
        if (!hit) throw new Error(`no live stream matching /${option.match}/`);
        url = `https://www.youtube.com/watch?v=${hit[0]}`;
      }
      const { stdout } = await run(ytdlp, [...ytdlpArgs, '-f', 'bv*[protocol^=m3u8][height<=1080]/b[protocol^=m3u8]', '--print', '%(id)s\t%(live_status)s\t%(release_timestamp)s', '-g', url], { timeoutMs });
      const [info, manifest] = stdout.trim().split('\n');
      const [videoId, liveStatus, release] = info.split('\t');
      if (requireLive && liveStatus !== 'is_live') throw new Error('broadcast not live');
      if (!manifest?.startsWith('https://')) throw new Error('no manifest');
      return { videoId, manifest, liveStatus, releaseTimestamp: Number(release) || undefined, optionIndex };
    } catch (error) {
      const detail = error as Error & { stderr?: string };
      const message = `${detail.message} ${detail.stderr ?? ''}`;
      const reason = /sign in to confirm|requires authentication/i.test(message) ? 'YouTube requires authentication'
        : /premiere|scheduled|not (?:yet )?started|upcoming/i.test(message) ? 'broadcast not started'
          : /broadcast not live/.test(message) ? 'broadcast not live' : 'no usable live manifest';
      errors.push(`${option.type}: ${reason}`);
    }
  }
  throw new Error(errors.length ? errors.join(' | ') : 'no resolve options configured');
}

export function windowBounds(config: LiveConfig, durationSeconds?: number): { startMs: number; endMs: number } {
  if (durationSeconds !== undefined) {
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new Error('Duration must be positive');
    const startMs = Date.now();
    return { startMs, endMs: startMs + durationSeconds * 1000 };
  }
  const [y, m, d] = config.election.split('-').map(Number);
  const at = (clock: string) => { const [h, mi, s = 0] = clock.split(':').map(Number); return Date.UTC(y, m - 1, d, h - 8, mi, s); };
  return { startMs: at(config.window.start), endMs: at(config.window.end) };
}

export async function captureFrame(input: string[], file: string, timeoutMs = 60_000) {
  try {
    await run(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', ...input, '-frames:v', '1', '-q:v', '3', '-y', file], { timeoutMs });
  } catch (error) {
    const failure = error as Error & { stderr?: string };
    const detail = failure.stderr?.split('\n')[0].replace(/https?:\/\/\S+/gi, '[stream]');
    throw new Error(detail || 'frame extraction failed');
  }
  return frameProof(file);
}

function frameProof(file: string) {
  if (!existsSync(file) || statSync(file).size < 1000) throw new Error('empty frame');
  const body = readFileSync(file);
  return { sha256: createHash('sha256').update(body).digest('hex'), bytes: body.length };
}

const activeDecoders = new Set<ChildProcess>();

export async function* streamFrames(input: string[], dir: string, interval: number, endMs: number) {
  const session = mkdtempSync(join(dir, 'stream-'));
  const selection = `select=isnan(prev_selected_t)+gte(t-prev_selected_t\\,${interval})`;
  const decoder = spawn(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-threads', '2', ...input,
    '-map', '0:v:0', '-an', '-filter_threads', '1', '-vf', selection, '-fps_mode', 'passthrough',
    '-threads', '1', '-q:v', '3', '-f', 'image2', '-atomic_writing', '1', join(session, '%08d.jpg')], {
    stdio: 'ignore',
  });
  activeDecoders.add(decoder);
  let stopped = false;
  const closed = new Promise<void>(resolve => decoder.once('close', () => { stopped = true; resolve(); }));
  decoder.once('error', () => { stopped = true; });

  let sequence = 1;
  let lastFrame = Date.now();
  const stallMs = Math.max(30_000, interval * 3000);
  try {
    while (Date.now() < endMs) {
      const file = join(session, `${String(sequence).padStart(8, '0')}.jpg`);
      if (existsSync(file)) {
        const at = new Date();
        const proof = frameProof(file);
        lastFrame = at.getTime();
        sequence++;
        yield { file, at, ...proof };
        continue;
      }
      if (stopped) throw new Error('live decoder stopped');
      if (Date.now() - lastFrame >= stallMs) throw new Error('live decoder stopped producing frames');
      await sleep(Math.min(200, Math.max(0, endMs - Date.now())));
    }
  } finally {
    if (!stopped) decoder.kill('SIGKILL');
    await closed;
    activeDecoders.delete(decoder);
  }
}

async function websiteBody(response: Response): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of response.body ?? []) {
    bytes += chunk.byteLength;
    if (bytes > 1024 * 1024) throw new Error('網站回應超過 1 MiB');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks, bytes);
}

type SourceOptions = {
  interval: number;
  startMs?: number;
  endMs: number;
  simulateDrop?: number;
  preferredProbeMs?: number;
  log: (event: LiveEvent) => void;
};

export async function runSource(source: LiveSource, config: LiveConfig, outDir: string, opts: SourceOptions) {
  const dir = join(outDir, 'frames', source.id);
  mkdirSync(dir, { recursive: true });
  const mode: LiveEvent['mode'] = source.kind === 'website' ? 'website' : source.replay ? 'replay-simulation' : 'live';
  let stream: ResolvedStream | undefined;
  let workingFallback: ResolvedStream | undefined;
  const resolveOptions = source.resolve ?? [];
  const preferredProbeMs = opts.preferredProbeMs ?? 60_000;
  let failures = 0, frames = 0, dropped = false, gapSince: string | undefined;
  let nextReplayOffset = source.replay?.startOffset ?? 0;
  const replayStart = opts.startMs !== undefined && source.replay
    ? opts.startMs + (source.replay.startDelaySeconds ?? 0) * 1000 : undefined;
  if (replayStart !== undefined && replayStart >= opts.endMs) {
    opts.log({ type: 'stop', ...eventBase(source.id, mode), note: 'recording starts after the replay window' });
    return;
  }
  while (Date.now() < opts.endMs) {
    const tick = Date.now();
    const at = new Date(tick);
    const stamp = at.toISOString().replace(/[:.]/g, '-');
    try {
      if (mode === 'website') {
        const response = await fetch(source.url!, {
          redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(8_000),
          headers: { 'User-Agent': 'tally.observe.tw research (+https://tally.observe.tw)' },
        });
        const body = await websiteBody(response);
        const file = join(dir, `${stamp}.body`);
        writeFileSync(file, body);
        opts.log({ type: 'snapshot', ...eventBase(source.id, mode, at), file, httpStatus: response.status, sha256: createHash('sha256').update(body).digest('hex'), bytes: body.length });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
      } else {
        if (!stream || (opts.simulateDrop && frames === opts.simulateDrop && !dropped)) {
          if (stream) { dropped = true; stream = undefined; throw new Error('simulated drop (test)'); }
          stream = mode === 'replay-simulation'
            ? await resolveReplay(source.replay!.videoId)
            : await resolveStream(resolveOptions, 20_000, true);
          opts.log({ type: 'resolve', ...eventBase(source.id, mode), videoId: stream.videoId, liveStatus: stream.liveStatus });
        }
        if (mode === 'live') {
          const current = stream;
          let preferred: ResolvedStream | undefined;
          let probing = false;
          let nextProbeAt = Date.now() + preferredProbeMs;
          const input = ['-live_start_index', '-2', '-i', current.manifest];
          for await (const { at: observed, ...proof } of streamFrames(input, dir, opts.interval, opts.endMs)) {
            if (gapSince) {
              opts.log({ type: 'gap', ...eventBase(source.id, mode, observed), note: `gap closed; started ${gapSince}` });
              gapSince = undefined;
            }
            failures = 0;
            workingFallback = undefined;
            frames++;
            opts.log({ type: 'frame', ...eventBase(source.id, mode, observed), ...proof,
              videoId: current.videoId, liveStatus: current.liveStatus,
              estimatedOffsetSeconds: current.releaseTimestamp ? Math.round(observed.getTime() / 1000 - current.releaseTimestamp) : undefined,
            });
            if (opts.simulateDrop && frames === opts.simulateDrop && !dropped) {
              dropped = true;
              throw new Error('simulated drop (test)');
            }
            if (preferred) {
              workingFallback = current;
              stream = preferred;
              opts.log({ type: 'resolve', ...eventBase(source.id, mode), videoId: stream.videoId, liveStatus: stream.liveStatus,
                note: `preferred stream replaced ${current.videoId}` });
              break;
            }
            if (current.optionIndex > 0 && !probing && Date.now() >= nextProbeAt && opts.endMs - Date.now() > preferredProbeMs) {
              probing = true;
              // Leave the current decoder running while the more preferred URLs are checked.
              void resolveStream(resolveOptions.slice(0, current.optionIndex), 15_000, true).then(next => {
                if (next.videoId === current.videoId) current.optionIndex = next.optionIndex;
                else preferred = next;
              }, () => {}).finally(() => {
                probing = false;
                nextProbeAt = Date.now() + preferredProbeMs;
              });
            }
          }
          if (stream !== current) continue;
          break;
        }
        if (source.replay?.continuous) {
          if (replayStart !== undefined) {
            if (Date.now() < replayStart) await sleep(replayStart - Date.now());
            const elapsed = Math.floor((Date.now() - replayStart) / (opts.interval * 1000)) * opts.interval;
            nextReplayOffset = Math.max(nextReplayOffset, source.replay.startOffset + elapsed);
          }
          const input = ['-re', '-ss', String(nextReplayOffset), '-i', stream.manifest];
          for await (const { at: observed, ...proof } of streamFrames(input, dir, opts.interval, opts.endMs)) {
            if (gapSince) {
              opts.log({ type: 'gap', ...eventBase(source.id, mode, observed), note: `gap closed; started ${gapSince}` });
              gapSince = undefined;
            }
            failures = 0;
            frames++;
            opts.log({ type: 'frame', ...eventBase(source.id, mode, observed), ...proof,
              videoId: stream.videoId, offsetSeconds: nextReplayOffset, liveStatus: stream.liveStatus });
            nextReplayOffset += opts.interval;
          }
          break;
        }
        if (Date.now() >= opts.endMs) break;
        const file = join(dir, `${stamp}.jpg`);
        const offset = nextReplayOffset;
        const input = ['-ss', String(offset), '-i', stream.manifest];
        const hash = await captureFrame(input, file);
        nextReplayOffset += opts.interval;
        frames++;
        if (gapSince) { opts.log({ type: 'gap', ...eventBase(source.id, mode, at), note: `gap closed; started ${gapSince}` }); gapSince = undefined; }
        opts.log({ type: 'frame', ...eventBase(source.id, mode), videoId: stream.videoId, liveStatus: stream.liveStatus, offsetSeconds: offset, file, ...hash });
      }
      failures = 0;
    } catch (error) {
      failures++;
      const failedAt = mode === 'live' ? now() : at;
      gapSince ??= failedAt.toISOString();
      // If a promotion never produced a frame, resume the known working feed once.
      // Otherwise resolve fresh metadata because a manifest may have expired.
      stream = workingFallback;
      workingFallback = undefined;
      opts.log({ type: 'gap', ...eventBase(source.id, mode, failedAt), attempt: failures, error: String((error as Error).message).split('\n')[0].replace(/https?:\/\/\S+/gi, '[stream]').slice(0, 300) });
      if (stream && Date.now() < opts.endMs) {
        opts.log({ type: 'resolve', ...eventBase(source.id, mode), videoId: stream.videoId, liveStatus: stream.liveStatus,
          note: 'resuming fallback after preferred stream failed' });
        continue;
      }
      await sleep(Math.max(0, Math.min(60_000, 5000 * 2 ** Math.min(failures - 1, 4), opts.endMs - Date.now())));
      continue;
    }
    const wait = (mode === 'website' ? config.websiteIntervalSeconds ?? opts.interval : opts.interval) * 1000 -
      (Date.now() - tick);
    if (wait > 0) await sleep(Math.min(wait, Math.max(0, opts.endMs - Date.now())));
  }
  opts.log({ type: 'stop', ...eventBase(source.id, mode), note: `frames=${frames}` });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      for (const decoder of activeDecoders) decoder.kill('SIGKILL');
      process.exit(signal === 'SIGINT' ? 130 : 143);
    });
  }
  const { flags, positional } = argMap(process.argv.slice(2));
  const config = readJson<LiveConfig>(positional[0] ?? 'config/live-2026.json');
  const outDir = flags.get('out') ?? `scratch/live/${config.election}`;
  const only = flags.get('only')?.split(',');
  mkdirSync(outDir, { recursive: true });
  const logFile = join(outDir, 'events.jsonl');
  recoverJsonLineTail(logFile);
  const log = (event: LiveEvent) => { appendFileSync(logFile, `${JSON.stringify(event)}\n`); if (event.type !== 'frame' && event.type !== 'snapshot') console.error(JSON.stringify(event)); };
  const window = windowBounds(config, flags.has('duration') ? Number(flags.get('duration')) : undefined);
  const scheduledStart = flags.has('start-at') ? Date.parse(flags.get('start-at')!) : undefined;
  if (scheduledStart !== undefined && (!flags.has('duration') || !Number.isFinite(scheduledStart) ||
      !config.sources.every(source => source.replay?.continuous))) {
    throw new Error('--start-at requires a timed continuous replay and a valid timestamp');
  }
  const startMs = scheduledStart ?? window.startMs;
  const endMs = startMs + (window.endMs - window.startMs);
  if (scheduledStart === undefined && Date.now() < startMs) { console.error(`waiting until window start ${new Date(startMs).toISOString()}`); await sleep(startMs - Date.now()); }
  const sources = config.sources.filter(s => !only || only.includes(s.id));
  if (!sources.length || (only && only.some(id => !sources.some(source => source.id === id)))) {
    throw new Error('No matching source or unknown --only source ID');
  }
  const interval = Number(flags.get('interval') ?? config.intervalSeconds);
  if (!Number.isSafeInteger(interval) || interval <= 0 ||
      (config.websiteIntervalSeconds !== undefined && (!Number.isSafeInteger(config.websiteIntervalSeconds) || config.websiteIntervalSeconds <= 0))) {
    throw new Error('Capture intervals must be positive integer seconds');
  }
  console.error(`capturing ${sources.length} source(s) every ${flags.get('interval') ?? config.intervalSeconds}s until ${new Date(endMs).toISOString()} -> ${logFile}`);
  await Promise.all(sources.map(source => runSource(source, config, outDir, { interval, endMs, startMs: scheduledStart, simulateDrop: flags.has('simulate-drop') ? Number(flags.get('simulate-drop')) : undefined, log })));
}
