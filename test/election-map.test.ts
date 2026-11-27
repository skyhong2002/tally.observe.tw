import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

type Region = {
  id: string; name: string; shape?: string; referendum?: number[];
  contests?: Record<string, [number, number, boolean][]>; combined?: boolean; reportedWith?: string;
};
function mapData<T>(name: string): T {
  return JSON.parse(readFileSync(`public/map/${name}.json`, 'utf8')) as T;
}

test('map links the official mayor, council and referendum results at the village level', () => {
  const atlas = mapData<{ counties: Region[]; national: Region; races: Record<string, { district: string; date: string }> }>('taiwan');
  assert.equal(atlas.counties.length, 22);
  assert.ok(atlas.counties.every(region => region.shape));
  assert.equal(atlas.counties.flatMap(county => mapData<Region[]>(county.id)).length, 368);
  assert.equal(Object.keys(atlas.races).length, 237);
  assert.deepEqual(atlas.national.referendum, [5647102, 5016427, 682403, 19239392]);

  const taipei = atlas.counties.find(region => region.name === '臺北市')!;
  const songshan = mapData<Region[]>(taipei.id).find(region => region.name === '松山區')!;
  const village = mapData<Region[]>(songshan.id).find(region => region.name === '莊敬里')!;
  assert.deepEqual(village.referendum, [1292, 1332, 130, 4229]);
  assert.equal(village.contests?.['2022-C1-63_000']?.length, 12);
  assert.ok(village.contests?.['2022-T1-T1-63_000-03']?.length);
  assert.ok(village.contests?.['2022-T1-T2-63_000-07']?.length);
  assert.equal(atlas.races['2022-C2-10_020-2022-12-18'].date, '2022-12-18');
});

test('map preserves official combined results and resolves legacy village glyphs', () => {
  const villages = mapData<Region[]>('09007010');
  const village = villages.find(region => region.name === '復興村')!;
  const report = villages.find(region => region.id === village.reportedWith);
  assert.ok(village.shape);
  assert.equal(village.referendum, undefined);
  assert.equal(report?.name, '復興村、福沃村');
  assert.ok(report?.combined && report.referendum);
  const wanHua = mapData<Region[]>('63000070');
  const tangbu = wanHua.find(region => region.name === '糖廍里')!;
  assert.ok(tangbu.shape && tangbu.referendum && tangbu.contests?.['2022-C1-63_000']);
});
