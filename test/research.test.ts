import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validate } from '../src/replay.ts';
import type { Observation, Replay, Source } from '../src/replay.ts';
import { assembleEditions, evidenceLink, fiveMinuteChanges, readEditions, reviewedTallySeries, sourceLink } from '../src/research.ts';

import type { AuditFrame, District } from '../src/research.ts';

const legacy: Replay = JSON.parse(readFileSync('data/replay.json', 'utf8'));

test('expanded catalogue keeps the public legacy replay and selectable empty districts', () => {
  const districts = [{ id: 'taipei-mayor', name: '臺北市', election: legacy.election }, {
    id: 'new-taipei-mayor', name: '新北市', election: legacy.election,
  }];
  const editions = readEditions({ version: 1, editions: [{ year: 2022, districts }] });
  const [historical, upcoming] = assembleEditions(legacy, editions);
  assert.equal(historical.districts?.[0].replay, legacy);
  assert.equal(historical.districts?.[1].replay, undefined);
  assert.equal(upcoming.phase, 'preparation');
});

test('live evidence may use a public capture URI and a capture clock without a display clock', () => {
  const source: Source = { id: 'web', name: '網站', kind: 'media-web', url: 'https://example.com/', color: '#933d2b', dash: '' };
  const entry: Observation = {
    source: source.id, target: '16:10:00', status: 'observed', panelLabel: '台北市',
    capturedAt: '2022-11-26T08:10:03Z', evidenceUrl: 'https://example.com/capture', votes: { 陳時中: 0 },
  };
  const replay = { ...legacy, sources: [source], observations: [entry] };
  assert.doesNotThrow(() => validate(replay));
  assert.equal(sourceLink(source), 'https://example.com/');
  assert.equal(evidenceLink(source, entry), 'https://example.com/capture');
  assert.throws(() => validate({ ...replay, observations: [{ ...entry, evidenceUrl: undefined }] }), /Missing frame provenance/);
  assert.throws(() => validate({ ...replay, observations: [{ ...entry, evidenceUrl: 'javascript:alert(1)' }] }), /Invalid evidence URL/);
  assert.throws(() => validate({ ...replay, observations: [{ ...entry, capturedAt: '2022-11-26T16:10:03' }] }), /Invalid capture time/);
});

test('both sides of an actual legacy change resolve to the candidate-specific evidence', () => {
  const changes = fiveMinuteChanges(legacy, 'ctv', '陳時中');
  assert.ok(!changes.some(delta => delta.entry.target === '16:50:00'));
  const first = changes[0];
  assert.equal(first.change, 5856);
  assert.equal(evidenceLink(legacy.sources[1], first.previous, '陳時中')?.split('&t=').at(-1), '905s');
  assert.equal(evidenceLink(legacy.sources[1], first.entry, '陳時中')?.split('&t=').at(-1), '1205s');
  const alternate = legacy.observations.find(entry => entry.source === 'cec' && entry.status === 'observed')!;
  assert.equal(evidenceLink(legacy.sources[2], alternate, '陳時中')?.split('&t=').at(-1), '2440s');
});

test('five-minute deltas retain decreases and do not jump over an absent sample or candidate', () => {
  const counts = [8, 3, null, 6, null, 12];
  const observations = counts.flatMap((count, index): Observation[] => {
    const target = `16:${10 + index * 5}:00`;
    if (index === 2) return [];
    return [{
      source: 'ttv', target, screenTime: target, offsetSeconds: 300 * index, status: 'observed',
      panelLabel: '台北市', votes: count === null ? { 黃珊珊: 10 } : { 陳時中: count },
    }];
  });
  const replay = { ...legacy, observations };
  validate(replay);
  assert.deepEqual(fiveMinuteChanges(replay, 'ttv', '陳時中').map(delta => delta.change), [-5]);
  assert.deepEqual(fiveMinuteChanges({ ...replay, intervalSeconds: 60 }, 'ttv', '陳時中'), []);
});


test('cumulative chart deduplicates an exact frame and separates scarce or tied clocks', () => {
  const source = legacy.sources.find(item => item.id === 'ctv')!;
  const frame = (time: string | undefined, offset: number, count: number, basis: AuditFrame['basis'] = 'model'): AuditFrame => ({
    source: source.id, url: `https://www.youtube.com/watch?v=${source.videoId}&t=${offset}s`,
    capturedAt: '2026-11-27T10:00:00Z', screenClock: time, screenClockBasis: 'reviewed', basis, votes: { 陳時中: count },
  });
  const first = legacy.observations.find(entry => entry.source === source.id && entry.target === '16:10:00')!;
  const district: District = {
    id: 'taipei-mayor', name: '臺北市', election: legacy.election,
    replay: { ...legacy, observations: [first] },
    audit: { sourceCount: 1, reviewedSourceCount: 1, frames: [
      frame('16:10', 905, 99), frame('16:13:20', 910, 45),
      frame('16:25', 940, 900), frame('16:25', 950, 850), frame('16:26', 965, 950),
      frame('16:27', 970, 1, 'ocr-proposal'), { ...frame(undefined, 980, 2), estimatedTime: '16:28' },
      { ...frame('16:30', 990, 998), screenClockBasis: 'ocr' },
    ] },
  };
  const series = reviewedTallySeries(district, source, '陳時中');
  assert.deepEqual(series.map(group => group.map(point => point.clock)), [
    ['16:10', '16:13:20'], ['16:25'], ['16:25'], ['16:26'], ['16:30'],
  ]);
  assert.equal(series[0][0].count, first.votes!['陳時中']);
  assert.equal(series.at(-1)?.[0].clockBasis, 'ocr');
  assert.deepEqual(reviewedTallySeries(district, source, '不存在的候選人'), []);
});
