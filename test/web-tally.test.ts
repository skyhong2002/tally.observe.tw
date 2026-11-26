import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { parseWebTally, webSources } from '../src/web-tally.ts';

const district = '台北市';
const duringCounting = '2026-11-28T08:01:03.000Z';
const beforeCounting = '2026-11-27T08:00:00.000Z';
const script = fileURLToPath(new URL('../scripts/web-tally.ts', import.meta.url));

// Synthetic values in the field shapes of the verified public responses.
const archiveFixture = { voteCountingList: [{ data: {
  year: '2022', roleId: '1', roleName: '縣市長', status: 'FINISHED', updateDateTime: 1669470000000,
  byDistrict: [{
    districtId: '1', districtName: district,
    candidates: [{ no: '01', profileName: '測試甲', votes: 123 }],
  }],
} }] };

function countingFixture() {
  return {
    status: true as boolean,
    result: {
      meta: { eventCode: '2026-local', eventStatus: 'running', recommendedPollSeconds: 30 },
      cities: [{
        areaCode: '63000', areaName: district, contestCode: 'mayor-63000',
        contestStatus: 'counting', snapshotId: 'fixture-1' as string | null,
        sourceUpdatedAt: '2026-11-28T16:01:02.1234567+08:00' as string | null,
        health: 'healthy', isStale: false, summary: { candidateCount: 2, reportingRate: 1 as number | null },
        options: [
          { optionType: 'candidate', candidateName: '測試甲', ballotNumber: 1, votes: 123 as number | null },
          { optionType: 'candidate', candidateName: '測試乙', ballotNumber: 2, votes: 0 as number | null },
        ],
      }],
    },
  };
}

function parseNewtalk(fixture: ReturnType<typeof countingFixture>, capturedAt = duringCounting) {
  return parseWebTally('newtalk-web-2026', district, JSON.stringify(fixture), capturedAt);
}

test('labels the TVBS finished feed as archive and preserves the publisher timestamp as feed metadata', () => {
  const input = JSON.stringify(archiveFixture);
  const result = parseWebTally('tvbs-web-2022', district, input, beforeCounting);
  assert.equal(result.status, 'archive-result');
  if (result.status !== 'archive-result') return;
  assert.equal(result.sourceUpdatedAt, new Date(1669470000000).toISOString());
  assert.equal(result.sourceTimeScope, 'feed');
  assert.equal(result.district, district);
  assert.deepEqual(result.candidates, [{ name: '測試甲', ballotNumber: 1, votes: 123 }]);
  assert.equal(parseWebTally('tvbs-web-2022', '臺北市', input, beforeCounting).status, 'district-not-found');
  assert.equal(parseWebTally('tvbs-web-2022', district, input.replace('FINISHED', 'RUNNING'), beforeCounting).status,
    'needs-review');
});

test('reports the Newtalk pre-election response without converting null votes into zeros', () => {
  const fixture = countingFixture();
  fixture.result.meta.eventStatus = 'default';
  fixture.result.meta.recommendedPollSeconds = 300;
  const city = fixture.result.cities[0];
  city.contestStatus = 'default';
  city.snapshotId = null;
  city.sourceUpdatedAt = null;
  city.options.forEach(option => { option.votes = null; });
  assert.deepEqual(parseNewtalk(fixture, beforeCounting), {
    status: 'not-started', reason: 'publisher-has-no-district-snapshot', recommendedPollSeconds: 300,
  });
  city.options[0].votes = 0;
  assert.equal(parseNewtalk(fixture, beforeCounting).status, 'needs-review');
});

test('extracts a synthetic Newtalk district snapshot with an explicit zero and the original publisher clock', () => {
  const fixture = countingFixture();
  const result = parseNewtalk(fixture);
  assert.equal(result.status, 'observed');
  if (result.status !== 'observed') return;
  assert.equal(result.districtId, '63000');
  assert.equal(result.sourceSnapshotId, 'fixture-1');
  assert.equal(result.sourceUpdatedAt, '2026-11-28T08:01:02.123Z');
  assert.equal(result.sourceUpdatedAtRaw, '2026-11-28T16:01:02.1234567+08:00');
  assert.deepEqual(result.candidates, [
    { name: '測試甲', ballotNumber: 1, votes: 123 },
    { name: '測試乙', ballotNumber: 2, votes: 0 },
  ]);
  assert.equal(parseNewtalk(fixture, beforeCounting).status, 'needs-review');
});

test('rejects stale, ambiguous, incomplete and unexpected live responses without returning a tally', () => {
  const stale = countingFixture();
  stale.result.cities[0].isStale = true;
  assert.deepEqual(parseNewtalk(stale), { status: 'unavailable', reason: 'publisher-marked-stale' });

  const cases: Array<(fixture: ReturnType<typeof countingFixture>) => void> = [
    fixture => { fixture.result.meta.eventCode = '2022-local'; },
    fixture => { fixture.result.cities.push(fixture.result.cities[0]); },
    fixture => { fixture.result.cities[0].options.pop(); },
    fixture => { fixture.result.cities[0].options[1].ballotNumber = 1; },
    fixture => { fixture.result.cities[0].options[1].votes = -1; },
    fixture => { fixture.result.cities[0].options[1].votes = null; },
    fixture => { fixture.result.cities[0].sourceUpdatedAt = '2026-11-28T16:01:02'; },
    fixture => { fixture.result.cities[0].sourceUpdatedAt = '2026-11-31T16:01:02+08:00'; },
    fixture => {
      const city = fixture.result.cities[0];
      city.summary.reportingRate = null;
      city.options[0].votes = 0;
    },
  ];
  for (const mutate of cases) {
    const fixture = countingFixture();
    mutate(fixture);
    const result = parseNewtalk(fixture);
    assert.equal(result.status, 'needs-review');
    assert.equal('candidates' in result, false);
  }
});

