import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { COUNCIL_CITIES, ballotNumber, councilDistrictsOf, ownRaces, racesFor, reportingRaces } from '../src/map-2026.ts';
import type { RosterFile } from '../src/map-2026.ts';

type Region = { id: string; name: string; contests?: Record<string, unknown> };
const json = <T>(path: string) => JSON.parse(readFileSync(path, 'utf8')) as T;
const roster = (name: string) => json<RosterFile>(`data/roster-2026/${name}.json`).races;
const ids = (races: { id: string }[]) => races.map(race => race.id);

test('the offline county directory maps all atlas labels to the same roster and township files', () => {
  const { counties } = json<{ counties: Region[] }>('public/map/taiwan.json');
  assert.deepEqual(new Map(COUNCIL_CITIES), new Map(counties.map(c => [c.name, c.id])));
  for (const [, code] of COUNCIL_CITIES) {
    assert.ok(roster(code).length);
    assert.ok(json<Region[]>(`public/map/${code}.json`).length);
  }
});

test('national roster lists all 22 county mayor races and the referendum', () => {
  const national = roster('national');
  assert.equal(racesFor(national, {}, 'mayor').length, 22);
  assert.deepEqual(racesFor(national, {}, 'council'), []);
  assert.deepEqual(ids(racesFor(national, {}, 'referendum')), ['2026-referendum-22']);
  const taipei = national.find(race => race.id === '2026-C1-臺北市')!;
  assert.equal(ballotNumber(taipei, '蔣萬安'), 5);
});

test('county level shows the mayor race and every council district', () => {
  const taipei = roster('63000');
  assert.deepEqual(ids(racesFor(taipei, { county: '臺北市' }, 'mayor')), ['2026-C1-臺北市']);
  assert.equal(racesFor(taipei, { county: '臺北市' }, 'council').length, 8);
});

test('township and village levels pick their council district, chiefs and representatives', () => {
  const atlas = json<{ counties: Region[] }>('public/map/taiwan.json');
  const newTaipei = atlas.counties.find(county => county.name === '新北市')!;
  const tamsui = json<Region[]>(`public/map/${newTaipei.id}.json`).find(town => town.name === '淡水區')!;
  const districts = councilDistrictsOf(Object.keys(tamsui.contests ?? {}));
  const races = roster(newTaipei.id);
  const council = racesFor(races, { county: '新北市', town: '淡水區', councilDistricts: districts }, 'council');
  assert.ok(council.some(race => race.id === '2026-T1-新北市-01'));
  assert.ok(council.every(race => race.s === 'T1' || race.a === '淡水區'));
  const village = json<Region[]>(`public/map/${tamsui.id}.json`)[0];
  const mayor = racesFor(races, { county: '新北市', town: '淡水區', village: village.name, councilDistricts: districts }, 'mayor');
  assert.equal(mayor[0].id, `2026-里長-新北市淡水區${village.name}`);
  assert.equal(mayor.at(-1)!.id, '2026-C1-新北市');
  assert.deepEqual(ids(ownRaces(races, { county: '新北市', town: '淡水區', village: village.name }, 'mayor')), [mayor[0].id]);

  const wulai = racesFor(races, { county: '新北市', town: '烏來區', councilDistricts: [] }, 'mayor');
  assert.deepEqual(ids(wulai), ['2026-區長-新北市烏來區', '2026-C1-新北市']);
  assert.ok(racesFor(races, { county: '新北市', town: '烏來區', councilDistricts: [] }, 'council').some(race => race.s === '區民代表'));
});

test('council district numbers come from 2022 race ids', () => {
  assert.deepEqual(councilDistrictsOf(['2022-C1-63_000', '2022-T1-T1-63_000-03', '2022-T1-T2-63_000-07', '2022-T2-T3-10_002-12']), ['03', '07', '12']);
});

test('reporting races ignore readings without votes', () => {
  const reading = (raceId: string, votes: Record<string, number>) => ({ source: 'cec', raceId, capturedAt: '2026-11-28T08:10:00Z', votes });
  const set = reportingRaces({ latest: [reading('2026-C1-臺北市', { 蔣萬安: 5 })], samples: [reading('2026-C2-金門縣', {})] });
  assert.deepEqual([...set], ['2026-C1-臺北市']);
});

test('racesFor local mode lists the village chief, township head and representatives together', async () => {
  const { racesFor } = await import('../src/map-2026.ts');
  const races = [
    { id: '2026-C2-花蓮縣', s: 'C2', t: '', c: [] },
    { id: '2026-鄉長-花蓮縣新城鄉', s: '鄉長', t: '', c: [], a: '新城鄉' },
    { id: '2026-鄉民代表-花蓮縣新城鄉-01', s: '鄉民代表', t: '', c: [], a: '新城鄉' },
    { id: '2026-村長-花蓮縣新城鄉新城村', s: '村長', t: '', c: [], a: '新城鄉新城村' },
    { id: '2026-鎮長-花蓮縣鳳林鎮', s: '鎮長', t: '', c: [], a: '鳳林鎮' },
  ];
  const ids = (place: object) => racesFor(races, place, 'local').map(race => race.id);
  assert.deepEqual(ids({}), []);
  assert.deepEqual(ids({ county: '花蓮縣' }), ['2026-鄉長-花蓮縣新城鄉', '2026-鎮長-花蓮縣鳳林鎮']);
  assert.deepEqual(ids({ county: '花蓮縣', town: '新城鄉', village: '新城村' }),
    ['2026-村長-花蓮縣新城鄉新城村', '2026-鄉長-花蓮縣新城鄉', '2026-鄉民代表-花蓮縣新城鄉-01']);
});
