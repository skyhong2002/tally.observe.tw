import type { Reading } from './tally.ts';

export type AggregationFrame = {
  id: string;
  source: string;
  capturedAt: string;
  /** Optional publisher/display time. Alignment always prefers this clock. */
  observedAt?: string;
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
  toleranceSeconds: number;
};

export type ConsistencyFinding = {
  kind: 'source-disagreement' | 'partial-candidate-set' | 'duplicate-source';
  severity: 'info' | 'warning';
  message: string;
};

export type ConsistencySummary = {
  agreement: number;
  maxSpreadRatio: number;
  completeCandidateSets: boolean;
  findings: ConsistencyFinding[];
};

export type CandidateAggregate = {
  id: string;
  votes: number;
  sources: number;
  sourceIds?: string[];
  coverage?: number;
  min?: number;
  max?: number;
  median?: number;
  spread: number;
  probability: number;
};

export type ContestAggregate = {
  contest: string;
  at: string;
  sourceCount: number;
  frameCount: number;
  candidates: CandidateAggregate[];
  consistency?: ConsistencySummary;
  probabilityMethod?: string;
};

export type ConvergencePoint = {
  at: string;
  leader: string;
  leaderShare: number;
  sourceCount: number;
  /** Largest cross-source spread relative to the mean, from assessConsistency. */
  spreadRatio?: number;
  /** Lowest source coverage among the leader and runner-up. */
  coverage?: number;
};

export type SamplingPolicy = {
  baseSeconds: number;
  convergedSeconds: number;
  maxSeconds: number;
  stableRuns: number;
  shareDelta: number;
  minimumSources: number;
  /** Maximum allowed spread as a fraction of the observed contest total. */
  maxSpreadRatio?: number;
  /** Minimum source coverage required for every convergence point. */
  minimumCoverage?: number;
};

export type SamplingDecision = {
  intervalSeconds: number;
  converged: boolean;
  stableRuns: number;
  reason: 'insufficient-evidence' | 'moving' | 'inconsistent' | 'converged';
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
  method?: AggregationMethod;
  status?: 'preparation' | 'collecting' | 'archive';
  note?: string;
};

export type AggregationMethod = {
  alignmentToleranceSeconds: number;
  weighting: 'source-weight-confidence';
  probability: 'logistic-margin-v2';
  convergence: {
    stableRuns: number;
    shareDelta: number;
    minimumSources: number;
    maxSpreadRatio: number;
    minimumCoverage: number;
  };
};

export type AggregationSourceStatus = {
  id: string;
  label: string;
  frameCount: number;
  readingCount: number;
  latestCapturedAt: string | null;
  state?: 'planned' | 'collecting' | 'ready' | 'error';
  note?: string;
};

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function epoch(value: string) {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) throw new Error(`Invalid observation time: ${value}`);
  return parsed;
}

function frameTime(frame: AggregationFrame) {
  return frame.observedAt ?? frame.capturedAt;
}

export function alignFrames(frames: AggregationFrame[], toleranceSeconds = 90): AlignmentGroup[] {
  if (!Number.isSafeInteger(toleranceSeconds) || toleranceSeconds < 1) throw new Error('Invalid alignment tolerance');
  const groups: AlignmentGroup[] = [];
  const ordered = frames.filter(frame => frame.reading).sort((left, right) => frameTime(left).localeCompare(frameTime(right)));
  for (const frame of ordered) {
    const time = epoch(frameTime(frame));
    const candidates = groups
      .filter(group => group.contest === frame.reading!.contest && !group.frames.some(existing => existing.source === frame.source))
      .map(group => ({ group, distance: Math.abs(time - epoch(group.at)) }))
      .filter(candidate => candidate.distance <= toleranceSeconds * 1000)
      .sort((left, right) => left.distance - right.distance);
    const group = candidates[0]?.group;
    if (group) {
      group.frames.push(frame);
      if (frameTime(frame) < group.at) group.at = frameTime(frame);
    } else {
      groups.push({
        id: `aligned-${frame.reading!.contest}-${frame.id}`,
        contest: frame.reading!.contest,
        at: frameTime(frame),
        frames: [frame],
        toleranceSeconds,
      });
    }
  }
  return groups.sort((left, right) => left.at.localeCompare(right.at));
}

function sourceWeight(source: string, weights: SourceWeight[]) {
  return Math.max(0, weights.find(item => item.id === source)?.weight ?? 1);
}

export function estimateWinProbability(votes: number, runnerUp: number, sourceCount: number, spread: number, coverage = 1) {
  const total = Math.max(1, votes + runnerUp);
  const margin = votes - runnerUp;
  // A transparent observation estimate: the margin is softened by vote scale and
  // cross-source disagreement, then shrunk toward 50% when evidence is sparse.
  const uncertainty = Math.max(25, Math.sqrt(total) * 4 + spread * 0.75);
  const marginProbability = 1 / (1 + Math.exp(-margin / uncertainty));
  const agreement = 1 - Math.min(0.75, spread / total);
  const evidenceFactor = (1 - Math.exp(-Math.max(0, sourceCount) / 2)) * clamp(coverage, 0, 1) * agreement;
  return clamp(0.5 + (marginProbability - 0.5) * evidenceFactor, 0.01, 0.99);
}

export function forecastWinProbability(votes: number, runnerUp: number, sourceCount: number, spread: number, coverage = 1) {
  return estimateWinProbability(votes, runnerUp, sourceCount, spread, coverage);
}

