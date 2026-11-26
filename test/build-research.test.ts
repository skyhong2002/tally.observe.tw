import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildResearch } from '../scripts/build-research.ts';
import type { Replay } from '../src/replay.ts';
import { assembleEditions } from '../src/research.ts';

test('網站列出官方選區，保留臺北回放及 2026 選前狀態', () => {
  const replay: Replay = JSON.parse(readFileSync('data/replay.json', 'utf8'));
  const [archive, live] = assembleEditions(replay, buildResearch(replay).editions);
  assert.equal(archive.districts?.length, 237);
  assert.ok(archive.districts?.some(district => district.name === '嘉義市' && district.election.includes('12/18')));
  const taipei = archive.districts?.find(district => district.id === 'taipei-mayor');
  assert.equal(taipei?.candidates?.length, 12);
  assert.equal(taipei?.replay, replay);
  assert.ok(archive.sources?.some(source => source.id === 'tvbs-web-2022' && source.kind === 'media-web'));
  assert.equal(live.phase, 'preparation');
  assert.ok(live.districts?.some(district => district.id === 'taipei-mayor' && !district.replay));
  assert.ok(live.sources?.some(source => source.id === 'newtalk-web-2026' && source.availability === 'preparation'));
});
