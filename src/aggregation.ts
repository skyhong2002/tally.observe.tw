import type { Reading } from './tally.ts';

export type AggregationFrame = {
  id: string;
  source: string;
  capturedAt: string;
  imagePath?: string;
  reading: Reading | null;
  confidence?: number;
};

export type SourceWeight = { id: string; weight?: number };

export type AlignmentGroup = {
  id: string;
  contest: string;
  at: string;
  frames: AggregationFrame[];
};

export type CandidateAggregate = {
  id: string;
  votes: number;
  sources: number;
  spread: number;
  probability: number;
};

export type ContestAggregate = {
  contest: string;
  at: string;
  sourceCount: number;
  frameCount: number;
  candidates: CandidateAggregate[];
};

export type ConvergencePoint = { at: string; leader: string; leaderShare: number; sourceCount: number };

export type SamplingPolicy = {
  baseSeconds: number;
  convergedSeconds: number;
  maxSeconds: number;
  stableRuns: number;
  shareDelta: number;
  minimumSources: number;
};

export type SamplingDecision = {
  intervalSeconds: number;
  converged: boolean;
  stableRuns: number;
  reason: 'insufficient-evidence' | 'moving' | 'converged';
};

export type AggregationSnapshot = {
  version: 1;
  generatedAt: string | null;
  frameCount: number;
  sourceCount: number;
  aggregates: ContestAggregate[];
  sources?: AggregationSourceStatus[];
  sampling: SamplingDecision;
  openFindingCount: number;
  correctionCount: number;
  status?: 'preparation' | 'collecting' | 'archive';
  note?: string;
};

export type AggregationSourceStatus = {
  id: string;
  label: string;
  frameCount: number;
  readingCount: number;
  latestCapturedAt: string | null;
};

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function epoch(value: string) {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) throw new Error(`Invalid observation time: ${value}`);
  return parsed;
}

function frameKey(frame: AggregationFrame, toleranceSeconds: number) {
  if (!frame.reading) return;
  const bucket = Math.round(epoch(frame.capturedAt) / 1000 / toleranceSeconds);
  return `${frame.reading.contest}:${bucket}`;
}

export function alignFrames(frames: AggregationFrame[], toleranceSeconds = 90): AlignmentGroup[] {
  if (!Number.isSafeInteger(toleranceSeconds) || toleranceSeconds < 1) throw new Error('Invalid alignment tolerance');
  const groups = new Map<string, AlignmentGroup>();
  for (const frame of frames) {
    const key = frameKey(frame, toleranceSeconds);
    if (!key) continue;
    const group = groups.get(key) ?? {
      id: `aligned-${key}`,
      contest: frame.reading!.contest,
      at: frame.capturedAt,
      frames: [],
    };
    if (!group.frames.some(existing => existing.source === frame.source)) group.frames.push(frame);
    if (frame.capturedAt < group.at) group.at = frame.capturedAt;
    groups.set(key, group);
  }
  return [...groups.values()].sort((left, right) => left.at.localeCompare(right.at));
}

function sourceWeight(source: string, weights: SourceWeight[]) {
  return Math.max(0, weights.find(item => item.id === source)?.weight ?? 1);
}

export function forecastWinProbability(votes: number, runnerUp: number, sourceCount: number, spread: number) {
  const total = Math.max(1, votes + runnerUp);
  const scale = Math.max(25, total * 0.05 + spread * 0.5);
  const marginProbability = 1 / (1 + Math.exp(-(votes - runnerUp) / scale));
  const evidenceFactor = 1 - Math.exp(-Math.max(0, sourceCount) / 2);
  return clamp(0.5 + (marginProbability - 0.5) * evidenceFactor, 0.01, 0.99);
}

export function aggregateGroup(group: AlignmentGroup, weights: SourceWeight[] = []): ContestAggregate {
  const candidateIds = [...new Set(group.frames.flatMap(frame => Object.keys(frame.reading?.votes ?? {})))];
  const candidates = candidateIds.map(id => {
    const observations = group.frames.flatMap(frame => {
      const votes = frame.reading?.votes[id];
      if (votes === undefined) return [];
      return [{ votes, weight: sourceWeight(frame.source, weights) * clamp(frame.confidence ?? 1, 0, 1), source: frame.source }];
    }).filter(observation => observation.weight > 0);
    const totalWeight = observations.reduce((sum, observation) => sum + observation.weight, 0);
    const votes = totalWeight ? observations.reduce((sum, observation) => sum + observation.votes * observation.weight, 0) / totalWeight : 0;
    const values = observations.map(observation => observation.votes);
    const spread = values.length ? Math.max(...values) - Math.min(...values) : 0;
    return { id, votes, sources: new Set(observations.map(observation => observation.source)).size, spread };
  }).sort((left, right) => right.votes - left.votes || left.id.localeCompare(right.id));
  const runnerUp = candidates[1]?.votes ?? 0;
  return {
    contest: group.contest,
    at: group.at,
    sourceCount: group.frames.length,
    frameCount: group.frames.length,
    candidates: candidates.map(candidate => ({
      ...candidate,
      probability: forecastWinProbability(candidate.votes, runnerUp, candidate.sources, candidate.spread),
    })),
  };
}

