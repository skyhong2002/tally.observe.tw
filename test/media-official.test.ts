import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseCnaSheet, parseCtiMayors, parseUdnMayors } from '../src/media-official.ts';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/media/${name}`, import.meta.url), 'utf8');

test('中天 national mayor feed becomes ctinews readings per race', () => {
  const readings = parseCtiMayors(JSON.parse(fixture('cti-mayor-national.json')), 'T');
  assert.equal(readings.length, 22);
  const taipei = readings.find(reading => reading.raceId === '2026-C1-臺北市')!;
  assert.equal(taipei.source, 'ctinews');
  assert.equal(taipei.votes['蔣萬安'], 286842);
});

test('聯合 feed yields separate 東森 and 華視 readings with 臺 city names', () => {
  const readings = parseUdnMayors(JSON.parse(fixture('udn-votecounting-first.json')), 'T');
  const ebc = readings.find(reading => reading.source === 'ebc' && reading.raceId === '2026-C1-臺北市')!;
  assert.equal(ebc.votes['蔣萬安'], 315587);
  assert.ok(readings.some(reading => reading.source === 'cts' && reading.raceId === '2026-C1-臺北市'));
});

test('中央社 sheet tab parses into a cna reading', () => {
  const reading = parseCnaSheet(fixture('cna-gviz-taipei.txt'), '台北市長', 'T')!;
  assert.equal(reading.raceId, '2026-C1-臺北市');
  assert.equal(reading.source, 'cna');
  assert.ok(reading.votes['蔣萬安'] > 0);
});
