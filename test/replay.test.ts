import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { segments, targets, timestamp, validate } from '../src/replay.ts';
import type { Observation, Replay } from '../src/replay.ts';

const replay: Replay = JSON.parse(readFileSync('data/replay.json', 'utf8'));
const sample: Observation = { source: 'ttv', target: '16:10:00', screenTime: '16:10', offsetSeconds: 0, status: 'observed', panelLabel: '台北', votes: { 蔣萬安: 0 } };
const dataset = (observations: Observation[]) => ({ ...replay, observations });

test('public replay validates with 13 inclusive targets and three sources', () => {
  assert.doesNotThrow(() => validate(replay));
  assert.equal(targets(replay).length, 13);
  assert.equal(replay.sources.length, 3);
});

test('wrong districts, duplicate slots, and invalid counts cannot enter a series', () => {
  assert.throws(() => validate(dataset([{ ...sample, panelLabel: '高雄' }])), /Wrong tally panel/);
  assert.throws(() => validate(dataset([{ ...sample, votes: { 蔣萬安: -1 } }])), /Invalid candidate votes/);
  assert.throws(() => validate(dataset([sample, sample])), /duplicate slot/);
  assert.throws(() => validate(dataset([{ ...sample, status: 'other-district', note: '別的選區' }])), /unexpected votes/);
});

test('actual zero and same-district decreases remain, gaps and absent candidates are not interpolated', () => {
  const full = dataset([
    sample,
    { ...sample, target: '16:15:00', screenTime: '16:15', votes: { 蔣萬安: 8 } },
    { ...sample, target: '16:20:00', screenTime: '16:20', votes: { 蔣萬安: 6 } },
    { ...sample, target: '16:25:00', screenTime: '16:25', votes: { 黃珊珊: 10 } },
    { ...sample, target: '16:30:00', screenTime: '16:30', votes: { 蔣萬安: 4 } },
  ]);
  validate(full);
  assert.deepEqual(segments(full, 'ttv', '蔣萬安').map(group => group.map(entry => entry.votes?.蔣萬安)), [[0, 8, 6], [4]]);
});

test('minute-only clock must fit entirely in slot and timestamp preserves literal zero offset', () => {
  assert.throws(() => validate(dataset([{ ...sample, screenTime: '16:12' }])), /Screen clock outside slot/);
  assert.doesNotThrow(() => validate(dataset([{ ...sample, screenTime: '16:12:29' }])));
  assert.throws(() => validate(dataset([{ ...sample, screenTime: '16:12:30' }])), /Screen clock outside slot/);
  assert.equal(timestamp(replay.sources[0], 0), 'https://www.youtube.com/watch?v=rXkRzKwTW5A&t=0s');
});
