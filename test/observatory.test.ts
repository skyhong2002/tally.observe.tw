import assert from 'node:assert/strict';
import test from 'node:test';
import { chartPoints, completeTotal, make2022, make2026, rehearsalProgress } from '../src/observatory.ts';
import type { Reading } from '../src/observatory.ts';
import type { LiveSnapshot } from '../src/live-monitor.ts';
import { associateVotes } from '../scripts/research/detect.ts';
import type { Box } from '../scripts/research/detect.ts';

test('rehearsal only admits 16:00–17:00 screen-clock readings and keeps explicit zero', () => {
  const frame = (screenClock?: string) => ({
    source: 'example', raceId: '2022-C1-63_000', capturedAt: '2026-11-28T02:00:00Z', screenClock, votes: { 陳時中: 0, 黃珊珊: 1 },
  });
  const snapshot: LiveSnapshot = {
    mode: 'replay', election: '2022-11-26', generatedAt: new Date().toISOString(), pending: 0, sources: [], contests: [],
    latest: [frame('15:59:59'), frame('16:00'), frame('16:59:59'), frame('17:00'), frame(), { ...frame('16:20'), raceId: 'other-race' }],
    samples: [frame('16:58'), { ...frame('16:25'), raceId: 'other-race' }],
  };
  const contest = make2022(snapshot, { url: 'https://www.cec.gov.tw/', votes: {} }).contests[0];
  assert.deepEqual(contest.latest?.map(reading => reading.time), ['16:00', '16:59:59']);
  assert.equal(contest.slots.at(-1)?.time, '16:50');
  assert.equal(contest.slots[2].readings.length, 0);
  assert.equal(completeTotal(contest.latest![0], contest.choices), undefined);
  assert.equal(chartPoints(contest.slots, contest.choices, '陳時中', 'votes')[0].value, 0);
  assert.deepEqual(chartPoints(contest.slots, contest.choices, '陳時中', 'share'), []);
});

test('live vote association rejects a distant number from another graphic', () => {
  const box = (coordinates: [number, number, number, number], text: string): Box => ({ box: coordinates, text, norm: text, score: 1 });
  const candidate = { name: '甲', box: box([40, 100, 100, 124], '甲') };
  const distant = { box: box([340, 100, 414, 124], '12345'), value: 12345 };
  const nearby = { box: box([110, 100, 153, 124], '42'), value: 42 };
  assert.deepEqual(associateVotes([candidate], [distant], true), {});
  assert.deepEqual(associateVotes([candidate], [distant, nearby], true), { 甲: 42 });
});

test('volume ratio compares complete media rows from the same slot', () => {
  const time = '17:00';
  const readings: Reading[] = [
    { source: 'ttv', time, votes: { 甲: 20, 乙: 10 } },
    { source: 'tvbs', time, votes: { 甲: 50, 乙: 20 } },
    { source: 'ftv', time, votes: { 甲: 34 } },
    { source: 'cec-entry', time, votes: { 甲: 500, 乙: 500 } },
  ];
  assert.deepEqual(chartPoints([{ time, readings }], ['甲', '乙'], '甲', 'ratio'), [
    { time, source: 'ttv', value: 0.6 },
    { time, source: 'tvbs', value: 1.4 },
  ]);
});

test('a 2026 roster is browsable before reports and keeps its geography as readings arrive', () => {
  const catalog = [{ id: 'taipei', county: '臺北市', label: '臺北市長', kind: '縣市首長' as const, choices: ['甲', '乙'] }];
  assert.deepEqual(make2026(undefined, catalog).contests[0].latest, []);
  const frame = { raceId: 'taipei', source: 'tvbs', capturedAt: '2026-11-28T08:00:00Z', votes: { 甲: 0 } };
  const result = make2026({
    election: '2026-11-28', mode: 'live', generatedAt: frame.capturedAt, pending: 0, sources: [],
    contests: [{ id: 'taipei', label: '臺北市長', choices: ['甲', '乙'] }], latest: [frame], samples: [],
  }, catalog).contests[0];
  assert.equal(result.county, '臺北市');
  assert.equal(result.latest?.[0].votes.甲, 0);
  assert.equal(completeTotal(result.latest![0], result.choices), undefined);
});

test('rehearsal progress uses observed clocks and distinguishes a stale capture', () => {
  const capturedAt = '2026-11-28T02:02:00Z';
  const snapshot: LiveSnapshot = {
    mode: 'replay', election: '2022-11-26', generatedAt: capturedAt, pending: 0,
    contests: [], samples: [],
    sources: [{ id: 'era', name: '年代', state: 'capturing', lastCapture: capturedAt, frames: 19, analyzed: 18, errors: 0 }],
    latest: [
      { source: 'era', raceId: 'taipei', capturedAt, screenClock: '16:01:30', votes: { 陳時中: 0 } },
      { source: 'era', raceId: 'taipei', capturedAt, screenClock: '17:01', votes: { 陳時中: 15 } },
    ],
  };
  assert.deepEqual(rehearsalProgress(snapshot, Date.parse(capturedAt) + 1000), {
    phase: 'running', frames: 19, lastCapture: capturedAt, clock: '16:01:30', position: 90,
  });
  assert.equal(rehearsalProgress(snapshot, Date.parse(capturedAt) + 21_000).phase, 'delayed');
  snapshot.sources[0].state = 'stopped';
  assert.equal(rehearsalProgress(snapshot).phase, 'finished');
});
