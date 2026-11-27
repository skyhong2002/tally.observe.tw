import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildResearch } from '../scripts/build-research.ts';
import { alignChannelStacks, channelBridges, channelStacks } from '../src/channel-stacks.ts';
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


test('channel bridges connect observation gaps while comparing only the same candidates', () => {
  const lines = (id: string, metric: 'votes' | 'share') =>
    channelBridges(channelStacks(taipei, source(id), metric), metric);
  for (const id of ['ttv', 'ctv', 'cec']) {
    assert.ok(lines(id, 'votes').some(line => !line.common && line.edge && line.to.second - line.from.second > 420), id);
  }
  const ttv = lines('ttv', 'votes').find(line => line.common && line.to.clock === '19:59:19');
  assert.ok(ttv);
  assert.equal(ttv.start, 855136);
  assert.equal(ttv.end, ttv.to.total);
  assert.ok(lines('cec', 'votes').every(line => {
    const hasShared = line.to.bands.some(band => line.from.bands.some(item => item.name === band.name));
    return hasShared && line.from.second < line.to.second;
  }));
  assert.ok(lines('ttv', 'share').every(line => !line.common));
});


test('comparison aligns three broadcasters by screen minute and uses one fixed set of candidates', () => {
  const channels = ['ttv', 'ctv', 'cec'].map(id => channelStacks(taipei, source(id), 'votes'));
  const { matches, candidates } = alignChannelStacks(channels, 'votes', 'minute');
  assert.deepEqual([...candidates].sort(), ['蔣萬安', '陳時中']);
  assert.deepEqual(matches.map(groups => groups.flat().map(point => [point.second, point.total])), [
    [[71340, 828837], [71640, 855136]],
    [[71340, 828837], [71640, 828837]],
    [[71340, 848259], [71640, 872243]],
  ]);
  assert.deepEqual(matches.map(groups => groups.flat().at(-1)?.clock), ['19:54:24', '19:54', '19:54']);
  assert.deepEqual(alignChannelStacks(channels, 'votes', 'second').matches, [[], [], []]);
  assert.deepEqual(alignChannelStacks(channels.slice(0, 1), 'votes', 'minute').matches, [[]]);
  const shares = alignChannelStacks(channels, 'share', 'minute').matches.flat(2);
  assert.ok(shares.every(point => point.bands.length === 2 && point.bands.at(-1)?.upper === 1));
});

test('second alignment requires an identical explicit clock and leaves missing samples unpaired', () => {
  const point = channelStacks(taipei, source('ttv'), 'votes').flat().find(item => item.clock === '17:05:38')!;
  const same = { ...point, href: 'https://example.org/other' };
  const minute = { ...same, clock: '17:05', second: point.second - 38 };
  const later = { ...same, clock: '17:05:39', second: point.second + 1 };
  const exact = (other: typeof point) => alignChannelStacks([[[point]], [[other]]], 'votes', 'second').matches;
  assert.ok(exact(same).every(groups => groups.length === 1));
  assert.deepEqual(exact(minute), [[], []]);
  assert.deepEqual(exact(later), [[], []]);
  assert.deepEqual(exact({ ...same, clockBasis: 'capture' }), [[], []]);
});
