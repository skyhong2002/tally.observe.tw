import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { compareLiveSamples, isLiveFramePath } from '../src/live-monitor.ts';
import type { LiveReading } from '../src/live-monitor.ts';
import { buildLiveRoster } from '../scripts/research/live-population.ts';
import { compareLiveReading, deferOlderFrames, rehearsalReadingClock, tailEvents } from '../scripts/research/live-monitor.ts';
import type { LiveEvent } from '../scripts/research/live.ts';
import { recoverJsonLineTail } from '../scripts/research/live.ts';
import { detectLocal } from '../scripts/research/detect-live.ts';
import type { Box } from '../scripts/research/detect.ts';

test('live roster preserves locality and ballot identity and includes referendum 22', () => {
  const rows = [
    { type: '臺北市 市長', no: 1, name: '甲' },
    { type: '南投縣中寮鄉 鄉民代表第1選舉區', no: 1, name: '乙' },
    { type: '南投縣仁愛鄉 鄉民代表第1選舉區', no: 1, name: '丙' },
    { type: '南投縣中寮鄉永平村 村長', no: 1, name: '丁' },
  ];
  const roster = buildLiveRoster(JSON.stringify(rows));
  assert.equal(roster.races.length, 5);
  assert.equal(roster.races[0].id, '2026-C1-臺北市');
  assert.notEqual(roster.races[1].id, roster.races[2].id);
  assert.deepEqual(roster.races[3].townships, ['中寮鄉永平村']);
  assert.deepEqual(roster.races[4].candidates.map(candidate => candidate.name), ['同意', '不同意']);
});

test('referendum OCR distinguishes the options and requires the ballot identity', () => {
  const roster = buildLiveRoster(JSON.stringify([{ type: '臺北市 市長', no: 1, name: '甲' }]));
  const race = roster.races.at(-1)!;
  const lexicon = { races: [{ race, labels: ['全国'], districtLabels: [], names: race.candidates.map(({ name }) => ({ name, norm: name })) }] };
  const box = (norm: string, y: number): Box => ({ norm, text: norm, box: [10, y, 100, y + 20], score: 1 });
  const rows = [box('不同意1610票', 40), box('同意2500票', 65)];
  assert.deepEqual(detectLocal(rows, lexicon, new Map()), []);
  assert.deepEqual(detectLocal([box('全国性公投第22案', 10), ...rows], lexicon, new Map())[0].votes, { 同意: 2500, 不同意: 1610 });
});

test('ten-minute comparison requires independent sources with complete panels', () => {
  const reading = (source: string, capturedAt: string, votes: Record<string, number>) => ({ source, capturedAt, votes, raceId: 'race' });
  const prefix = '2026-11-28T08:';
  const samples = [
    reading('first', prefix + '00:01Z', { 甲: 15, 乙: 5 }),
    reading('first', prefix + '05:01Z', { 甲: 20, 乙: 10 }),
    reading('first', prefix + '07:01Z', { 甲: 29 }),
    reading('second', prefix + '06:01Z', { 甲: 50, 乙: 20 }),
    reading('third', prefix + '10:01Z', { 甲: 25, 乙: 5 }),
  ];
  const result = compareLiveSamples(samples, ['甲', '乙'], '甲');
  assert.deepEqual(result.map(({ source, ratio, leads }) => [source, ratio, leads]), [['first', 0.6, false], ['second', 1.4, true]]);
});

