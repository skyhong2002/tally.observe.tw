import type { Source } from './replay.ts';
import { reviewedTallySeries } from './research.ts';
import type { District, TallyPoint } from './research.ts';

type StackFrame = Omit<TallyPoint, 'count'>;
export type StackPoint = StackFrame & {
  bands: { name: string; votes: number; lower: number; upper: number }[];
  total: number;
};
export type StackMetric = 'votes' | 'share';

export function channelStacks(district: District | undefined, source: Source, metric: StackMetric) {
  const frames = new Map<string, { point: StackFrame; votes: Map<string, number> }>();
  for (const name of district?.candidates ?? district?.replay?.candidates ?? []) {
    for (const { count, ...point } of reviewedTallySeries(district, source, name).flat()) {
      // Keep distinct video offsets separate even when the screen clock only shows minutes.
      const key = JSON.stringify([point.href, point.clock]);
      const frame = frames.get(key) ?? { point, votes: new Map() };
      frame.votes.set(name, count);
      frames.set(key, frame);
    }
  }

  const groups: StackPoint[][] = [];
  const lastByPanel = new Map<string, StackPoint[]>();
  for (const frame of [...frames.values()].sort((a, b) => a.point.second - b.point.second)) {
    const entries = [...frame.votes.entries()];
    const total = entries.reduce((sum, [, count]) => sum + count, 0);
    const key = JSON.stringify([frame.point.clockBasis, entries.map(([name]) => name)]);
    if (metric === 'share' && total === 0) {
      lastByPanel.delete(key);
      continue;
    }
    let upper = 0;
    const bands = entries.map(([name, votes]) => {
      const lower = upper;
      upper += votes;
      return { name, votes, lower: metric === 'share' ? lower / total : lower, upper: metric === 'share' ? upper / total : upper };
    });
    const { point } = frame;
    let group = lastByPanel.get(key);
    const latest = group?.at(-1);
    if (!group || !latest || point.second - latest.second > 420 || point.second === latest.second) {
      group = [];
      groups.push(group);
      lastByPanel.set(key, group);
    }
    group.push({ ...point, bands, total });
  }
  return groups;
}

export function channelBridges(groups: StackPoint[][], metric: StackMetric) {
  const samples = groups.flatMap(group => group.map(point => ({ point, group })))
    .sort((a, b) => a.point.second - b.point.second);
  const byPanel = new Map<string, typeof samples[number]>();
  const bridges: { from: StackPoint; to: StackPoint; start: number; end: number; edge: boolean; common: boolean }[] = [];
  const clock = (point: StackPoint) => point.clockBasis === 'capture' ? 'capture' : 'screen';

  for (const [index, sample] of samples.entries()) {
    const { point, group } = sample;
    const names = point.bands.map(band => band.name);
    const key = JSON.stringify([clock(point), names]);
    const previous = byPanel.get(key);
    if (previous && previous.group !== group && previous.point.second < point.second) {
      for (const [band, current] of point.bands.entries()) {
        bridges.push({ from: previous.point, to: point, start: previous.point.bands[band].upper,
          end: current.upper, edge: band === names.length - 1, common: false });
      }
    }
    byPanel.set(key, sample);

    // When one page is a subset, compare only those same candidates in both snapshots.
    const adjacent = samples[index - 1]?.point;
    if (metric !== 'votes' || !adjacent || adjacent.second === point.second || clock(adjacent) !== clock(point) ||
      adjacent.bands.length === names.length) continue;
    const shared = adjacent.bands.filter(band => names.includes(band.name));
    if (shared.length !== Math.min(adjacent.bands.length, names.length)) continue;
    bridges.push({
      from: adjacent, to: point, start: shared.reduce((sum, band) => sum + band.votes, 0),
      end: point.bands.filter(band => shared.some(item => item.name === band.name)).reduce((sum, band) => sum + band.votes, 0),
      edge: true, common: true,
    });
  }
  return bridges;
}

export type StackPrecision = 'minute' | 'second';

export function alignChannelStacks(channels: StackPoint[][][], metric: StackMetric, precision: StackPrecision) {
  const matches: StackPoint[][][] = channels.map(() => []);
  if (channels.length < 2) return { matches, candidates: [] as string[] };
  const byTime = channels.map(groups => {
    const buckets = new Map<number, StackPoint[]>();
    for (const point of groups.flat().sort((a, b) => a.second - b.second)) {
      if (point.clockBasis === 'capture' || (precision === 'second' && point.clock.length !== 8)) continue;
      const second = precision === 'second' ? point.second : Math.floor(point.second / 60) * 60;
      const frames = buckets.get(second) ?? [];
      frames.push(point);
      buckets.set(second, frames);
    }
    return buckets;
  });

  type Choice = { names: string[]; frames: StackPoint[] };
  const windows: { second: number; choices: Choice[] }[] = [];
  const cohorts = new Map<string, string[]>();
  const contains = (names: string[], wanted: string[]) => wanted.every(name => names.includes(name));
  for (const second of [...byTime[0].keys()].sort((a, b) => a - b)) {
    let choices: Choice[] = [{ names: [], frames: [] }];
    for (const bucket of byTime) {
      const next = new Map<string, Choice>();
      for (const choice of choices) for (const frame of bucket.get(second) ?? []) {
        const bands = frame.bands.map(band => band.name);
        const names = choice.frames.length ? choice.names.filter(name => bands.includes(name)) : bands;
        const key = JSON.stringify(names);
        if (names.length && !next.has(key)) next.set(key, { names, frames: [...choice.frames, frame] });
      }
      choices = [...next.values()];
      if (!choices.length) break;
    }
    if (!choices.length) continue;
    windows.push({ second, choices });
    for (const { names } of choices) cohorts.set(JSON.stringify(names), names);
  }

  const comparable = (choice: Choice, names: string[]) => contains(choice.names, names) &&
    (metric === 'votes' || choice.frames.every(frame => frame.bands.some(band => names.includes(band.name) && band.votes > 0)));
  const score = (names: string[]) => windows.filter(window => window.choices.some(choice => comparable(choice, names))).length;
  const candidates = [...cohorts.values()].map(names => ({ names, coverage: score(names) }))
    .sort((a, b) => b.coverage - a.coverage || b.names.length - a.names.length).find(cohort => cohort.coverage > 0)?.names ?? [];

  const runs: StackPoint[][] = channels.map(() => []);
  let previous: number | undefined;
  for (const { second, choices } of windows) {
    const choice = choices.find(option => comparable(option, candidates));
    if (!choice) continue;
    const newGroup = previous === undefined || second - previous > 420;
    choice.frames.forEach((frame, index) => {
      const selected = frame.bands.filter(band => candidates.includes(band.name));
      const total = selected.reduce((sum, band) => sum + band.votes, 0);
      const divisor = metric === 'share' ? total : 1;
      let sum = 0;
      const bands = selected.map(({ name, votes }) => {
        const lower = sum / divisor;
        sum += votes;
        return { name, votes, lower, upper: sum / divisor };
      });
      if (newGroup) {
        runs[index] = [];
        matches[index].push(runs[index]);
      }
      runs[index].push({ ...frame, second, bands, total });
    });
    previous = second;
  }
  return { matches, candidates };
}