function median(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function assessConsistency(group: AlignmentGroup, candidateIds: string[]): ConsistencySummary {
  const findings: ConsistencyFinding[] = [];
  const sourceCount = new Set(group.frames.map(frame => frame.source)).size;
  if (sourceCount !== group.frames.length) findings.push({ kind: 'duplicate-source', severity: 'warning', message: '同一對齊組含有重複來源，重複觀測不會增加證據權重' });
  const completeCandidateSets = group.frames.every(frame => candidateIds.every(id => frame.reading && Object.hasOwn(frame.reading.votes, id)));
  if (!completeCandidateSets) findings.push({ kind: 'partial-candidate-set', severity: 'info', message: '部分來源沒有顯示全部候選人，只納入實際讀到的票數' });
  let maxSpreadRatio = 0;
  for (const id of candidateIds) {
    const values = group.frames.map(frame => frame.reading?.votes[id]).filter((value): value is number => value !== undefined);
    if (values.length < 2) continue;
    const spread = Math.max(...values) - Math.min(...values);
    const ratio = spread / Math.max(1, values.reduce((sum, value) => sum + value, 0) / values.length);
    maxSpreadRatio = Math.max(maxSpreadRatio, ratio);
  }
  if (maxSpreadRatio > 0.15) findings.push({ kind: 'source-disagreement', severity: 'warning', message: `來源最大分歧約 ${(maxSpreadRatio * 100).toFixed(1)}%` });
  return { agreement: clamp(1 - maxSpreadRatio, 0, 1), maxSpreadRatio, completeCandidateSets, findings };
}

export function aggregateGroup(group: AlignmentGroup, weights: SourceWeight[] = []): ContestAggregate {
  const candidateIds = [...new Set(group.frames.flatMap(frame => Object.keys(frame.reading?.votes ?? {})))];
  const consistency = assessConsistency(group, candidateIds);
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
    const sourceIds = [...new Set(observations.map(observation => observation.source))];
    return { id, votes, sources: sourceIds.length, sourceIds, coverage: sourceCountFor(group) ? sourceIds.length / sourceCountFor(group) : 0,
      min: values.length ? Math.min(...values) : 0, max: values.length ? Math.max(...values) : 0, median: median(values), spread };
  }).sort((left, right) => right.votes - left.votes || left.id.localeCompare(right.id));
  // Each candidate is compared with its strongest rival: the leader with the runner-up, everyone else with the leader.
  const rivalVotes = (index: number) => (index === 0 ? candidates[1]?.votes : candidates[0]?.votes) ?? 0;
  return {
    contest: group.contest,
    at: group.at,
    sourceCount: new Set(group.frames.map(frame => frame.source)).size,
    frameCount: group.frames.length,
    candidates: candidates.map((candidate, index) => ({
      ...candidate,
      probability: forecastWinProbability(candidate.votes, rivalVotes(index), candidate.sources, candidate.spread, candidate.coverage),
    })),
    consistency,
    probabilityMethod: 'logistic-margin-v2',
  };
}

function sourceCountFor(group: AlignmentGroup) {
  return new Set(group.frames.map(frame => frame.source)).size;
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
      policy.maxSeconds < policy.convergedSeconds || policy.stableRuns < 1 || policy.shareDelta < 0 || policy.minimumSources < 1 ||
      (policy.maxSpreadRatio !== undefined && (policy.maxSpreadRatio < 0 || policy.maxSpreadRatio > 1)) ||
      (policy.minimumCoverage !== undefined && (policy.minimumCoverage < 0 || policy.minimumCoverage > 1))) {
    throw new Error('Invalid sampling policy');
  }
  if (!history.length) return { intervalSeconds: policy.baseSeconds, converged: false, stableRuns: 0, reason: 'insufficient-evidence' };
  const latest = history.at(-1)!;
  if (latest.sourceCount < policy.minimumSources) {
    return { intervalSeconds: policy.baseSeconds, converged: false, stableRuns: 0, reason: 'insufficient-evidence' };
  }
  const maxSpreadRatio = policy.maxSpreadRatio ?? 0.15;
  const minimumCoverage = policy.minimumCoverage ?? 1;
  if ((latest.spreadRatio ?? 0) > maxSpreadRatio) {
    return { intervalSeconds: policy.baseSeconds, converged: false, stableRuns: 0, reason: 'inconsistent' };
  }
  if ((latest.coverage ?? 1) < minimumCoverage) {
    return { intervalSeconds: policy.baseSeconds, converged: false, stableRuns: 0, reason: 'insufficient-evidence' };
  }
  let stableRuns = 1;
  for (let index = history.length - 1; index > 0; index -= 1) {
    const current = history[index];
    const previous = history[index - 1];
    if (current.leader !== previous.leader || Math.abs(current.leaderShare - previous.leaderShare) > policy.shareDelta) break;
    if ((current.spreadRatio ?? 0) > maxSpreadRatio) break;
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
    points.push({ at: aggregate.at, leader: leader.id, leaderShare: total ? leader.votes / total : 0, sourceCount: aggregate.sourceCount,
      spreadRatio: aggregate.consistency?.maxSpreadRatio ?? 0,
      // Broadcast panels often omit minor candidates; only the top two decide the leader.
      coverage: Math.min(...aggregate.candidates.slice(0, 2).map(candidate => candidate.coverage ?? 1)) });
  }
  return points.sort((left, right) => left.at.localeCompare(right.at));
}
