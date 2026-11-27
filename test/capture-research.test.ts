import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Frame, Population, Race } from '../src/capture-research.ts';
import { formatClock, gridTargets, nightClock, parseVotes, readClock, slotFor } from '../src/capture-research.ts';
import { associateVotes, buildLexicon, detectOfficialCouncil, detectRaces, numberBoxes, readScreenClock, type Box } from '../scripts/research/detect.ts';
import { runSource, type LiveEvent } from '../scripts/research/live.ts';
import { applyReviews, validateReview, type Review } from '../scripts/research/reviews.ts';

const population: Population = JSON.parse(readFileSync('data/research/2022/population.json', 'utf8'));
const box = (text: string, x0: number, y0: number, x1: number, y1: number, norm = text): Box => ({ box: [x0, y0, x1, y1], text, norm, score: 0.9 });
const identity = (races: Race[]) => new Map(races.flatMap(r => [r.city, ...r.candidates.flatMap(c => [c.name, c.name.split(/\s/)[0]])]).map(s => [s, s.replace(/臺/g, '台')]));

test('2022 population matches the CEC structure: 22 heads (21 on 11-26), 215 council districts, 910 council seats', () => {
  const mayors = population.races.filter(r => r.kind === 'mayor');
  const council = population.races.filter(r => r.kind === 'council');
  assert.equal(mayors.length, 22);
  assert.equal(mayors.filter(r => r.voteDate === '2022-11-26').length, 21);
  assert.deepEqual(mayors.filter(r => r.voteDate !== '2022-11-26').map(r => [r.city, r.voteDate]), [['嘉義市', '2022-12-18']]);
  assert.equal(council.length, 215);
  assert.equal(council.reduce((sum, r) => sum + r.seats, 0), 910);
  assert.equal(new Set(population.races.map(r => r.id)).size, population.races.length);
  // electoral districts and townships are different things
  for (const race of council) {
    assert.match(race.district ?? '', /^第\d+選舉區$/);
    assert.ok(race.townships.every(t => /[區鄉鎮市]$/.test(t)) && race.townships.length > 0, race.id);
    assert.ok(race.candidates.length > 0);
  }
});

test('vote parsing accepts broadcast notations and rejects ambiguous text', () => {
  assert.equal(parseVotes('17萬6712'), 176712);
  assert.equal(parseVotes('1万1660'), 11660);
  assert.equal(parseVotes('235,123'), 235123);
  assert.equal(parseVotes('0'), 0);
  assert.equal(parseVotes('36.9%'), undefined);
  assert.equal(parseVotes('17萬67'), undefined);
  assert.equal(parseVotes('abc'), undefined);
});

test('clocks: reading, night shift past 24:00 and non-wrapping slot grid', () => {
  assert.equal(readClock('畫面 16 : 40 臺北'), '16:40');
  assert.equal(readClock('16:59:57'), '16:59:57');
  assert.equal(nightClock('00:03'), '24:03');
  assert.equal(formatClock(86400 + 300), '24:05:00');
  const grid = gridTargets('23:50:00', '24:10:00', 300);
  assert.deepEqual(grid, ['23:50:00', '23:55:00', '24:00:00', '24:05:00', '24:10:00']);
  assert.equal(slotFor(nightClock('00:01:10'), grid, 300), '24:00:00');
  assert.equal(slotFor('23:57', grid, 300), undefined); // minute-only clock straddles two slots
  assert.equal(slotFor('23:57:00', grid, 300), '23:55:00');
  assert.deepEqual(readScreenClock([box('16:40', 0, 0, 10, 10), box('開票 16:40 更新', 0, 0, 10, 10)]).map(c => c.clock), ['16:40']);
});

test('number boxes merge 萬 splits, read comma-as-period, and skip percentages', () => {
  const values = numberBoxes([
    box('17', 100, 100, 140, 160), box('萬6712', 142, 110, 300, 160),
    box('222.404', 500, 100, 600, 140), box('36.9%', 0, 300, 50, 320), box('4.6', 0, 400, 50, 420),
  ]).map(n => n.value).sort((a, b) => a - b);
  assert.deepEqual(values, [176712, 222404]);
});

