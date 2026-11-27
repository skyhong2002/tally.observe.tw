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
