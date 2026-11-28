import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { taipeiTime } from '../../src/capture-research.ts';
import { isLiveFramePath } from '../../src/live-monitor.ts';
import type { FrameRace, Race } from '../../src/capture-research.ts';
import type { LiveReading, LiveSnapshot } from '../../src/live-monitor.ts';
import { readScreenClock } from './detect.ts';
import { detect2020, president2020, presidentNames } from './detect-live.ts';
import { recoverJsonLineTail, windowBounds } from './live.ts';
import type { LiveConfig, LiveEvent, LiveSource } from './live.ts';
import type { LiveRoster } from './live-population.ts';
import { OcrWorker } from './ocr-client.ts';
import { cliProxyGateway, readFrameWithLuna, visionModel, type VisionUsage } from './luna-vision.ts';
import { argMap, readJson, readJsonl, sleep } from './tools.ts';

type Analysis = { event: LiveEvent; panels: FrameRace[]; screenClock?: string; error?: string; responseId?: string; model?: string; usage?: VisionUsage; startedAt?: string; finishedAt?: string };

export function tailEvents(file: string) {
  let position = 0;
  return (): LiveEvent[] => {
    if (!existsSync(file)) return [];
    const fd = openSync(file, 'r');
    try {
      const length = fstatSync(fd).size;
      if (length < position) throw new Error('Capture log was truncated');
      const bytes = Buffer.alloc(Math.min(length - position, 1024 * 1024));
      const read = readSync(fd, bytes, 0, bytes.length, position);
      const boundary = bytes.lastIndexOf(10, read - 1);
      if (!read || boundary < 0) return [];
      position += boundary + 1;
      return bytes.subarray(0, boundary).toString('utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
    } finally {
      closeSync(fd);
    }
  };
}

export function deferOlderFrames(pending: LiveEvent[], before: string) {
  const newest = new Map<string, LiveEvent>();
  for (const event of pending) {
    if (event.at >= (newest.get(event.source)?.at ?? '')) newest.set(event.source, event);
  }
  const immediate = pending.filter(event => event.at >= before || newest.get(event.source) === event);
  return { immediate, deferred: pending.length - immediate.length };
}

// Keep the latest two observations because concurrent requests can finish out of order.
export function compareLiveReading(reading: LiveReading, newest?: LiveReading, previous?: LiveReading) {
  if (!newest || reading.capturedAt >= newest.capturedAt) {
    previous = newest;
    newest = reading;
  } else if (!previous || reading.capturedAt >= previous.capturedAt) {
    previous = reading;
  }
  const baseline = previous?.votes;
  const votes = newest.votes;
  const decreased = baseline && Object.keys(votes)
    .filter(name => Object.hasOwn(baseline, name) && votes[name] < baseline[name]);
  newest.decreased = decreased?.length ? decreased : undefined;
  return { newest, previous };
}

export function rehearsalReadingClock(
  config: Pick<LiveConfig, 'election' | 'window'>, replay: LiveSource['replay'], offset?: number, screenClock?: string,
) {
  if (screenClock) {
    const seconds = screenClock.length === 5 ? screenClock + ':00' : screenClock;
    return seconds >= config.window.start && seconds < config.window.end ? screenClock : undefined;
  }
  if (!replay?.alignedClock || offset === undefined || !Number.isFinite(offset) || offset < replay.startOffset) return undefined;
  const start = Date.parse(`${config.election}T${config.window.start}+08:00`);
  const end = Date.parse(`${config.election}T${config.window.end}+08:00`);
  const at = start + (offset - replay.startOffset + (replay.startDelaySeconds ?? 0)) * 1000;
  if (at >= start && at < end) return taipeiTime(Math.floor(at / 1000));
}

if (import.meta.main) {
  const { flags, positional } = argMap(process.argv.slice(2));
  const config = readJson<LiveConfig>(positional[0] ?? 'config/live-2026.json');
  const dir = flags.get('dir') ?? `scratch/live/${config.election}`;
  const replay = config.sources.every(source => source.replay);
  const rehearsal = replay && config.election === '2022-11-26';
  const races = rehearsal ? readJson<{ races: Race[] }>(flags.get('roster') ?? 'data/research/2022/rehearsal-roster.json').races
    : replay ? [] : readJson<LiveRoster>(flags.get('roster') ?? 'scratch/live/2026-roster.json').races;
  const legacy = replay && config.election === '2020-01-11';
  const gateway = legacy ? undefined : cliProxyGateway();
  const snapshotFile = flags.get('snapshot') ?? join(dir, 'latest.json');
  const journal = join(dir, legacy ? 'readings.jsonl' : 'readings-luna.jsonl');
  const window = windowBounds(config);
  const startAt = flags.get('start-at');
  const rehearsalStart = rehearsal && startAt ? Date.parse(startAt) : undefined;
  if (rehearsalStart !== undefined && !Number.isFinite(rehearsalStart)) throw new Error('Invalid rehearsal start');
  const deadline = flags.has('until-end') ? window.endMs + 60_000 : Infinity;
  const videoSources = config.sources.filter(source => source.kind !== 'website').length;
  const recognitionInterval = Number(config.recognitionIntervalSeconds ?? config.intervalSeconds);
  if (!Number.isSafeInteger(recognitionInterval) || recognitionInterval < config.intervalSeconds) {
    throw new Error('recognitionIntervalSeconds must be an integer at least intervalSeconds');
  }
  const workers = Number(flags.get('workers') ?? config.recognitionWorkers ?? (legacy ? 1 : Math.max(1, videoSources)));
  if (!Number.isSafeInteger(workers) || workers < 1 || workers > 32) throw new Error('Expected 1–32 recognition workers');

  const sources = new Map(config.sources.map(({ id, name }) => [id,
    { id, name, state: 'waiting', frames: 0, analyzed: 0, errors: 0 } as LiveSnapshot['sources'][number]]));
  const inputById = new Map(config.sources.map(source => [source.id, source]));
  const contests = replay && !rehearsal ? [{ id: president2020, label: '全國・總統', choices: presidentNames }]
    : races.map(race => ({ id: race.id, label: race.themeName, choices: race.candidates.map(candidate => candidate.name) }));
  const choicesByContest = new Map(contests.map(contest => [contest.id, contest.choices]));
  const latest = new Map<string, LiveReading>();
  const previous = new Map<string, LiveReading>();
  const samples = new Map<string, LiveReading>();
  const seen = new Set<string>();
  const follow = flags.has('follow');
  let pending: LiveEvent[] = [];
  let deferred = 0;
  let dirty = true;
  const active = new Map<number, Promise<void>>();
  const lastSubmittedAt = new Map<string, string>();
  const future: { result: Analysis; clock: string; releaseAt: number }[] = [];
  const analysisStats = { requests: 0, completed: 0, errors: 0, latencyMs: 0, latencySamples: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, usageSamples: 0 };

  function index(result: Analysis) {
    const { event, screenClock, error } = result;
    seen.add(event.file!);
    const source = sources.get(event.source);
    if (!source) return;
    source.analyzed++;
    lastSubmittedAt.set(event.source, event.at);
    if (error) source.errors++;
    if (result.startedAt) {
      analysisStats.requests++;
      if (result.finishedAt) {
        analysisStats.completed++;
        const latency = Date.parse(result.finishedAt) - Date.parse(result.startedAt);
        if (Number.isFinite(latency) && latency >= 0) {
          analysisStats.latencyMs += latency;
          analysisStats.latencySamples++;
        }
      }
      if (error) analysisStats.errors++;
      if (result.usage) {
        if (result.usage.inputTokens !== undefined) analysisStats.inputTokens += result.usage.inputTokens;
        if (result.usage.outputTokens !== undefined) analysisStats.outputTokens += result.usage.outputTokens;
        if (result.usage.totalTokens !== undefined) analysisStats.totalTokens += result.usage.totalTokens;
        analysisStats.usageSamples++;
      }
    }
    const clock = rehearsal ? rehearsalReadingClock(config, inputById.get(event.source)?.replay, event.offsetSeconds, screenClock) : undefined;
    if (rehearsal && !clock) return;
    if (clock && rehearsalStart !== undefined && result.panels.length) {
      const fullClock = clock.length === 5 ? clock + ':00' : clock;
      const releaseAt = rehearsalStart + Date.parse(`${config.election}T${fullClock}+08:00`) - window.startMs;
      if (releaseAt > Date.now()) {
        future.push({ result, clock, releaseAt });
        return;
      }
    }
    indexPanels(result, clock);
  }

  function indexPanels({ event, panels, screenClock }: Analysis, clock?: string) {
    for (const panel of panels) {
      if (panel.status !== 'panel-detected' || !panel.votes) continue;
      const key = `${event.source}/${panel.raceId}`;
      const framePath = relative(dir, event.file!);
      const reading: LiveReading = {
        raceId: panel.raceId, source: event.source, capturedAt: event.at, screenClock, videoId: event.videoId,
        replayClock: rehearsal && !screenClock ? clock : undefined, offsetSeconds: event.offsetSeconds, sha256: event.sha256, votes: panel.votes,
        framePath: isLiveFramePath(framePath) ? framePath : undefined,
      };
      const compared = compareLiveReading(reading, latest.get(key), previous.get(key));
      latest.set(key, compared.newest);
      if (compared.previous) previous.set(key, compared.previous);
      const complete = choicesByContest.get(panel.raceId)?.every(choice => Object.hasOwn(panel.votes!, choice));
      if (clock || (event.mode === 'live' && complete)) {
        const bucket = `${key}/${clock ? clock.slice(0, 4) : event.at.slice(0, 15)}`;
        if ((samples.get(bucket)?.capturedAt ?? '') <= event.at) samples.set(bucket, reading);
      }
    }
  }

  mkdirSync(dir, { recursive: true });
  mkdirSync(dirname(snapshotFile), { recursive: true });
  recoverJsonLineTail(journal);
  for (const result of readJsonl<Analysis>(journal)) index(result);
  const poll = tailEvents(join(dir, 'events.jsonl'));
  function updateCapture() {
    let records: LiveEvent[];
    while ((records = poll()).length) for (const event of records) {
      const source = sources.get(event.source);
      if (!source || (!replay && event.mode === 'replay-simulation')) continue;
      dirty = true;
      if (event.type === 'frame') {
        source.state = 'capturing';
        source.reason = undefined;
        source.lastCapture = event.at;
        source.frames++;
        if (event.file && !seen.has(event.file)) pending.push(event);
      } else if (event.type === 'snapshot' && event.httpStatus && event.httpStatus < 300) {
        source.state = 'capturing';
        source.reason = undefined;
        source.lastCapture = event.at;
      } else if (event.type === 'resolve') {
        source.state = 'connecting';
        source.reason = undefined;
      } else if (event.type === 'stop') source.state = 'stopped';
      else if (event.type === 'gap' && event.error) {
        source.state = 'gap';
        source.reason = event.error;
      }
    }
  }

  let lastSnapshotAt = 0;
  function writeSnapshot() {
    const observedIds = new Set([...latest.values()].map(reading => reading.raceId));
    const inputUsdPerMillion = 0.10;
    const outputUsdPerMillion = 0.50;
    const estimatedCostUsd = !legacy && analysisStats.usageSamples
      ? Number(((analysisStats.inputTokens / 1_000_000) * inputUsdPerMillion + (analysisStats.outputTokens / 1_000_000) * outputUsdPerMillion).toFixed(6))
      : undefined;
    const analysis = {
      model: legacy ? 'legacy-ocr' : visionModel,
      requests: analysisStats.requests,
      completed: analysisStats.completed,
      errors: analysisStats.errors,
      averageLatencyMs: analysisStats.latencySamples ? Math.round(analysisStats.latencyMs / analysisStats.latencySamples) : undefined,
      inputTokens: analysisStats.usageSamples ? analysisStats.inputTokens : undefined,
      outputTokens: analysisStats.usageSamples ? analysisStats.outputTokens : undefined,
      totalTokens: analysisStats.usageSamples ? analysisStats.totalTokens : undefined,
      inputUsdPerMillion,
      outputUsdPerMillion,
      estimatedCostUsd,
      costBasis: legacy ? '本機 OCR，沒有模型費用' : estimatedCostUsd === undefined
        ? 'CLIProxyAPI 尚未回傳 token usage，暫無法估算美元費用'
        : '依 OpenAI GPT-6 Luna Standard：input $0.10／1M、output $0.50／1M token 估算，非 CLIProxyAPI 帳單',
    };
    const value: LiveSnapshot = {
      election: config.election, recognizer: legacy ? 'legacy-ocr' : visionModel, mode: replay ? 'replay' : 'live', generatedAt: new Date().toISOString(),
      scheduledStart: !replay ? new Date(window.startMs).toISOString() : startAt,
      sources: [...sources.values()], contests: contests.filter(contest => observedIds.has(contest.id)), latest: [...latest.values()], samples: [...samples.values()], pending: pending.length + active.size, deferred, analysis,
    };
    const temporary = `${snapshotFile}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(value) + '\n');
    renameSync(temporary, snapshotFile);
    lastSnapshotAt = Date.now();
    dirty = false;
  }

  // Only the legacy 2020 evidence verification uses local OCR.
  if (legacy) process.env.TALLY_OCR_THREADS ??= '1';
  const pool = legacy ? Array.from({ length: workers }, () => new OcrWorker()) : [];
  let stopping = false;
  process.once('SIGTERM', () => { stopping = true; });
  process.once('SIGINT', () => { stopping = true; });
  async function analyze(event: LiveEvent, worker?: OcrWorker): Promise<Analysis> {
    try {
      const bytes = readFileSync(event.file!);
      if (event.sha256 && createHash('sha256').update(bytes).digest('hex') !== event.sha256) {
        return { event, panels: [], error: 'Frame hash mismatch' };
      }
      if (!worker) return { event, ...await readFrameWithLuna(bytes, gateway!, races) };
      const { boxes } = await worker.ocr(event.file!);
      const clock = readScreenClock(boxes).sort((a, b) => a.box.box[1] - b.box.box[1])[0]?.clock;
      const panels = await detect2020(event.source, boxes, event.file!, worker);
      return { event, panels, screenClock: clock };
    } catch (error) {
      if (!existsSync(event.file!)) return { event, panels: [], error: 'Frame file missing' };
      if (worker) await worker.info(); // A terminated worker fails the service so a supervised restart can retry.
      return { event, panels: [], error: String((error as Error).message) };
    }
  }

  let failure: unknown;
  function chooseRecognitionFrames() {
    const groups = new Map<string, LiveEvent[]>();
    for (const event of pending) (groups.get(event.source) ?? groups.set(event.source, []).get(event.source)!).push(event);
    const selected = new Set<LiveEvent>();
    const retained = new Set<LiveEvent>();
    for (const [sourceId, events] of groups) {
      events.sort((a, b) => a.at.localeCompare(b.at));
      const newest = events.at(-1)!;
      const last = lastSubmittedAt.get(sourceId);
      const ready = !last || sources.get(sourceId)?.state === 'stopped'
        || Date.parse(newest.at) - Date.parse(last) >= recognitionInterval * 1000;
      if (ready) selected.add(newest);
      else retained.add(newest);
      deferred += events.length - 1;
    }
    pending = [...retained, ...[...selected].sort((a, b) => a.at.localeCompare(b.at))];
  }

  function startAnalysis(event: LiveEvent, slot: number) {
    const startedAt = new Date().toISOString();
    const work = analyze(event, pool[slot]).then(result => {
      result.startedAt = startedAt;
      result.finishedAt = new Date().toISOString();
      appendFileSync(journal, JSON.stringify(result) + '\n');
      index(result);
    }).catch(error => {
      failure = error;
      stopping = true;
    }).finally(() => {
      active.delete(slot);
      dirty = true;
    });
    active.set(slot, work);
  }

  try {
    await Promise.all(pool.map(worker => worker.info()));
    while (!stopping) {
      updateCapture();
      const now = Date.now();
      for (let index = future.length - 1; index >= 0; index--) {
        if (future[index].releaseAt > now) continue;
        const [{ result, clock }] = future.splice(index, 1);
        indexPanels(result, clock);
        dirty = true;
      }
      if (follow && !legacy && pending.length > workers - active.size) {
        const cutoff = new Date(Date.now() - config.intervalSeconds * 1000).toISOString();
        const result = deferOlderFrames(pending, cutoff);
        pending = result.immediate;
        deferred += result.deferred;
      }
      if (!legacy && pending.length) chooseRecognitionFrames();
      for (let slot = 0; slot < workers && pending.length; slot++) {
        if (!active.has(slot)) startAnalysis(pending.shift()!, slot);
      }
      if (dirty || Date.now() - lastSnapshotAt >= 5000) writeSnapshot();
      if (!pending.length && !active.size && !future.length &&
          (!follow || Date.now() >= deadline || rehearsal && [...sources.values()].every(source => source.state === 'stopped'))) break;
      await sleep(200);
    }
    await Promise.all(active.values());
    if (failure) throw failure;
    if (dirty) writeSnapshot();
  } finally {
    for (const worker of pool) worker.close();
  }
}
