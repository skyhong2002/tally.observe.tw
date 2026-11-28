import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { mayorRaceId, parseCecMayorPage, parseCecReferendumPage, parseCecReferendumQuestion, referendumRaceId } from '../src/cec-official.ts';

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

test('parses the CEC referendum pages: counts, progress, turnout and the 1/4-of-electorate share', () => {
  const fixture = (name: string) => readFileSync(new URL(`./fixtures/cec/${name}`, import.meta.url), 'utf8');
  const national = parseCecReferendumPage(fixture('ref-national.html'), referendumRaceId(), '全國', 'u', new Date('2026-11-28T12:00:00Z'));
  assert.deepEqual([national.raceId, national.stationsReported, national.stationsTotal], ['2026-referendum-22', 15405, 18248]);
  assert.deepEqual([national.agree, national.disagree, national.valid, national.invalid, national.ballots], [6150968, 3828804, 9979772, 469336, 10449108]);
  assert.deepEqual([national.turnoutPct, national.electorate, national.agreeOfElectoratePct], [62.69, 20003835, 30.75]);
  assert.equal(national.updatedAt, '2026-11-28T12:07:00.000Z');
  const taipei = parseCecReferendumPage(fixture('ref-taipei.html'), referendumRaceId('臺北市'), '臺北市', 'u');
  assert.deepEqual([taipei.raceId, taipei.agree, taipei.disagree, taipei.stationsTotal], ['2026-referendum-22-臺北市', 804649, 498089, 1790]);
  assert.match(parseCecReferendumQuestion(fixture('ref-question.html'))!, /^你是否支持/);
});
