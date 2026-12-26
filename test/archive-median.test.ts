import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

type Series = { t: number[]; votes: Record<string, number[]> };
type Race = { median?: Series; channels: Record<string, Series> };
type Reading = { value: number; minute: number; from: number; to: number } | undefined;

// The timeline keeps its script inside the page, so run the marked block itself.
const block = /\/\/ <median>[^\n]*\n([\s\S]*?)\/\/ <\/median>/.exec(readFileSync('public/archive.html', 'utf8'))![1];
const { medianReading, sampledNote } = new Function('captureEnd', `
  const clock = m => String(16 + Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const at = (series, minute) => series ? series.t.findLastIndex(t => t <= minute) : -1;
  ${block}
  return { medianReading, sampledNote };`)(45) as {
  medianReading: (race: Race, name: string, minute: number) => Reading; sampledNote: (found: Reading[], minute: number) => string };
const note = (race: Race, minute: number) => sampledNote([medianReading(race, '示例甲', minute)], minute);

// Council files from scripts/clean-archive-2026.ts carry channels but no precomputed median.
const council: Race = { channels: { ttv: { t: [30, 40], votes: { 示例甲: [1000, 2000] } } } };

test('a council median names the sample it still rests on, for five minutes', () => {
  assert.equal(medianReading(council, '示例甲', 30)?.value, 1000);
  assert.equal(note(council, 30), '');
  assert.equal(medianReading(council, '示例甲', 33)?.value, 1000);
  assert.equal(note(council, 33), '（沿用 16:30）');
  assert.equal(medianReading(council, '示例甲', 35)?.value, 1000);
  assert.equal(medianReading(council, '示例甲', 36), undefined);
  assert.equal(note(council, 36), '');
});

test('samples from different minutes are given as a range and missing votes are left out', () => {
  const race: Race = { channels: { ...council.channels, pts: { t: [32], votes: { 示例甲: [1200] } }, cts: { t: [33], votes: { 示例甲: [-1] } } } };
  assert.equal(medianReading(race, '示例甲', 33)?.value, 1100);
  assert.equal(note(race, 33), '（取樣 16:30–16:32）');
});

test('a precomputed mayor median keeps its value and points to the samples, also after capture ended', () => {
  const race: Race = { channels: { ttv: { t: [30, 45], votes: { 示例甲: [1000, 2000] } } },
    median: { t: [30, 31, 32, 33, 34, 35, 45], votes: { 示例甲: [1000, 1000, 1000, 1000, 1000, 1000, 2000] } } };
  assert.deepEqual(medianReading(race, '示例甲', 36), { value: 1000, minute: 35, from: 30, to: 30 });
  assert.equal(note(race, 36), '（沿用 16:30）');
  assert.equal(medianReading(race, '示例甲', 42), undefined);
  assert.equal(note(race, 400), '（沿用 16:45）');
});
