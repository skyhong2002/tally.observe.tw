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

export function channelBridges(groups: StackPoint[][], metric: StackMetric, fixedCandidates?: string[]) {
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

export function compareChannelStacks(channels: StackPoint[][][], metric: StackMetric, fixedCandidates?: string[]) {
  const samples = channels.map(groups => groups.flat()
    .filter(point => point.clockBasis !== 'capture')
    .sort((a, b) => a.second - b.second));
  const candidates = fixedCandidates ?? selectStackCandidates(samples.filter(points => points.length));

  const matches = samples.map(points => {
    const groups: StackPoint[][] = [];
    if (!candidates.length) return groups;
    let group: StackPoint[] = [];
    for (const point of points) {
      if (!has(point, candidates)) continue;
      const selected = point.bands.filter(band => candidates.includes(band.name));
      const total = selected.reduce((sum, band) => sum + band.votes, 0);
      if (metric === 'share' && total === 0) {
        group = [];
        continue;
      }
      const divisor = metric === 'share' ? total : 1;
      let sum = 0;
      const bands = selected.map(({ name, votes }) => {
        const lower = sum / divisor;
        sum += votes;
        return { name, votes, lower, upper: sum / divisor };
      });
      const previous = group.at(-1);
      if (!previous || point.second - previous.second > 420 || point.second === previous.second ||
        point.clockBasis !== previous.clockBasis) {
        group = [];
        groups.push(group);
      }
      group.push({ ...point, bands, total });
    }
    return groups;
  });
  return { matches, candidates };
}

function has(point: StackPoint, names: string[]) {
  return names.every(name => point.bands.some(band => band.name === name));
}

function selectStackCandidates(samples: StackPoint[][]) {
  const signatures = samples.map(points => new Map(points.map(point => {
    const names = point.bands.map(band => band.name);
    return [JSON.stringify(names), names];
  })));
  let cohorts = signatures[0] ?? new Map<string, string[]>();
  for (const other of signatures.slice(1)) {
    const common = new Map<string, string[]>();
    for (const names of cohorts.values()) for (const panel of other.values()) {
      const match = names.filter(name => panel.includes(name));
      if (match.length) common.set(JSON.stringify(match), match);
    }
    cohorts = common;
  }
  // Prefer a cohort that keeps more candidate readings in the least-covered channel.
  return [...cohorts.values()].map(names => ({
    names, coverage: names.length * Math.min(...samples.map(points => points.filter(point => has(point, names)).length)),
  })).sort((a, b) => b.coverage - a.coverage || b.names.length - a.names.length)[0]?.names ?? [];
}