test('detection: table rows pair names with same-row numbers; one number is never reused', () => {
  const races = population.races.filter(r => r.id === '2022-C2-10_007');
  const lexicon = buildLexicon(races, identity(races));
  const boxes = [
    box('彰化縣', 549, 24, 852, 97, '彰化县'), box('18:36', 1728, 77, 1901, 117),
    box('1 王惠美', 168, 138, 585, 231, '1王惠美'), box('39.511', 1643, 154, 1893, 204),
    box('2黃秀芳', 142, 292, 586, 389), box('27.884', 1638, 306, 1897, 359),
    box('蕭仁正', 240, 451, 586, 538), box('856', 1770, 460, 1904, 515),
  ];
  const [detection] = detectRaces(boxes, lexicon);
  assert.equal(detection.status, 'panel-detected');
  assert.deepEqual(detection.votes, { 王惠美: 39511, 黃秀芳: 27884, 蕭仁正: 856 });
  assert.equal(detection.votesBasis, 'ocr-proposal');
  const shared = associateVotes([{ name: 'a', box: box('a', 0, 0, 10, 10) }, { name: 'b', box: box('b', 0, 30, 10, 40) }], [{ box: box('5', 20, 0, 30, 10), value: 5 }]);
  assert.equal(Object.keys(shared).length, 1);
});

test('detection: names without numbers are mention-only; a delivery-statistics panel is not a race panel', () => {
  const races = population.races.filter(r => r.id === '2022-C1-63_000');
  const lexicon = buildLexicon(races, identity(races));
  assert.equal(detectRaces([box('蔣萬安 陳時中 勝選', 0, 0, 300, 40)], lexicon)[0].status, 'mention-only');
  assert.deepEqual(detectRaces([box('開票結果送達情形', 0, 0, 300, 40), box('台北市', 0, 100, 80, 130), box('1059', 200, 100, 260, 130)], lexicon), []);
});

test('detection: a council district needs two of its own candidates with numbers', () => {
  const race = population.races.find(r => r.kind === 'council' && r.candidates.length >= 3 && r.candidates.every(c => c.name.length === 3))!;
  const lexicon = buildLexicon([race], identity([race]));
  const [a, b] = race.candidates;
  assert.deepEqual(detectRaces([box(a.name, 0, 0, 90, 30), box('1234', 100, 0, 160, 30)], lexicon), []);
  const found = detectRaces([box(a.name, 0, 0, 90, 30), box('1234', 100, 0, 160, 30), box(b.name, 0, 50, 90, 80), box('998', 100, 50, 160, 80)], lexicon);
  assert.equal(found[0].status, 'panel-detected');
});

test('reviews: confirmations override OCR, later decisions supersede, model reviews stay labelled', () => {
  const frame = (): Frame => ({ id: 'ttv/rXkRzKwTW5A/3879', source: 'ttv', videoId: 'rXkRzKwTW5A', offsetSeconds: 3879, capturedAt: '', timeBasis: 'screen-clock', screenClock: '16:59:57',
    races: [{ raceId: '2022-C1-63_000', status: 'panel-detected', evidence: [], votes: { 蔣萬安: 320838 }, votesBasis: 'ocr-proposal' }], flags: [] });
  const confirm: Review = { id: 'r1', frameId: 'ttv/rXkRzKwTW5A/3879', at: '2026-11-27T00:00:00Z', reviewer: 'model:claude-opus-5-5', action: 'confirm-panel', raceId: '2022-C1-63_000', panelLabel: '台北市', votes: { 蔣萬安: 176712, 陳時中: 164185, 黃珊珊: 138268 } };
  validateReview(confirm, population);
  const [confirmed] = applyReviews([frame()], [confirm]);
  assert.equal(confirmed.races[0].status, 'confirmed-panel');
  assert.deepEqual(confirmed.races[0].votes, confirm.votes);
  assert.equal(confirmed.races[0].votesBasis, 'reviewed');
  assert.equal((confirmed.races[0] as { reviewer?: string }).reviewer, 'model:claude-opus-5-5');
  const reject: Review = { ...confirm, id: 'r2', at: '2026-11-27T01:00:00Z', action: 'reject', votes: undefined, note: '票數欄其實是新北市' };
  const [rejected] = applyReviews([frame()], [reject, confirm]);
  assert.equal(rejected.races[0].status, 'rejected');
  assert.equal(rejected.races[0].votes, undefined);
  assert.throws(() => validateReview({ ...confirm, votes: { 侯友宜: 1 } }, population), /not a candidate/);
  assert.throws(() => validateReview({ ...confirm, panelLabel: '' }, population), /panel label/);
  assert.throws(() => validateReview({ ...confirm, reviewer: 'someone' }, population), /reviewer/);
  assert.throws(() => validateReview({ ...confirm, votes: { 蔣萬安: -1 } }, population), /Bad vote/);
});

