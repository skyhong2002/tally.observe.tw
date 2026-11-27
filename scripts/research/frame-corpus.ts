import { existsSync, readFileSync } from 'node:fs';
import type { Frame } from '../../src/capture-research.ts';

export function readFrameCorpus() {
  const root = 'data/research/2022';
  const read = (file: string): Frame[] => {
    const path = `${root}/${file}`;
    return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as { frames: Frame[] }).frames : [];
  };

  const expansion = read('expansion.json');
  const dense = read('five-second.json');
  const additional = read('additional-feeds.json');
  const sequences = read('five-second-sequences.json');
  const aligned = read('aligned-panels.json');
  const reviewed = read('more-reviewed-panels.json');
  const extraChannels = read('extra-channel-panels.json');
  const tenMinute = read('ten-minute-panels.json');
  const supplements = [...expansion, ...dense, ...additional, ...sequences, ...aligned, ...reviewed, ...extraChannels, ...tenMinute];
  const frames = new Map(read('frames.json').map(frame => [frame.id, frame]));
  for (const frame of supplements) {
    const prior = frames.get(frame.id);
    if (!prior || prior.flags.includes('capture-failed')) {
      frames.set(frame.id, frame);
      continue;
    }

    // Overlapping samples can carry a new review of the same screenshot.
    const confirmed = frame.races.filter(race => race.status === 'confirmed-panel');
    if (confirmed.length) {
      const races = new Map(prior.races.map(race => [race.raceId, race]));
      for (const race of confirmed) races.set(race.raceId, race);
      const timing = frame.screenClockBasis === 'reviewed' ? frame : prior;
      frames.set(frame.id, { ...timing, races: [...races.values()] });
    }
  }
  for (const frame of read('coverage-sweep.json')) {
    if (!frames.has(frame.id) || frames.get(frame.id)?.flags.includes('capture-failed')) frames.set(frame.id, frame);
  }
  return { frames, expansionIds: new Set(supplements.map(frame => frame.id)), denseCount: dense.length, sequenceCount: sequences.length };
}
