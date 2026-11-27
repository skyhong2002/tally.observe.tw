import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildResearch } from '../scripts/build-research.ts';
import { compareChannelStacks, channelBridges, channelStacks } from '../src/channel-stacks.ts';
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
  assert.ok(groups.some(group => group.some(point => point.clock === '16:44') && group.some(point => point.clock === '16:50')));
  assert.ok(!groups.some(group => group.some(point => point.clock === '20:00') && group.some(point => point.clock === '21:51')));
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


test('channel comparisons retain independent times and a fixed set of common candidates', () => {
  const channels = ['ttv', 'ctv', 'cec'].map(id => channelStacks(taipei, source(id), 'votes'));
  const { matches, candidates } = compareChannelStacks(channels, 'votes');
  assert.deepEqual([...candidates].sort(), ['蔣萬安', '陳時中']);
  const points = matches.map(groups => groups.flat());
  assert.ok(points.every(series => series.length > 2 && series.every(point => point.bands.length === 2)));
  assert.deepEqual(points.map(series => series.find(point => point.clock.startsWith('19:54'))?.total),
    [855136, 828837, 872243]);
  assert.deepEqual(points.map(series => series.find(point => point.clock.startsWith('19:54'))?.clock),
    ['19:54:24', '19:54', '19:54']);
  assert.ok(points[0].some(point => point.clock === '18:03:18' &&
    point.second % 60 === 18 && point.href.endsWith('t=7680s')));
  assert.ok(points[1].some(point => point.clock === '16:15'));
  assert.ok(points[2].every(point => point.clock !== '19:47')); // The other rotating page has different candidates.
  for (const minute of ['17:54', '17:59', '18:03', '19:00', '19:49', '19:54']) {
    assert.ok(points.every(series => series.some(point => point.clock.startsWith(minute))), minute);
  }
  const shares = compareChannelStacks(channels, 'share').matches.flat(2);
  assert.ok(shares.every(point => point.total > 0 && point.bands.at(-1)?.upper === 1));
  assert.ok(compareChannelStacks(channels.slice(0, 1), 'votes').matches[0].length);
});

test('additional broadcasters plot reviewed points without changing the Taipei candidate cohort', () => {
  const base = ['ttv', 'ctv', 'cec'].map(id => channelStacks(taipei, source(id), 'votes'));
  const { candidates, matches: baseMatches } = compareChannelStacks(base, 'votes');
  const added = ['tvbs', 'cts', 'setn', 'ctinews', 'ebc-news', 'global-news', 'era', 'nexttv'];
  const additional = added.map(id => channelStacks(taipei, source(id), 'votes'));
  const { matches } = compareChannelStacks([...base, ...additional], 'votes', candidates);

  assert.deepEqual(matches.slice(0, base.length), baseMatches);
  for (const [index, id] of added.entries()) {
    const points = matches[base.length + index].flat();
    assert.ok(new Set(points.map(point => point.clock)).size >= 2, id);
    assert.ok(points.every(point => point.bands.map(band => band.name).join() === candidates.join()), id);
  }
  const tvbs = matches[base.length].flat().find(point => point.href.endsWith('t=17765s'));
  assert.equal(tvbs?.clock, '19:55');
  assert.equal(tvbs?.total, 855136);
});

test('dense archive reviews fill the Taipei live-broadcast gaps with timestamped evidence', () => {
  const common = ['蔣萬安', '陳時中'];
  const ids = ['ttv', 'ctv', 'cts', 'setn', 'tvbs', 'nexttv', 'ctinews', 'ebc-news'];
  const channels = ids.map(id => channelStacks(taipei, source(id), 'votes'));
  const { matches } = compareChannelStacks(channels, 'votes', common);
  const start = 16 * 3600 + 10 * 60;
  const end = 20 * 3600;
  for (const [index, groups] of matches.entries()) {
    const seconds = groups.flat().map(point => point.second).filter(second => second >= start && second <= end);
    const ordered = [...new Set([start, ...seconds, end])].sort((a, b) => a - b);
    assert.ok(ordered.slice(1).every((second, i) => second - ordered[i] <= 600), ids[index]);
  }
});
