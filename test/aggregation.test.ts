import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aggregateFrames, alignFrames, convergenceHistory, samplingDecision, summarizeSources, type AggregationFrame } from '../src/aggregation.ts';

const frame = (id: string, source: string, capturedAt: string, votes: Record<string, number>): AggregationFrame => ({
  id, source, capturedAt, reading: { contest: 'taipei-mayor', votes }, confidence: 1,
});

test('aggregation aligns sources and exposes weighted spread and win probability', () => {
  const [aggregate] = aggregateFrames([
    frame('a', 'cec', '2026-11-28T08:00:00.000Z', { one: 600, two: 400 }),
    frame('b', 'tvbs', '2026-11-28T08:00:08.000Z', { one: 500, two: 500 }),
  ], [{ id: 'cec', weight: 2 }, { id: 'tvbs', weight: 1 }]);
  assert.equal(aggregate.sourceCount, 2);
  assert.equal(aggregate.candidates[0].id, 'one');
  assert.equal(aggregate.candidates[0].votes, 566.6666666666666);
  assert.equal(aggregate.candidates[0].spread, 100);
  assert.ok(aggregate.candidates[0].probability > 0.5);
  assert.equal(aggregate.candidates[1].votes, 433.3333333333333);
  assert.ok(aggregate.candidates[1].probability < 0.5, 'the runner-up is compared with the leader, not itself');
  assert.ok(Math.abs(aggregate.candidates[0].probability + aggregate.candidates[1].probability - 1) < 1e-9);
});

test('sampling slows down only after repeated stable leaders', () => {
  const policy = { baseSeconds: 5, convergedSeconds: 30, maxSeconds: 120, stableRuns: 3, shareDelta: 0.01, minimumSources: 2 };
  const moving = samplingDecision([
    { at: '2026-11-28T08:00:00Z', leader: 'one', leaderShare: .51, sourceCount: 2 },
    { at: '2026-11-28T08:00:05Z', leader: 'two', leaderShare: .52, sourceCount: 2 },
  ], policy);
  assert.equal(moving.intervalSeconds, 5);
  assert.equal(moving.reason, 'moving');
  const stable = samplingDecision([
    { at: '2026-11-28T08:00:00Z', leader: 'one', leaderShare: .51, sourceCount: 2 },
    { at: '2026-11-28T08:00:05Z', leader: 'one', leaderShare: .515, sourceCount: 2 },
    { at: '2026-11-28T08:00:10Z', leader: 'one', leaderShare: .52, sourceCount: 2 },
  ], policy);
  assert.equal(stable.converged, true);
  assert.equal(stable.intervalSeconds, 30);
});

test('sampling stays fast when the latest convergence point has too few sources', () => {
  const policy = { baseSeconds: 5, convergedSeconds: 30, maxSeconds: 120, stableRuns: 1, shareDelta: 0.01, minimumSources: 2 };
  const decision = samplingDecision([
    { at: '2026-11-28T08:00:00Z', leader: 'one', leaderShare: .8, sourceCount: 1 },
  ], policy);
  assert.deepEqual(decision, { intervalSeconds: 5, converged: false, stableRuns: 0, reason: 'insufficient-evidence' });
});

test('source summary keeps failed recognition visible alongside successful reads', () => {
  const summaries = summarizeSources([
    frame('a', 'cec', '2026-11-28T08:00:00.000Z', { one: 1 }),
    { id: 'b', source: 'cec', capturedAt: '2026-11-28T08:00:05.000Z', reading: null },
    { id: 'c', source: 'tvbs', capturedAt: '2026-11-28T08:00:04.000Z', reading: null },
  ], { cec: '中選會', tvbs: 'TVBS' });
  assert.deepEqual(summaries, [
    { id: 'tvbs', label: 'TVBS', frameCount: 1, readingCount: 0, latestCapturedAt: '2026-11-28T08:00:04.000Z' },
    { id: 'cec', label: '中選會', frameCount: 2, readingCount: 1, latestCapturedAt: '2026-11-28T08:00:05.000Z' },
  ]);
});

test('alignment prefers the on-screen clock over capture time and keeps one frame per source', () => {
  const groups = alignFrames([
    { ...frame('a', 'cec', '2026-11-28T08:00:00.000Z', { one: 10 }), observedAt: '2026-11-28T08:05:00.000Z' },
    frame('b', 'tvbs', '2026-11-28T08:05:20.000Z', { one: 12 }),
    frame('c', 'tvbs', '2026-11-28T08:05:30.000Z', { one: 13 }),
  ]);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0].frames.map(item => item.id), ['a', 'b']);
  assert.equal(groups[0].at, '2026-11-28T08:05:00.000Z');
});

test('sources that disagree are flagged and keep sampling fast', () => {
  const aggregates = aggregateFrames([
    frame('a', 'cec', '2026-11-28T08:00:00.000Z', { one: 1000, two: 400 }),
    frame('b', 'tvbs', '2026-11-28T08:00:05.000Z', { one: 600, two: 400 }),
  ]);
  const consistency = aggregates[0].consistency!;
  assert.ok(consistency.maxSpreadRatio > 0.15);
  assert.ok(consistency.findings.some(item => item.kind === 'source-disagreement'));
  const history = convergenceHistory(aggregates, 2);
  const decision = samplingDecision(history, { baseSeconds: 5, convergedSeconds: 30, maxSeconds: 120, stableRuns: 1, shareDelta: 0.01, minimumSources: 2 });
  assert.equal(decision.reason, 'inconsistent');
  assert.equal(decision.intervalSeconds, 5);
});

test('a missing minor candidate does not block convergence of the top two', () => {
  const aggregates = aggregateFrames([
    frame('a', 'cec', '2026-11-28T08:00:00.000Z', { one: 600, two: 400, three: 5 }),
    frame('b', 'tvbs', '2026-11-28T08:00:05.000Z', { one: 600, two: 400 }),
  ]);
  const [point] = convergenceHistory(aggregates, 2);
  assert.equal(point.coverage, 1);
  assert.equal(aggregates[0].consistency!.completeCandidateSets, false);
  const decision = samplingDecision([point], { baseSeconds: 5, convergedSeconds: 30, maxSeconds: 120, stableRuns: 1, shareDelta: 0.01, minimumSources: 2 });
  assert.equal(decision.converged, true);
});
