import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readEditions } from '../src/research.ts';

test('build-replay-2026 keeps each source last reading per 5-minute slot and drops unknown names', () => {
  const dir = mkdtempSync(join(tmpdir(), 'replay-2026-'));
  const line = (source: string, at: string, votes: Record<string, number>) => JSON.stringify({
    event: { source, at, videoId: 'abcdefghijk', estimatedOffsetSeconds: 120 },
    panels: [{ raceId: '2026-C1-臺北市', status: 'panel-detected', votes }] });
  writeFileSync(join(dir, 'in.jsonl'), [
    line('ttv', '2026-11-28T08:01:00Z', { 蔣萬安: 10, 沈伯洋: 9 }),
    line('ttv', '2026-11-28T08:04:00Z', { 蔣萬安: 20, 沈伯洋: 18, 路人: 5 }),
    line('ctv', '2026-11-28T08:06:00Z', { 蔣萬安: 30 }),
  ].join('\n'));
  execFileSync(process.execPath, ['scripts/build-replay-2026.ts', join(dir, 'in.jsonl'), join(dir, 'out.json')]);
  const [edition] = readEditions(JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8')));
  assert.equal(edition.phase, 'collecting');
  const replay = edition.districts![0].replay!;
  assert.deepEqual([edition.districts![0].id, replay.start, replay.end], ['c1-63000', '16:00:00', '16:05:00']);
  assert.deepEqual(replay.observations.map(entry => [entry.source, entry.target, entry.votes]),
    [['ttv', '16:00:00', { 蔣萬安: 20, 沈伯洋: 18 }], ['ctv', '16:05:00', { 蔣萬安: 30 }]]);
  assert.equal(replay.observations[0].evidenceUrl, 'https://www.youtube.com/watch?v=abcdefghijk&t=120s');
});