test('live loop records explicit gaps, retries, and keeps website snapshots separate from video', async () => {
  let hits = 0;
  const server = createServer((_, response) => { hits++; response.writeHead(hits === 1 ? 503 : 200).end(hits === 1 ? 'busy' : '{"ok":true}'); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  mkdirSync('scratch', { recursive: true });
  const dir = mkdtempSync('scratch/tally-live-test-');
  const events: LiveEvent[] = [];
  const config = { schema: 'tally-live-config/1' as const, election: '2026-11-28', timezone: 'Asia/Taipei', intervalSeconds: 1, window: { start: '00:00:00', end: '00:00:00' }, sources: [] };
  try {
    await runSource({ id: 'site', name: 'site', kind: 'website', url: `http://127.0.0.1:${port}/live.json` }, config, dir, { interval: 1, endMs: Date.now() + 6500, log: e => events.push(e) });
    await runSource({ id: 'nostream', name: 'nostream', kind: 'tv-news-stream', resolve: [] }, config, dir, { interval: 1, endMs: Date.now() + 1500, log: e => events.push(e) });
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
  const site = events.filter(e => e.source === 'site');
  assert.equal(site[0].type, 'snapshot');
  assert.equal(site[0].httpStatus, 503);
  assert.equal(site[1].type, 'gap');
  assert.ok(site.some(e => e.type === 'snapshot' && e.httpStatus === 200), 'retried after backoff');
  assert.ok(site.every(e => e.mode === 'website' && /^\d\d:\d\d:\d\d$/.test(e.taipeiTime)));
  const video = events.filter(e => e.source === 'nostream');
  assert.ok(video.some(e => e.type === 'gap' && e.error), 'unresolvable stream becomes a recorded gap');
  assert.ok(!video.some(e => e.type === 'frame'));
  assert.equal(video.at(-1)?.type, 'stop');
});

test('CEC council board detects a one-candidate page with the printed district heading', () => {
  const races = population.races.filter(race => race.city === '臺北市' && race.kind === 'council');
  const lexicon = buildLexicon(races, identity(races));
  const heading = box('台北市第2選舉區', 300, 20, 1100, 90, '台北市第2选举区');
  const clock = box('17:59', 1730, 78, 1901, 118);
  const name = box('2劉榮之', 154, 141, 585, 231);
  const votes = box('2', 1860, 151, 1902, 207);
  const [hit] = detectOfficialCouncil([heading, clock, name, votes], lexicon);
  assert.equal(hit?.raceId, '2022-T1-T1-63_000-02');
  assert.deepEqual(hit.votes, { 劉榮之: 2 });
  assert.deepEqual(detectOfficialCouncil([heading, clock, name, box('2', 900, 151, 950, 207)], lexicon), []);
  assert.deepEqual(detectOfficialCouncil([clock, name, votes], lexicon), []);
});
