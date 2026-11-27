import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildResearch } from '../scripts/build-research.ts';
import type { Replay } from '../src/replay.ts';
import { assembleEditions, officialReports, reviewedTallySeries } from '../src/research.ts';

test('網站列出官方選區，保留臺北回放及 2026 選前狀態', () => {
  const replay: Replay = JSON.parse(readFileSync('data/replay.json', 'utf8'));
  const [archive, live] = assembleEditions(replay, buildResearch(replay).editions);
  assert.equal(archive.districts?.length, 237);
  assert.ok(archive.districts?.some(district => district.name === '嘉義市' && district.election.includes('12/18')));
  const taipei = archive.districts?.find(district => district.id === 'taipei-mayor');
  assert.equal(taipei?.candidates?.length, 12);
  assert.equal(taipei?.replay, replay);
  assert.equal(taipei.officialResult?.votes['蔣萬安'], 575590);
  assert.ok(archive.districts?.every(district => district.officialResult));
  assert.ok(live.districts?.every(district => district.officialResult === undefined));
  const cecCouncil = archive.districts?.find(district => district.id === '2022-11-26-council-66000-16')?.audit;
  assert.ok(cecCouncil?.frames.some(frame => frame.source === 'cec-municipal-council' &&
    frame.votes?.['古秀英'] === 241 && frame.url.endsWith('&t=6907s')));
  assert.ok(archive.sources?.some(source => source.id === 'tvbs-web-2022' && source.kind === 'media-web'));
  const audit = archive.districts?.find(district => district.id === '2022-11-26-mayor-10013-00')?.audit;
  assert.ok(audit?.frames.some(frame => frame.basis === 'model' && frame.votes?.['周春米'] === 120 &&
    frame.url.endsWith('&t=5340s') && frame.screenClockBasis === 'reviewed'));
  assert.ok(archive.districts?.flatMap(district => district.audit?.frames ?? [])
    .every(frame => frame.basis !== 'ocr-proposal' || frame.votes === undefined));
  assert.equal(live.phase, 'preparation');
  assert.equal(live.districts?.length, 243);
  assert.ok(live.districts?.some(district => district.id === 'taipei-mayor' && !district.replay));
  assert.ok(live.sources?.some(source => source.id === 'newtalk-web-2026' && source.availability === 'preparation'));
});

test('official timeline shows only as-aired evidence and labels unknown votes', () => {
  const replay: Replay = JSON.parse(readFileSync('data/replay.json', 'utf8'));
  const [archive, live] = assembleEditions(replay, buildResearch(replay).editions);
  const taipei = archive.districts?.find(district => district.id === 'taipei-mayor');
  const reports = officialReports(taipei, archive.sources!, '陳時中');
  assert.equal(reports.find(report => report.time === '16:40')?.votes, 0);
  assert.match(reports.find(report => report.time === '16:40')?.url ?? '', /t=2440s$/);
  assert.equal(reports.find(report => report.time === '17:54')?.votes, 11997);
  assert.equal(reports.find(report => report.time === '19:54')?.votes, 373066);
  const rotation = reports.find(report => report.time === '17:57');
  assert.ok(rotation);
  assert.equal(rotation.votes, undefined);
  assert.match(rotation.url ?? '', /t=7041s$/);
  assert.equal(officialReports(taipei, archive.sources!, '施奉先').find(report => report.time === '17:57')?.votes, 18);
  assert.ok(reports.some(report => report.status.includes('其他選區') && report.votes === undefined));
  assert.ok(reports.every(report => report.url?.includes('mBxCcwCju1M')));
  assert.deepEqual(officialReports(live.districts?.[0], live.sources!, '陳時中'), []);
});


test('cumulative chart includes reviewed replay evidence for new feeds and districts without a legacy replay', () => {
  const replay: Replay = JSON.parse(readFileSync('data/replay.json', 'utf8'));
  const [archive] = assembleEditions(replay, buildResearch(replay).editions);
  const district = archive.districts!.find(item => item.id === 'taipei-mayor');
  const source = (id: string) => archive.sources!.find(item => item.id === id)!;
  const official = reviewedTallySeries(district, source('cec'), '陳時中').flat();
  assert.ok(official.some(point => point.clock === '16:40' && point.count === 0 && point.href.endsWith('&t=2440s')));
  assert.ok(official.some(point => point.clock === '19:54' && point.count === 373066));
  const east = reviewedTallySeries(district, source('ebc-news'), '陳時中').flat();
  assert.ok(east.some(point => point.clock === '17:59:35' && point.count === 306148 && point.href.endsWith('&t=14653s')));
  const council = archive.districts!.find(item => item.id === '2022-11-26-council-63000-02');
  assert.equal(council?.replay, undefined);
  const councilPoints = reviewedTallySeries(council, source('cec-municipal-council'), '王孝維').flat();
  assert.ok(councilPoints.some(point => point.clock === '17:59' && point.count === 564 && point.href.endsWith('&t=7212s')));
});
