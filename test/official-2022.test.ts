import { deepEqual, equal, ok } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { calculateOfficialCoverage } from '../src/official-coverage.ts';
import type { OfficialObservation } from '../src/official-coverage.ts';
import type { OfficialPopulation } from '../src/official-types.ts';
import { validate } from '../src/replay.ts';
import type { Replay } from '../src/replay.ts';

const population: OfficialPopulation = JSON.parse(
  readFileSync(new URL('../data/official-2022.json', import.meta.url), 'utf8'),
);
const { districts } = population;
const taipeiId = '2022-11-26/mayor/63000/00';
const regularElection = '2022-11-26';
const chiayiMayorElection = '2022-12-18';

test('official population includes all county, office, district category and date keys', () => {
  deepEqual(population.counts, {
    counties: 22,
    mayor: 22,
    council: { geographic: 160, 'plains-indigenous': 22, 'mountain-indigenous': 33 },
    councilSeats: 910,
    candidates: 1771,
  });
  equal(districts.length, 237);
  equal(new Set(districts.map(row => row.id)).size, 237);
  const report = calculateOfficialCoverage(population, []);
  deepEqual(report.byDate[regularElection].districts, { covered: 0, total: 236 });
  deepEqual(report.byDate[chiayiMayorElection], {
    districts: { covered: 0, total: 1 },
    candidates: { covered: 0, total: 5 },
  });

  for (const [county, councilCount] of [['金門縣', 3], ['連江縣', 4], ['嘉義市', 2]] as const) {
    const local = districts.filter(row => row.county === county);
    deepEqual(local.filter(row => row.office === 'council').map(row => row.number),
      Array.from({ length: councilCount }, (_, index) => index + 1));
    ok(local.filter(row => row.office === 'council').every(row =>
      row.date === regularElection && row.category === 'geographic'));
    deepEqual(local.filter(row => row.office === 'mayor').map(row => row.date),
      [county === '嘉義市' ? chiayiMayorElection : regularElection]);
  }
  equal(districts.find(row => row.county === '金門縣' && row.number === 1)?.scope, '金城鎮、金寧鄉、烏坵鄉');
  const hsinchu = districts.find(row => row.county === '新竹市' && row.number === 1);
  equal(hsinchu?.scope.split('、').length, 36);
  ok(hsinchu?.scope.endsWith('錦華里、復興里'));
});

test('existing Taipei replay covers one district and three candidates without borrowing other panels', () => {
  const replay: Replay = JSON.parse(readFileSync(new URL('../data/replay.json', import.meta.url), 'utf8'));
  validate(replay);
  const observations: OfficialObservation[] = replay.observations.map(row => ({
    ...row,
    date: replay.date,
    panel: row.status === 'observed' ? {
      kind: 'candidate-tally', scope: 'district-total', office: 'mayor', county: replay.district,
    } : undefined,
  }));
  const report = calculateOfficialCoverage(population, observations);
  deepEqual(report.coveredDistrictIds, [taipeiId]);
  deepEqual(report.overall, { districts: { covered: 1, total: 237 }, candidates: { covered: 3, total: 1771 } });
  deepEqual(report.byOffice.mayor.districts, { covered: 1, total: 22 });
  deepEqual(report.byOffice.council.districts, { covered: 0, total: 215 });
  deepEqual(report.byCounty['63000'].districts, { covered: 1, total: 9 });
  equal(report.bySource.ttv.candidates.covered, 3);
  equal(report.bySource.ctv.candidates.covered, 2);
  equal(report.bySource.cec.candidates.covered, 3);
  equal(report.matched.length, 16);
  equal(report.skipped.length, 23);
  deepEqual(report.review, []);
});

test('coverage requires a verified district-total panel, actual election date and known candidate evidence', () => {
  const panel = { kind: 'candidate-tally', scope: 'district-total', office: 'mayor', county: '台北市' } as const;
  const observed = {
    source: 'review', date: regularElection, status: 'observed',
    panelLabel: '台北市長', panel, votes: { 蔣萬安: 0 },
  } satisfies OfficialObservation;
  const ambiguous = { ...observed, panelLabel: '花蓮縣平地原住民議員',
    panel: { ...panel, office: 'council', county: '花蓮縣', category: 'plains-indigenous' },
  };
  const unique = { ...observed, panelLabel: '台北市山地原住民議員', votes: undefined, votesByNumber: { '1': 0 },
    panel: { ...panel, office: 'council', category: 'mountain-indigenous' },
  };
  const report = calculateOfficialCoverage(population, [
    observed,
    observed,
    { ...observed, votes: { 蔣萬安: 20, 姓名誤讀: 1 } },
    { ...observed, votes: {} },
    { ...observed, panel: { ...panel, scope: 'village' } },
    { ...observed, panel: { ...panel, county: '嘉義' } },
    { ...observed, panel: { ...panel, county: '嘉義市' } },
    ambiguous,
    unique,
    { ...unique, panel: { ...unique.panel, districtNumber: 7 } },
    { ...observed, source: 'unavailable', status: 'pending', votes: undefined },
  ]);
  deepEqual(report.overall, { districts: { covered: 2, total: 237 }, candidates: { covered: 2, total: 1771 } });
  deepEqual(report.review.map(row => row.reason), [
    'unknown-candidate', 'invalid-votes', 'unverified-panel', 'unknown-district',
    'wrong-election-date', 'ambiguous-district', 'unknown-district',
  ]);
  deepEqual(report.review[4].possibleDistrictIds, ['2022-12-18/mayor/10020/00']);
  equal(report.review[5].possibleDistrictIds?.length, 3);
  deepEqual(report.review[5].observation, ambiguous);
  deepEqual(report.byCouncilCategory['mountain-indigenous'].districts, { covered: 1, total: 33 });
  deepEqual(report.bySource.unavailable.districts, { covered: 0, total: 237 });
});

test('嘉義市 mayor and council can be covered only on their respective dates', () => {
  const mayor = {
    source: 'review', date: chiayiMayorElection, status: 'observed', panelLabel: '嘉義市長',
    panel: { kind: 'candidate-tally', scope: 'district-total', office: 'mayor', county: '嘉義市' },
    votes: { 黃敏惠: 0 },
  } satisfies OfficialObservation;
  const council = {
    ...mayor, date: regularElection, panelLabel: '嘉義市議員第2選舉區',
    panel: { ...mayor.panel, office: 'council', districtNumber: 2 },
    votes: undefined, votesByNumber: { '1': 1 },
  } satisfies OfficialObservation;
  const report = calculateOfficialCoverage(population, [mayor, council, { ...council, date: chiayiMayorElection }]);
  deepEqual(report.coveredDistrictIds, ['2022-11-26/council/10020/02', '2022-12-18/mayor/10020/00']);
  deepEqual(report.review.map(row => row.reason), ['wrong-election-date']);
});
