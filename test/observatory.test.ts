import assert from 'node:assert/strict';
import test from 'node:test';
import { chartPoints, completeTotal, make2022, make2026, rehearsalProgress } from '../src/observatory.ts';
import type { ContestCatalog, Reading } from '../src/observatory.ts';
import type { LiveSnapshot } from '../src/live-monitor.ts';
import { associateVotes } from '../scripts/research/detect.ts';
import type { Box } from '../scripts/research/detect.ts';

test('rehearsal keeps 16:00–17:00 readings by contest, with clock evidence and explicit zero', () => {
  const taipei = '2022-C1-63_000';
  const council = '2022-T1-T1-65_000-01';
  const catalog: ContestCatalog = [
    { id: taipei, county: '臺北市', kind: '直轄市長', label: '臺北市長', choices: ['陳時中', '黃珊珊', '蔣萬安'] },
    { id: council, county: '新北市', kind: '直轄市議員', label: '新北市議員・第01選舉區', choices: ['甲', '乙'] },
    { id: '2022-A1', kind: '憲法複決', label: '憲法複決第1案', choices: ['同意', '不同意'], official: { url: 'https://www.cec.gov.tw/', votes: { 同意: 10, 不同意: 17 } } },
  ];
  const frame = (screenClock?: string) => ({
    source: 'example', raceId: taipei, capturedAt: '2026-11-28T02:00:00Z', screenClock, votes: { 陳時中: 0, 黃珊珊: 1 },
  });
  const councilFrame = { ...frame(), raceId: council, replayClock: '16:25:05', videoId: 'a-video', offsetSeconds: 1512, votes: { 甲: 0 } };
  const snapshot: LiveSnapshot = {
    mode: 'replay', election: '2022-11-26', generatedAt: new Date().toISOString(), pending: 0, sources: [], contests: [],
    latest: [frame('15:59:59'), frame('16:00'), frame('16:59:59'), frame('17:00'), frame(), councilFrame,
      { ...councilFrame, screenClock: '17:00' }, { ...frame('16:20'), raceId: 'other-race' }],
    samples: [frame('16:58'), councilFrame, { ...frame('16:25'), raceId: 'other-race' }],
  };
  assert.deepEqual(make2022(undefined, catalog).contests.map(contest => contest.id), [taipei, council, '2022-A1']);
  const [contest, councilContest, referendum] = make2022(snapshot, catalog).contests;
  assert.deepEqual(contest.latest?.map(reading => reading.time), ['16:00', '16:59:59']);
  assert.equal(contest.slots.at(-1)?.time, '16:50');
  assert.equal(contest.slots[2].readings.length, 0);
  assert.equal(completeTotal(contest.latest![0], contest.choices), undefined);
  assert.equal(chartPoints(contest.slots, contest.choices, '陳時中', 'votes')[0].value, 0);
  assert.deepEqual(chartPoints(contest.slots, contest.choices, '陳時中', 'share'), []);
  assert.equal(councilContest.latest?.length, 1);
  assert.equal(councilContest.latest?.[0].screenClock, undefined);
  assert.equal(councilContest.latest?.[0].replayClock, '16:25:05');
  assert.equal(councilContest.slots[2].readings[0].evidence, 'https://www.youtube.com/watch?v=a-video&t=1512s');
  assert.deepEqual(referendum.latest, []);
  assert.equal(referendum.official?.votes.不同意, 17);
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
  snapshot.scheduledStart = '2026-11-28T02:01:30Z';
  assert.equal(rehearsalProgress(snapshot, Date.parse(capturedAt)).clock, '16:00:30');
  assert.equal(rehearsalProgress(snapshot, Date.parse('2026-11-28T03:03:00Z')).clock, '17:00:00');
  snapshot.sources[0].state = 'stopped';
  assert.equal(rehearsalProgress(snapshot).phase, 'finished');
});
