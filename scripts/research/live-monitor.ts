import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { isLiveFramePath } from '../../src/live-monitor.ts';
import type { FrameRace, Population } from '../../src/capture-research.ts';
import type { LiveReading, LiveSnapshot } from '../../src/live-monitor.ts';
import { detectOfficialCouncil, detectRaces, isOfficialCouncilSource, readScreenClock } from './detect.ts';
import { detect2020, detectLocal, makeLiveLexicon, president2020, presidentNames } from './detect-live.ts';
import { recoverJsonLineTail, windowBounds } from './live.ts';
import type { LiveConfig, LiveEvent } from './live.ts';
import type { LiveRoster } from './live-population.ts';
import { OcrWorker } from './ocr-client.ts';
import { argMap, readJson, readJsonl, sleep } from './tools.ts';

type Analysis = { event: LiveEvent; panels: FrameRace[]; screenClock?: string; error?: string };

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

if (import.meta.main) {
  const { flags, positional } = argMap(process.argv.slice(2));
  const config = readJson<LiveConfig>(positional[0] ?? 'config/live-2026.json');
  const dir = flags.get('dir') ?? `scratch/live/${config.election}`;
  const replay = config.sources.every(source => source.replay);
  const rehearsal = replay && config.election === '2022-11-26';
  const races = rehearsal ? readJson<Population>('data/research/2022/population.json').races
    .filter(race => race.kind === 'mayor' && race.city === '臺北市')
    : replay ? [] : readJson<LiveRoster>(flags.get('roster') ?? 'scratch/live/2026-roster.json').races;
  const rehearsalChoices = ['陳時中', '黃珊珊', '蔣萬安'];
  const snapshotFile = flags.get('snapshot') ?? join(dir, 'latest.json');
  const journal = join(dir, 'readings.jsonl');
  const window = windowBounds(config);
  const deadline = flags.has('until-end') ? window.endMs + 60_000 : Infinity;
  const workers = Number(flags.get('workers') ?? (replay ? 1 : 4));
  if (!Number.isSafeInteger(workers) || workers < 1 || workers > 12) throw new Error('Expected 1–12 OCR workers');

  const sources = new Map(config.sources.map(({ id, name }) => [id,
    { id, name, state: 'waiting', frames: 0, analyzed: 0, errors: 0 } as LiveSnapshot['sources'][number]]));
  const contests = replay && !rehearsal ? [{ id: president2020, label: '全國・總統', choices: presidentNames }]
    : races.map(race => ({ id: race.id, label: race.themeName, choices: rehearsal ? rehearsalChoices : race.candidates.map(candidate => candidate.name) }));
  const choicesByContest = new Map(contests.map(contest => [contest.id, contest.choices]));
  const latest = new Map<string, LiveReading>();
  const samples = new Map<string, LiveReading>();
  const seen = new Set<string>();
  const follow = flags.has('follow');
  let pending: LiveEvent[] = [];
  let deferred = 0;

  function index(result: Analysis) {
    const { event, panels, screenClock, error } = result;
    seen.add(event.file!);
    const source = sources.get(event.source);
    if (!source) return;
    source.analyzed++;
    if (error) source.errors++;
    for (const panel of panels) {
      if (panel.status !== 'panel-detected' || !panel.votes) continue;
      const key = `${event.source}/${panel.raceId}`;
      const previous = latest.get(key);
      const newest = !previous || event.at >= previous.capturedAt;
      const decreased = newest && previous ? Object.keys(panel.votes).filter(name => Object.hasOwn(previous.votes, name) && panel.votes![name] < previous.votes[name]) : undefined;
      const framePath = relative(dir, event.file!);
      const reading: LiveReading = {
        raceId: panel.raceId, source: event.source, capturedAt: event.at, screenClock, videoId: event.videoId,
        offsetSeconds: event.offsetSeconds, sha256: event.sha256, votes: panel.votes,
        framePath: isLiveFramePath(framePath) ? framePath : undefined, decreased: decreased?.length ? decreased : undefined,
      };
      if (newest) latest.set(key, reading);
      if ((event.mode === 'live' || rehearsal && screenClock) && choicesByContest.get(panel.raceId)?.every(choice => Object.hasOwn(panel.votes!, choice))) {
        const bucket = `${key}/${rehearsal ? screenClock!.slice(0, 4) : event.at.slice(0, 15)}`;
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
    const value: LiveSnapshot = {
      election: config.election, mode: replay ? 'replay' : 'live', generatedAt: new Date().toISOString(),
      scheduledStart: !replay ? new Date(window.startMs).toISOString() : undefined,
      sources: [...sources.values()], contests: contests.filter(contest => observedIds.has(contest.id)), latest: [...latest.values()], samples: [...samples.values()], pending: pending.length, deferred,
    };
    const temporary = `${snapshotFile}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(value) + '\n');
    renameSync(temporary, snapshotFile);
    lastSnapshotAt = Date.now();
  }

  // One persistent recognizer per worker. Decoders run in the separate capture process.
  process.env.TALLY_OCR_THREADS ??= '1';
  const pool = Array.from({ length: workers }, () => new OcrWorker());
  let stopping = false;
  process.once('SIGTERM', () => { stopping = true; });
  process.once('SIGINT', () => { stopping = true; });
  try {
    const lexicon = await makeLiveLexicon(pool[0], races);
    await Promise.all(pool.map(worker => worker.info()));
    do {
      updateCapture();
      if (follow && !replay && pending.length > workers) {
        const cutoff = new Date(Date.now() - config.intervalSeconds * 3000).toISOString();
        const result = deferOlderFrames(pending, cutoff);
        pending = result.immediate;
        deferred += result.deferred;
      }
      if (!pending.length) {
        writeSnapshot();
        if (!follow || Date.now() >= deadline || rehearsal && [...sources.values()].every(source => source.state === 'stopped')) break;
        await sleep(rehearsal ? 500 : 5000);
        continue;
      }

      const batch = pending.splice(0, workers);
      const analyzed = await Promise.all(batch.map(async (event, index): Promise<Analysis> => {
        const worker = pool[index];
        try {
          if (event.sha256 && createHash('sha256').update(readFileSync(event.file!)).digest('hex') !== event.sha256) {
            return { event, panels: [], error: 'Frame hash mismatch' };
          }
          const { boxes } = await worker.ocr(event.file!);
          const clocks = readScreenClock(boxes).sort((a, b) => a.box.box[1] - b.box.box[1]);
          const clock = (rehearsal ? clocks.find(item => /^16:[0-5]\d(?::[0-5]\d)?$/.test(item.clock)) : clocks[0])?.clock;
          const detect = isOfficialCouncilSource(event.source) ? detectOfficialCouncil : detectRaces;
          const panels = replay && !rehearsal ? await detect2020(event.source, boxes, event.file!, worker)
            : [...detect(boxes, lexicon.ordinary), ...detectLocal(boxes, lexicon.local, lexicon.norm)];
          if (rehearsal) {
            const reviewed = clock ? panels.filter(panel => panel.status === 'panel-detected' && panel.votes).map(panel => ({
              ...panel, votes: Object.fromEntries(Object.entries(panel.votes!).filter(([name, vote]) =>
                rehearsalChoices.includes(name) && vote >= 0 && vote <= 600_000)),
            })).filter(panel => Object.keys(panel.votes).length >= 2) : [];
            return { event, panels: reviewed, screenClock: clock };
          }
          return { event, panels: panels.filter(panel => panel.status === 'panel-detected'), screenClock: clock };
        } catch (error) {
          if (!existsSync(event.file!)) return { event, panels: [], error: 'Frame file missing' };
          await worker.info(); // A terminated worker fails the service so a supervised restart can retry.
          return { event, panels: [], error: String((error as Error).message) };
        }
      }));
      for (const result of analyzed) {
        appendFileSync(journal, JSON.stringify(result) + '\n');
        index(result);
      }
      if (!pending.length || !existsSync(snapshotFile)) writeSnapshot();
      else if (Date.now() - lastSnapshotAt > 5000) writeSnapshot();
    } while (!stopping);
  } finally {
    for (const worker of pool) worker.close();
  }
}
