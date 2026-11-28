import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { mayorRaceId, parseCecMayorPage } from '../src/cec-official.ts';

test('parses a CEC mayor result page into candidates, parties and station progress', () => {
  const html = readFileSync(new URL('./fixtures/cec-tc-63000.html', import.meta.url), 'utf8');
  const race = parseCecMayorPage(html, '臺北市', 'u', new Date('2026-11-28T09:00:00Z'));
  assert.equal(race.raceId, '2026-C1-臺北市');
  assert.equal(race.stationsTotal, 1790);
  assert.equal(race.candidates.length, 6);
  assert.deepEqual(race.candidates[4], { no: 5, name: '蔣萬安', votes: 0, share: 0, party: '中國國民黨' });
  assert.equal(race.updatedAt, '2026-11-28T08:57:00.000Z');
  assert.equal(mayorRaceId('宜蘭縣'), '2026-C2-宜蘭縣');
});
