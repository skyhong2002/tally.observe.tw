import { councilPartyLead } from '../src/council-seats.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createRosterLoader, candidateInfo, councilBook, COUNCIL_CITIES, councilRacesOf, districtLabel, groupByCity, markWinners } from '../src/council-board.ts';
import { summarizeRace } from '../src/live-board.ts';
import type { RosterFile } from '../src/map-2026.ts';

test('groupByCity puts the six municipalities first and sorts districts by number', () => {
  const groups = groupByCity(['2026-T2-宜蘭縣-02', '2026-T1-臺北市-10', '2026-T1-臺北市-02', '2026-T1-新北市-01', '2026-C1-臺北市', '2026-T2-宜蘭縣-01', '2026-T1-臺北市-02']);
  assert.deepEqual([...groups.keys()], ['臺北市', '新北市', '宜蘭縣']);
  assert.deepEqual(groups.get('臺北市'), ['2026-T1-臺北市-02', '2026-T1-臺北市-10']);
  assert.deepEqual(groups.get('宜蘭縣'), ['2026-T2-宜蘭縣-01', '2026-T2-宜蘭縣-02']);
});

test('councilRacesOf lists every roster council district of the city in order', () => {
  const roster = JSON.parse(readFileSync(new URL('../data/roster-2026/65000.json', import.meta.url), 'utf8')) as RosterFile;
  const races = councilRacesOf(roster, '新北市');
  assert.equal(races.length, 13);
  assert.deepEqual(races.map(race => race.id.slice(-2)), ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13']);
  assert.equal(COUNCIL_CITIES.length, 22);
});

test('markWinners marks the top seats by median votes', () => {
  const snapshot = { contests: [], samples: [], latest: [
    { source: 'a', raceId: 'r', capturedAt: '2026-11-28T09:00:00Z', votes: { 甲: 100, 乙: 300, 丙: 200, 丁: 50 } },
    { source: 'b', raceId: 'r', capturedAt: '2026-11-28T09:01:00Z', votes: { 甲: 120, 乙: 280, 丙: 210, 丁: 40 } },
  ] };
  const summary = summarizeRace(snapshot, { id: 'r', city: '臺北市', choices: ['甲', '乙', '丙', '丁', '戊'] });
  const rows = markWinners(summary.rows, 2);
  assert.deepEqual(rows.map(row => [row.name, row.elected]), [['乙', true], ['丙', true], ['甲', false], ['丁', false], ['戊', false]]);
  assert.equal(rows.at(-1)!.votes, undefined);
});

test('markWinners marks nobody before counting or when seats are unknown', () => {
  const rows = [{ name: '甲', votes: 0, reported: 1, leader: false }, { name: '乙', reported: 0, leader: false }];
  assert.ok(markWinners(rows, 1).every(row => !row.elected));
  assert.ok(markWinners([{ name: '甲', votes: 5, reported: 1, leader: true }], 0).every(row => !row.elected));
});

test('districtLabel and candidateInfo read the CEC meta', () => {
  assert.equal(districtLabel('2026-T1-新北市-12', { url: 'https://vote.cec.gov.tw/2026-local/zh-TW/T2/65000120000000000.html' }), '第12選舉區・平地原住民');
  assert.equal(districtLabel('2026-T1-臺北市-03'), '第3選舉區');
  const meta = { candidates: { 甲: { no: 1, party: '中國國民黨' }, 'Masaw Moto': { no: 2, party: '民主進步黨' } } };
  assert.deepEqual(candidateInfo({ c: ['甲', 'Masaw．Moto'] }, 'Masaw．Moto', meta), { no: 2, party: '民主進步黨' });
  assert.deepEqual(candidateInfo({ c: ['甲'] }, '甲'), { no: 1 });
});

test('councilBook gives the shared card ballot numbers and parties', () => {
  const race = { id: '2026-T1-臺北市-01', s: 'T1', t: '', c: ['甲', '乙'], n: [3, 5] };
  assert.deepEqual(councilBook(race, { seats: 1, url: '', candidates: { 甲: { no: 3, party: '民主進步黨' } } }),
    { 甲: { race: race.id, no: 3, party: '民主進步黨' }, 乙: { race: race.id, no: 5, party: null } });
});

test('a failed roster request can be retried, concurrent requests share a successful response', async () => {
  let calls = 0;
  const roster = { version: 1, election: '2026-11-28', races: [] };
  const load = createRosterLoader(async () => {
    calls++;
    if (calls === 1) return new Response(null, { status: 503 });
    return Response.json(roster);
  });
  assert.equal(await load('63000'), undefined);
  const second = load('63000');
  assert.equal(second, load('63000'));
  assert.deepEqual(await second, roster);
  assert.deepEqual(await load('63000'), roster);
  assert.equal(calls, 2);
});

test('a tied final seat is not assigned by roster order', () => {
  const rows = [120, 90, 90, 60].map((votes, i) => ({ name: String(i), votes, reported: 1, leader: i === 0 }));
  assert.deepEqual(markWinners(rows, 2).map(row => row.elected), [true, false, false, false]);
  assert.deepEqual(markWinners(rows, 3).map(row => row.elected), [true, true, true, false]);
});

test('an unresolved final seat does not discard clear seats or imply a party lead', () => {
  const district = (votes: number[], seats: number, party: string) => ({
    rows: votes.map((votes, i) => ({ name: String(i), votes, reported: 1, leader: i === 0 })),
    seats, candidates: Object.fromEntries(votes.map((_, i) => [String(i), { party }])),
  });
  const tied = district([120, 100, 90, 90], 3, '甲');
  const other = district([200, 50], 1, '乙');
  assert.equal(councilPartyLead([tied, other]), undefined);
  assert.equal(councilPartyLead([tied, other, district([100], 1, '甲')])?.party, '甲');
  assert.equal(councilPartyLead([other])?.margin, .5);
});

test('council cards and party shading agree by ballot number despite different name separators', () => {
  const id = '2026-T2-示例縣-13';
  const official = { raceId: id, city: '', url: '', stationsReported: 1, stationsTotal: 1, candidates: [
    { name: '乙', no: 5, votes: 100, share: 10, party: '乙黨' },
    { name: '甲･甲', no: 3, votes: 900, share: 90, party: '甲黨' },
  ] };
  const race = { id, city: '', choices: ['甲．甲', '乙'], n: [3, 5] };
  const candidates = { '甲･甲': { no: 3, party: '舊黨' }, 乙: { no: 5, party: '乙黨' } };
  for (const contests of [[], [{ id, label: '', choices: race.choices }]]) {
    const { rows } = summarizeRace({ contests, samples: [], latest: [] }, race, official);
    assert.deepEqual(markWinners(rows, 1).map(row => [row.votes, row.elected]), [[900, true], [100, false]]);
    assert.equal(councilPartyLead([{ rows, seats: 1, candidates }])?.party, '甲黨');
  }
});