test('capture log tail waits for a complete record and resumes at the next line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tally-monitor-'));
  try {
    const path = join(dir, 'events.jsonl');
    const poll = tailEvents(path);
    assert.deepEqual(poll(), []);
    appendFileSync(path, '{"source":"公');
    assert.deepEqual(poll(), []);
    appendFileSync(path, '視"}\n{"source":"華視"}\n');
    assert.deepEqual(poll().map(event => event.source), ['公視', '華視']);
    assert.deepEqual(poll(), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('local evidence route accepts capture paths and rejects arbitrary files', () => {
  assert.ok(isLiveFramePath('frames/cts/stream-kdEEms/00000001.jpg'));
  assert.ok(isLiveFramePath('frames/pts/2026-11-27T17-43-24-271Z.jpg'));
  assert.ok(!isLiveFramePath('frames/../stream-kdEEms/00000001.jpg'));
  assert.ok(!isLiveFramePath('frames/pts/00000001.json'));
});

test('journals resume after a missing newline or torn UTF-8 record', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tally-journal-'));
  try {
    const path = join(dir, 'events.jsonl');
    const poll = tailEvents(path);
    writeFileSync(path, '{"source":"公視"}\n{"source":"民視"}');
    assert.deepEqual(poll().map(event => event.source), ['公視']);
    recoverJsonLineTail(path);
    assert.deepEqual(poll().map(event => event.source), ['民視']);
    appendFileSync(path, Buffer.from('{"source":"數').subarray(0, -1));
    assert.deepEqual(poll(), []);
    recoverJsonLineTail(path);
    appendFileSync(path, '{"source":"台視"}\n');
    assert.deepEqual(poll().map(event => event.source), ['台視']);
    assert.equal(readFileSync(path, 'utf8').split('\n').filter(Boolean).length, 3);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a live fallback captures frames until the preferred broadcast becomes live', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tally-preferred-'));
  try {
    const ytDlp = join(dir, 'fake-ytdlp');
    const ffmpeg = join(dir, 'fake-ffmpeg');
    writeFileSync(ytDlp, `#!/usr/bin/env node
const fs = require('node:fs');
const video = new URL(process.argv.at(-1)).searchParams.get('v');
const prior = ${JSON.stringify(join(dir, 'primary-checked'))};
if (video === 'primary' && !fs.existsSync(prior)) {
  fs.writeFileSync(prior, '');
  console.error('broadcast not started');
  process.exit(1);
}
console.log([video, 'is_live', 'NA'].join(String.fromCharCode(9)));
console.log('https://test.invalid/' + video);
`, { mode: 0o700 });
    writeFileSync(ffmpeg, `#!/usr/bin/env node
const fs = require('node:fs');
let sequence = 0;
setInterval(() => {
  const path = process.argv.at(-1).replace('%08d', String(++sequence).padStart(8, '0'));
  fs.writeFileSync(path + '.tmp', Buffer.alloc(1200, 1));
  fs.renameSync(path + '.tmp', path);
}, 90);
`, { mode: 0o700 });
    const testCode = `
import { runSource } from ${JSON.stringify(new URL('../scripts/research/live.ts', import.meta.url).href)};
const events = [];
await runSource({
  id: 'fixture', name: 'fixture', kind: 'tv-news-stream',
  resolve: [{type:'video', videoId:'primary'}, {type:'video', videoId:'fallback'}],
}, {}, ${JSON.stringify(dir)}, {interval:1, endMs:Date.now() + 3000, preferredProbeMs:300, log: event => events.push(event)});
console.log(JSON.stringify(events));
`;
    const events = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', testCode], {
      encoding: 'utf8', timeout: 10_000, env: { ...process.env, TALLY_YTDLP: ytDlp, TALLY_FFMPEG: ffmpeg, TMPDIR: dir },
    })) as { type: string; videoId?: string; note?: string }[];
    const fallback = events.findIndex(event => event.type === 'frame' && event.videoId === 'fallback');
    const promotion = events.findIndex(event => event.type === 'resolve' && event.note?.includes('replaced'));
    assert.ok(fallback >= 0 && promotion > fallback);
    assert.ok(events.slice(promotion).some(event => event.type === 'frame' && event.videoId === 'primary'));
    assert.equal(events.some(event => event.type === 'gap'), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('under load a fresher frame defers old captures without starving quiet sources', () => {
  const frame = (source: string, seconds: string): LiveEvent => ({
    source, type: 'frame', mode: 'live', at: `2026-11-28T08:00:${seconds}Z`, taipeiTime: `16:00:${seconds}`,
  });
  const pending = [frame('pts', '05'), frame('cts', '06'), frame('pts', '20'), frame('pts', '10'), frame('pts', '25')];
  const result = deferOlderFrames(pending, '2026-11-28T08:00:15Z');
  assert.equal(result.deferred, 2);
  assert.deepEqual(result.immediate, [pending[1], pending[2], pending[4]]);
});

test('a late response updates the baseline without replacing a newer reading', () => {
  const reading = (seconds: string, votes: number): LiveReading => ({
    raceId: 'taipei', source: 'pts', capturedAt: `2026-11-28T08:00:${seconds}Z`, votes: { '甲': votes },
  });
  const original = reading('05', 50);
  const newest = reading('15', 100);
  const delayed = reading('10', 110);
  let state = compareLiveReading(newest, original);
  assert.equal(state.newest.decreased, undefined);
  state = compareLiveReading(delayed, state.newest, state.previous);
  assert.equal(state.newest, newest);
  assert.deepEqual(state.newest.decreased, ['甲']);
  state = compareLiveReading(reading('01', 150), state.newest, state.previous);
  assert.equal(state.previous, delayed);
});

test('uses verified replay alignment only without a screen clock and bounds the first hour', () => {
  const config = { election: '2022-11-26', window: { start: '16:00:00', end: '17:00:00' } };
  const replay = { videoId: 'fixture', startOffset: 120, startDelaySeconds: 390, alignedClock: true };
  assert.equal(rehearsalReadingClock(config, replay, 125), '16:06:35');
  assert.equal(rehearsalReadingClock(config, replay, 125, '16:10'), '16:10');
  assert.equal(rehearsalReadingClock(config, replay, 125, '17:00'), undefined);
  assert.equal(rehearsalReadingClock(config, replay, 125, '15:59:59'), undefined);
  assert.equal(rehearsalReadingClock(config, replay, 119), undefined);
  assert.equal(rehearsalReadingClock(config, replay, 3330), undefined);
  assert.equal(rehearsalReadingClock(config, { ...replay, alignedClock: false }, 125), undefined);
});
