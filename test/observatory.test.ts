import assert from 'node:assert/strict';
import test from 'node:test';
import { chartPoints, completeTotal, make2022 } from '../src/observatory.ts';
import type { LiveSnapshot } from '../src/live-monitor.ts';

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