test('requires recognition of the election-specific page and never mines arbitrary HTML for votes', () => {
  const preview = '<li class="before1128"><a aria-disabled="true">開票實況</a></li>';
  assert.equal(parseWebTally('ltn-web-2026', district, preview, beforeCounting).status, 'not-started');
  assert.equal(parseWebTally('ltn-web-2026', district, preview, duringCounting).status, 'needs-review');
  const unrelated = '<table><tr><td>台北市</td><td>測試甲</td><td>42</td></tr></table>';
  assert.equal(parseWebTally('ltn-web-2026', district, unrelated, duringCounting).status, 'needs-review');
});

function temporaryDirectory(t: TestContext): string {
  const scratch = fileURLToPath(new URL('../scratch/', import.meta.url));
  mkdirSync(scratch, { recursive: true, mode: 0o700 });
  const directory = mkdtempSync(join(scratch, 'web-tally-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function cli(cwd: string, args: string[], mockFetch?: string) {
  const mock = mockFetch ? ['--import', `data:text/javascript,${encodeURIComponent(mockFetch)}`] : [];
  return spawnSync(process.execPath, [...mock, script, ...args], { cwd, encoding: 'utf-8', timeout: 10_000 });
}

test('captures a single anonymous request and replays only matching local evidence', t => {
  const cwd = temporaryDirectory(t);
  const fixture = JSON.stringify(archiveFixture);
  const fetch = `
    let called = false;
    globalThis.fetch = async (url, options) => {
      if (called || url !== ${JSON.stringify(webSources['tvbs-web-2022'].dataUrl)} ||
        options.method !== 'GET' || options.redirect !== 'manual' || options.credentials !== 'omit' ||
        Object.keys(options.headers).some(name => /cookie|authorization/i.test(name))) {
        throw new Error('unexpected request');
      }
      called = true;
      return new Response(${JSON.stringify(fixture)}, {
        headers: {'content-type': 'application/json', 'set-cookie': 'synthetic-cookie=never-save'}
      });
    };`;
  const captured = cli(cwd, ['capture', '--source', 'tvbs-web-2022', '--district', district], fetch);
  assert.equal(captured.status, 0, captured.stderr);
  const result = JSON.parse(captured.stdout);
  assert.equal(result.status, 'archive-result');
  assert.equal(result.mode, 'capture');
  assert.equal(result.channel, 'web');
  const manifest = join(cwd, result.evidencePath);
  const raw = join(dirname(manifest), 'response.raw');
  assert.equal(statSync(dirname(manifest)).mode & 0o777, 0o700);
  assert.equal(statSync(raw).mode & 0o777, 0o600);
  assert.equal(readFileSync(raw, 'utf-8'), fixture);
  assert.doesNotMatch(readFileSync(manifest, 'utf-8'), /synthetic-cookie/);

  const replayed = cli(cwd, ['replay', '--evidence', manifest],
    'globalThis.fetch = () => { throw new Error("unexpected network"); };');
  assert.equal(replayed.status, 0, replayed.stderr);
  const local = JSON.parse(replayed.stdout);
  assert.deepEqual(local, { ...result, mode: 'replay', evidencePath: manifest });

  writeFileSync(raw, fixture.replace('123', '124'));
  const tampered = cli(cwd, ['replay', '--evidence', manifest]);
  assert.equal(tampered.status, 1);
  assert.match(tampered.stderr, /SHA-256/);
});

test('preserves HTTP and byte limit failures without recording a partial response', t => {
  const cwd = temporaryDirectory(t);
  const cases = [
    [`new Response(null, {status: 302, headers: {location: 'https://example.invalid/'}})`, 'redirect'],
    [`new Response(null, {status: 429, headers: {'retry-after': '60'}})`, 'http-error'],
    [`new Response(new Uint8Array(1024 * 1024 + 1))`, 'body-too-large'],
  ];
  for (const [expression, reason] of cases) {
    const command = cli(cwd, ['capture', '--source', 'newtalk-web-2026', '--district', district],
      `globalThis.fetch = async () => ${expression};`);
    assert.equal(command.status, 0, command.stderr);
    const result = JSON.parse(command.stdout);
    assert.equal(result.status, 'unavailable');
    assert.equal(result.reason, reason);
    if (result.response.status === 429) assert.equal(result.response.retryAfter, '60');
    const evidencePath = join(cwd, result.evidencePath);
    assert.equal(JSON.parse(readFileSync(evidencePath, 'utf-8')).body, null);
    assert.throws(() => statSync(join(dirname(evidencePath), 'response.raw')), { code: 'ENOENT' });
  }
});

test('labels fixture results with no capture time even when a synthetic tally is parsed', t => {
  const cwd = temporaryDirectory(t);
  const sample = join(cwd, 'synthetic.json');
  writeFileSync(sample, JSON.stringify(countingFixture()));
  const command = cli(cwd, ['fixture', '--source', 'newtalk-web-2026', '--district', district, '--file', sample]);
  assert.equal(command.status, 0, command.stderr);
  const result = JSON.parse(command.stdout);
  assert.equal(result.status, 'observed');
  assert.equal(result.mode, 'fixture');
  assert.equal(result.capturedAt, null);
  assert.equal(result.evidencePath, null);
  assert.throws(() => statSync(join(cwd, 'scratch')), { code: 'ENOENT' });
});
