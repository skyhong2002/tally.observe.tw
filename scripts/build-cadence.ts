import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { frameKey } from '../src/cadence.ts';
import type { CadenceData, CadenceFrame } from '../src/cadence.ts';
import type { Population } from '../src/capture-research.ts';
import type { Replay } from '../src/replay.ts';
import { readFrameCorpus } from './research/frame-corpus.ts';

export function buildCadence(replay: Replay): CadenceData {
  const root = 'data/research/2022';
  const population: Population = JSON.parse(readFileSync(join(root, 'population.json'), 'utf8'));
  const districts = new Map(population.races.map(race => [race.id,
    race.kind === 'mayor' && race.city === '臺北市' ? 'taipei-mayor'
      : [race.voteDate, race.kind, race.cityCode.replace('_', ''), race.areaCode].join('-')]));
  const indexed = new Map<string, CadenceFrame>();
  for (const frame of readFrameCorpus().frames.values()) {
    if (frame.flags.includes('capture-failed')) continue;
    const time = frame.flags.includes('clock-mismatch') ? undefined : frame.screenClock ?? frame.estimatedTime;
    const basis = !time ? 'undetermined' : !frame.screenClock ? 'estimated'
      : frame.screenClockBasis === 'reviewed' ? 'reviewed-clock' : 'ocr-clock';
    const reviewed = [];
    const proposed = [];
    for (const race of frame.races) {
      const district = districts.get(race.raceId);
      if (!district) continue;
      if (race.status === 'confirmed-panel') reviewed.push(district);
      if (race.status === 'panel-detected') proposed.push(district);
    }
    indexed.set(frame.id, {
      source: frame.source, video: frame.videoId, offset: frame.offsetSeconds, time, reviewed, proposed, basis,
    });
  }
  const sourceVideo = new Map(replay.sources.map(source => [source.id, source.videoId]));
  for (const entry of replay.observations) {
    const video = sourceVideo.get(entry.source);
    if (!video || entry.offsetSeconds === undefined || !entry.screenTime) continue;
    indexed.set(`${entry.source}/${video}/${entry.offsetSeconds}`, {
      source: entry.source, video, offset: entry.offsetSeconds, time: entry.screenTime, basis: 'reviewed-clock',
      reviewed: entry.status === 'observed' ? ['taipei-mayor'] : [], proposed: [],
    });
  }

  const images: string[] = [];
  const imageRoot = process.env.TALLY_FRAME_IMAGE_DIR ?? 'scratch/frame-images';
  const permitted = new Set([...indexed.values()].map(item => frameKey(item.video, item.offset)));
  for (const entry of replay.observations) {
    const video = sourceVideo.get(entry.source);
    if (video) for (const offset of Object.values(entry.voteOffsets ?? {})) permitted.add(frameKey(video, offset));
  }
  if (existsSync(imageRoot)) {
    for (const video of readdirSync(imageRoot, { withFileTypes: true })) {
      if (!video.isDirectory() || !/^[\w-]{11}$/.test(video.name)) continue;
      for (const file of readdirSync(join(imageRoot, video.name), { withFileTypes: true })) {
        const key = `${video.name}/${file.name}`;
        if (!file.isFile() || !permitted.has(key)) continue;
        mkdirSync(join('dist/frames', video.name), { recursive: true });
        copyFileSync(join(imageRoot, key), join('dist/frames', key));
        images.push(key);
      }
    }
  }
  return { version: 1, frames: [...indexed.values()], images };
}
