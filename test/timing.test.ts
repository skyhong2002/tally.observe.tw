import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { Archive, Race, Series } from '../src/timing-contract.ts';
import { analyze, clock, csv, selectRows } from '../src/timing.ts';

function series(t: number[], votes: number[]): Series {
  return { t, votes: { 甲: votes } };
}

function fixture() {
  const race: Race = {
    id: 'r1', city: '甲市', office: '市長', candidates: [{ name: '甲' }, { name: '乙' }],
    cec: series([0, 1, 2], [0, 9, 10]),
    median: series([0, 1, 2], [0, 11, 8]),
    channels: {
      tv: series([3, 0, 1, 1, 5, 7, 7], [13, 0, 22, 9, 10, 20, -1]),
      'tv-api': series([2], [17]),
      wire: { ...series([0], [10]), via: ['a'] },
    },
  };
  const archive: Archive = {
    start: '2026-11-28T16:00:00+08:00', lastMinute: 540, screenEnd: 296,
    sourceNames: { cec: '中選會直播', tv: '電視', 'tv-api': '電視 API' },
    races: [race, { ...race, city: '乙市', id: 'r2', channels: { other: series([2], [42]) } }],
  };
  return { race, archive };
}

test('timing uses published median and CEC snapshots, exact thresholds, ties and first observations', () => {
  const { race, archive } = fixture();
  const rows = analyze(archive, race, '甲', 10);
  assert.deepEqual(rows.map(({ id, kind, hit, delta, previous }) => [id, kind, hit, delta, previous]), [
    ['cec', 'cec', 2, 0, 1],
    ['median', 'median', 1, 1, 0],
    ['tv', 'screen', 3, -1, 1],
    ['tv-api', 'api', 2, 0, null],
    ['wire', 'api', 0, 2, null],
    ['other', 'screen', null, null, null],
  ]);
  assert.equal(rows[0].label, '中選會快照');
  assert.equal(rows[1].drops, 1);
  assert.equal(rows[1].votes, 11);
  assert.equal(rows[5].count, 0);
  assert.equal(rows[5].first, null);
  assert.equal(rows[5].last, null);
});

test('last row per minute wins even when missing, valid zero counts, and drops preserve first hit', () => {
  const { race, archive } = fixture();
  const snapshot = structuredClone(archive);
  const [, , screen] = analyze(archive, race, '甲', 10);
  assert.deepEqual(screen, {
    id: 'tv', label: '電視', kind: 'screen', first: 0, last: 5, count: 4, gaps: [[2, 2], [4, 4]],
    hit: 3, votes: 13, previous: 1, delta: -1, peak: 13, drops: 1,
  });
  assert.deepEqual(archive, snapshot);
});

test('invalid or absent readings leave gaps and a missing comparator never gives a numeric difference', () => {
  const { race, archive } = fixture();
  race.cec = series([-1, 0, 1, 2, 3, 4, 8, 541], [99, 0, -1, NaN, Infinity, 1.2, 8, 99]);
  const [cec, median] = analyze(archive, race, '甲', 10);
  assert.deepEqual(cec.gaps, [[1, 7]]);
  assert.equal(cec.count, 2);
  assert.equal(cec.hit, null);
  assert.equal(cec.peak, 8);
  assert.equal(cec.previous, null);
  assert.equal(median.hit, 1);
  assert.equal(median.delta, null);
  delete race.cec;
  delete race.median;
  assert.ok(analyze(archive, race, '甲', 10).every(row => row.delta === null));
  assert.ok(analyze(archive, race, '乙', 1).every(row => !row.count && row.hit === null));
});

test('source filters retain CEC and reject unknown IDs, with positive safe integer thresholds only', () => {
  const { race, archive } = fixture();
  const rows = analyze(archive, race, '甲', 10);
  const ids = (filter: string) => selectRows(rows, filter).map(row => row.id);
  assert.deepEqual(ids('screen'), ['cec', 'tv', 'other']);
  assert.deepEqual(ids('api'), ['cec', 'tv-api', 'wire']);
  assert.deepEqual(ids('median'), ['cec', 'median']);
  assert.deepEqual(ids('tv-api'), ['cec', 'tv-api']);
  assert.equal(ids('all').length, rows.length);
  assert.throws(() => ids('unknown'), RangeError);
  for (const value of [0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => analyze(archive, race, '甲', value), RangeError);
  }
});

test('CSV preserves signed values, gaps, missing reasons and next-day clocks, and escapes spreadsheet text', () => {
  const { race, archive } = fixture();
  race.channels.next = series([479, 480, 540], [0, 1, 2]);
  archive.sourceNames.next = '=1,"b"\r\n';
  const output = csv(archive, race, '甲', 10, analyze(archive, race, '甲', 10));
  assert.ok(output.startsWith('\uFEFFstart_taipei,'));
  assert.ok(output.includes(',after_gap,3,16:03,13,1,16:01,-1,0,16:00,5,16:05,4,2-2|4-4,1,'));
  assert.ok(output.includes(',first_observation,2,16:02,17,,,0,'));
  assert.ok(output.includes(',no_data,,,,,,,,,,,0,'));
  assert.ok(output.includes(`"'=1,""b""\r\n",screen,not_reached,`));
  assert.ok(output.includes('479,23:59,540,次日 01:00,3,481-539'));
  assert.equal(clock(480), '次日 00:00');
});

test('offline CLI matches the shared CSV and fails closed on invalid selections', () => {
  const { race, archive } = fixture();
  const dir = mkdtempSync(join(tmpdir(), 'timing-'));
  try {
    const file = join(dir, 'mayors.json');
    writeFileSync(file, JSON.stringify(archive));
    const run = (...args: string[]) => spawnSync(process.execPath, ['scripts/timing.ts', file, ...args], { encoding: 'utf8' });
    const result = run('甲市', '甲', '10', 'tv');
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, csv(archive, race, '甲', 10, selectRows(analyze(archive, race, '甲', 10), 'tv')));
    for (const args of [['甲市', '甲', '1e1'], ['甲市', '甲', '10', 'unknown'], ['甲市', '丙', '10'], ['丙市', '甲', '10']]) {
      const bad = run(...args);
      assert.equal(bad.status, 1);
      assert.equal(bad.stdout, '');
      assert.ok(bad.stderr);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
