import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildResearch } from '../scripts/build-research.ts';
import { channelStacks } from '../src/channel-stacks.ts';
import type { Replay } from '../src/replay.ts';
import { assembleEditions } from '../src/research.ts';

const replay: Replay = JSON.parse(readFileSync('data/replay.json', 'utf8'));
const [archive] = assembleEditions(replay, buildResearch(replay).editions);
const taipei = archive.districts!.find(district => district.id === 'taipei-mayor');
const source = (id: string) => archive.sources!.find(item => item.id === id)!;

test('candidate stacks keep rotating pages separate and retain observed zeroes in vote mode', () => {
  const points = channelStacks(taipei, source('cec'), 'votes').flat();
  const zeroPages = points.filter(point => point.clock === '16:40');
  assert.equal(zeroPages.length, 2);
  assert.ok(zeroPages.every(point => point.total === 0));
  assert.deepEqual(zeroPages.find(point => point.href.endsWith('t=2440s'))?.bands.map(band => band.name).sort(),
    ['陳時中', '黃珊珊']);
  assert.ok(points.some(point => point.clock === '17:54' && point.bands.length === 6));
  assert.ok(channelStacks(taipei, source('cec'), 'share').flat().every(point => point.total > 0));
});

test('candidate shares use exact displayed votes and the chart breaks across missing sampling periods', () => {
  const groups = channelStacks(taipei, source('ctv'), 'share');
  const points = groups.flat();
  const early = points.find(point => point.clock === '16:15')!;
  assert.equal(early.total, 11668);
  assert.equal(early.bands.length, 2);
  assert.ok(!early.bands.some(band => band.name === '黃珊珊'));
  assert.equal(early.bands.at(-1)?.upper, 1);
  for (const band of early.bands) assert.ok(Math.abs(band.upper - band.lower - band.votes / early.total) < 1e-12);
  assert.ok(!groups.some(group => group.some(point => point.clock === '16:39') && group.some(point => point.clock === '16:50')));
  assert.ok(channelStacks(taipei, source('ttv'), 'votes').flat().some(point => point.clock === '16:59:57' && point.total === 479165));
});