export function aggregateFrames(frames: AggregationFrame[], weights: SourceWeight[] = [], toleranceSeconds = 90) {
  return alignFrames(frames, toleranceSeconds).map(group => aggregateGroup(group, weights));
}

/** Summarize source health without hiding frames that failed recognition. */
export function summarizeSources(frames: AggregationFrame[], labels: Record<string, string> = {}) {
  const summaries = new Map<string, AggregationSourceStatus>();
  for (const frame of frames) {
    const current = summaries.get(frame.source) ?? {
      id: frame.source,
      label: labels[frame.source] ?? frame.source,
      frameCount: 0,
      readingCount: 0,
      latestCapturedAt: null,
    };
    current.frameCount += 1;
    if (frame.reading) current.readingCount += 1;
    if (current.latestCapturedAt === null || frame.capturedAt > current.latestCapturedAt) current.latestCapturedAt = frame.capturedAt;
    summaries.set(frame.source, current);
  }
  return [...summaries.values()].sort((left, right) => left.label.localeCompare(right.label));
}

export function samplingDecision(history: ConvergencePoint[], policy: SamplingPolicy): SamplingDecision {
  if (!Number.isSafeInteger(policy.baseSeconds) || !Number.isSafeInteger(policy.convergedSeconds) ||
      !Number.isSafeInteger(policy.maxSeconds) || policy.baseSeconds < 1 || policy.convergedSeconds < policy.baseSeconds ||
      policy.maxSeconds < policy.convergedSeconds || policy.stableRuns < 1 || policy.shareDelta < 0 || policy.minimumSources < 1) {
    throw new Error('Invalid sampling policy');
  }
  if (!history.length) return { intervalSeconds: policy.baseSeconds, converged: false, stableRuns: 0, reason: 'insufficient-evidence' };
  const latest = history.at(-1)!;
  if (latest.sourceCount < policy.minimumSources) {
    return { intervalSeconds: policy.baseSeconds, converged: false, stableRuns: 0, reason: 'insufficient-evidence' };
  }
  let stableRuns = 1;
  for (let index = history.length - 1; index > 0; index -= 1) {
    const current = history[index];
    const previous = history[index - 1];
    if (current.leader !== previous.leader || Math.abs(current.leaderShare - previous.leaderShare) > policy.shareDelta) break;
    stableRuns += 1;
  }
  if (stableRuns < policy.stableRuns) return { intervalSeconds: policy.baseSeconds, converged: false, stableRuns, reason: 'moving' };
  const steps = stableRuns - policy.stableRuns + 1;
  return {
    intervalSeconds: Math.min(policy.maxSeconds, policy.convergedSeconds * 2 ** Math.max(0, steps - 1)),
    converged: true,
    stableRuns,
    reason: 'converged',
  };
}

export function convergenceHistory(aggregates: ContestAggregate[], minimumSources = 2): ConvergencePoint[] {
  const byContest = new Map<string, ContestAggregate[]>();
  for (const aggregate of aggregates) byContest.set(aggregate.contest, [...(byContest.get(aggregate.contest) ?? []), aggregate]);
  const points: ConvergencePoint[] = [];
  for (const series of byContest.values()) for (const aggregate of series.sort((left, right) => left.at.localeCompare(right.at))) {
    if (aggregate.sourceCount < minimumSources || !aggregate.candidates.length) continue;
    const total = aggregate.candidates.reduce((sum, candidate) => sum + candidate.votes, 0);
    const leader = aggregate.candidates[0];
    points.push({ at: aggregate.at, leader: leader.id, leaderShare: total ? leader.votes / total : 0, sourceCount: aggregate.sourceCount });
  }
  return points.sort((left, right) => left.at.localeCompare(right.at));
}
