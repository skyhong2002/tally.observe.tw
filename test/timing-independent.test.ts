import assert from 'node:assert/strict';
import test from 'node:test';
import { analyze } from '../src/timing.ts';
import type { Archive, Race } from '../src/timing-contract.ts';

test('first hits and missing spans across duplicate snapshots, revisions and absent CEC hits', () => {
  // Exhaust every combination of missing, zero, below, equal and above the threshold.
  const states = [-1, 0, 9, 10, 11];
  const race: Race = { id: 'mock', city: '市', office: '市長', candidates: [{ name: '甲' }], channels: {} };
  const archive: Archive = { start: '2026-11-28T16:00:00+08:00', lastMinute: 9, screenEnd: 9,
    sourceNames: { tv: '畫面', 'tv-api': '網站' }, races: [race] };
  for (const a of states) for (const b of states) for (const c of states) for (const d of states) {
    race.cec = { t: [0, 2], votes: { 甲: [0, d] } };
    // An earlier same-minute spike must not count even if its replacement is missing.
    race.channels.tv = { t: [0, 2, 2, 5], votes: { 甲: [a, 11, b, c] } };
    race.channels['tv-api'] = { t: [2], votes: { 甲: [11] } };
    const rows = analyze(archive, race, '甲', 10);
    const [tv] = rows.filter(row => row.id === 'tv');
    const obs = [[0, a], [2, b], [5, c]].filter(([, v]) => v >= 0);
    const hitIndex = obs.findIndex(([, v]) => v >= 10);
    const hit = obs[hitIndex]?.[0] ?? null;
    const gaps = obs.slice(1).map(([t], i) => [obs[i][0] + 1, t - 1]);
    assert.deepEqual([tv.hit, tv.votes, tv.previous, tv.delta, tv.count, tv.gaps, tv.drops],
      [hit, obs[hitIndex]?.[1] ?? null, obs[hitIndex - 1]?.[0] ?? null, hit === null || d < 10 ? null : 2 - hit,
        obs.length, gaps, obs.slice(1).filter(([, v], i) => v < obs[i][1]).length], JSON.stringify({ a, b, c, d }));
    assert.equal(rows.find(r => r.id === 'tv-api')?.delta, d >= 10 ? 0 : null);
  }
});
