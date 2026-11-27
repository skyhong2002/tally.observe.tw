import assert from 'node:assert/strict';
import test from 'node:test';
import { chartPoints, completeTotal, make2022 } from '../src/observatory.ts';
import type { LiveSnapshot } from '../src/live-monitor.ts';
import { associateVotes } from '../scripts/research/detect.ts';
import type { Box } from '../scripts/research/detect.ts';

test('rehearsal only admits 16:00–17:00 screen-clock readings and keeps explicit zero', () => {
  const frame = (screenClock?: string) => ({
    source: 'example', raceId: 'taipei', capturedAt: '2026-11-28T02:00:00Z', screenClock, votes: { 陳時中: 0, 黃珊珊: 1 },
  });
  const snapshot: LiveSnapshot = {
    mode: 'replay', election: '2022-11-26', generatedAt: new Date().toISOString(), pending: 0, sources: [], contests: [],
    latest: [frame('15:59:59'), frame('16:00'), frame('16:59:59'), frame('17:00'), frame()],
    samples: [frame('16:58')],
  };
  const contest = make2022(snapshot, { url: 'https://www.cec.gov.tw/', votes: {} }).contests[0];
  assert.deepEqual(contest.latest?.map(reading => reading.time), ['16:00', '16:59:59']);
  assert.equal(contest.slots.at(-1)?.time, '16:50');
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
