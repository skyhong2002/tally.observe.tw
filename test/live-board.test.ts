import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { boardStatus, boxCaption, cecViewUrl, boxLabel, isStale, latestPerSource, median, MAYOR_RACES, quartiles, raceLead, raceMargin, feedNote, reportLine, spreadLine, summarizeBoard, summarizeRace, voteSnapshot } from '../src/live-board.ts';
import type { LiveSnapshot } from '../src/live-snapshot.ts';

const load = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as LiveSnapshot;
const live = load('live-monitor.json');
const prestart = load('live-monitor-prestart.json');

test('median handles odd, even and empty inputs', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 10]), 3);
  assert.equal(median([]), undefined);
});

test('latestPerSource keeps only the newest reading of each source', () => {
  const base = { raceId: 'r', votes: { a: 1 } };
  const picked = latestPerSource([
    { ...base, source: 'x', capturedAt: '2026-11-28T08:00:00Z', votes: { a: 1 } },
    { ...base, source: 'x', capturedAt: '2026-11-28T08:05:00Z', votes: { a: 5 } },
    { ...base, source: 'y', capturedAt: '2026-11-28T08:01:00Z' },
    { ...base, source: 'z', raceId: 'other', capturedAt: '2026-11-28T09:00:00Z' },
  ], 'r');
  assert.deepEqual(picked.map(r => [r.source, r.votes.a]), [['x', 5], ['y', 1]]);
});

test('board orders the six municipalities and sorts candidates by median', () => {
  const board = summarizeBoard(live);
  assert.deepEqual(board.map(s => s.city), ['臺北市', '新北市', '桃園市', '臺中市', '臺南市', '高雄市']);
  const newTaipei = board[1];
  assert.deepEqual(newTaipei.rows.map(r => r.name), ['蘇輝湟', '李四川', '蘇巧慧']);
  assert.equal(newTaipei.rows[0].votes, Math.round((110913 + 108829) / 2));
  assert.ok(newTaipei.rows[0].leader && !newTaipei.rows[1].leader);
  assert.equal(spreadLine(newTaipei.rows[0]), '各台 108,808–111,873');
  assert.equal(reportLine(newTaipei), '4 台回報・最新 17:00');
});

test('a candidate missing from a source is not counted as zero', () => {
  const tainan = summarizeBoard(live)[4];
  assert.ok(!tainan.sources.includes('tvbs'));
  const hsieh = tainan.rows.find(r => r.name === '謝龍介')!;
  assert.ok(hsieh.reported < tainan.sources.length);
  assert.ok(hsieh.min! > 0);
});

test('prestart snapshot shows every candidate as not yet reported', () => {
  const board = summarizeBoard(prestart);
  for (const [i, summary] of board.entries()) {
    assert.equal(summary.sources.length, 0);
    assert.deepEqual(summary.rows.map(r => r.name), [...MAYOR_RACES[i].choices]);
    assert.ok(summary.rows.every(r => r.votes === undefined && !r.leader));
    assert.equal(reportLine(summary), '尚無各台讀值');
  }
  assert.equal(boardStatus(prestart, Date.parse('2026-11-28T07:20:30Z')), '16:00 開票，等候第一筆畫面');
  assert.match(boardStatus(prestart, Date.parse('2026-11-28T08:00:30Z')), /^已開票，等候第一筆畫面/);
});

test('staleness and fetch failure are reported in the status line', () => {
  const generated = Date.parse(live.generatedAt);
  assert.equal(isStale(live, generated + 60_000), false);
  assert.equal(isStale(live, generated + 3 * 60_000), true);
  assert.match(boardStatus(live, generated + 3 * 60_000), /超過 2 分鐘未更新/);
  assert.match(boardStatus(live, generated, true), /無法取得最新資料/);
  assert.doesNotMatch(boardStatus(live, generated), /未更新|無法/);
});

test('falls back to built-in candidate lists when contests are absent', () => {
  const board = summarizeBoard({ ...prestart, contests: [] });
  assert.deepEqual(board[2].rows.map(r => r.name), ['黃世杰', '張善政']);
});

test('a source still showing an old pre-count panel does not drag the median to zero', async () => {
  const { summarizeRace, MAYOR_RACES } = await import('../src/live-board.ts');
  const race = MAYOR_RACES[2];
  const reading = (source: string, at: string, a: number, b: number) => ({ source, raceId: race.id, capturedAt: at, votes: { 黃世杰: a, 張善政: b } });
  const summary = summarizeRace({ contests: [], samples: [], latest: [
    reading('ttv', '2026-11-28T07:50:00Z', 0, 0), reading('ctv', '2026-11-28T07:51:00Z', 0, 0),
    reading('setn', '2026-11-28T08:02:00Z', 10, 15),
  ] }, race);
  assert.deepEqual(summary.sources, ['setn']);
  assert.equal(summary.rows[0].bySource?.[0].capturedAt, '2026-11-28T08:02:00Z');
  assert.deepEqual(summary.excluded?.map(item => item.source), ['ttv', 'ctv']);
  assert.equal(summary.rows[0].votes, 15);
});

test('all-zero panels are ignored once another source shows votes', async () => {
  const { summarizeRace, MAYOR_RACES } = await import('../src/live-board.ts');
  const race = MAYOR_RACES[2];
  const reading = (source: string, a: number, b: number) => ({ source, raceId: race.id, capturedAt: '2026-11-28T08:06:00Z', votes: { 黃世杰: a, 張善政: b } });
  const summary = summarizeRace({ contests: [], samples: [], latest: [reading('ttv', 0, 0), reading('ctv', 0, 0), reading('setn', 300, 400), reading('tvbs', 320, 410)] }, race);
  assert.deepEqual(summary.sources, ['setn', 'tvbs']);
  assert.equal(summary.rows[0].votes, 405);
});

test('quartiles interpolate linearly between order statistics (type 7)', () => {
  assert.equal(quartiles([]), undefined);
  assert.deepEqual(quartiles([7]), { q1: 7, q3: 7 });
  assert.deepEqual(quartiles([100, 200]), { q1: 125, q3: 175 });
  assert.deepEqual(quartiles([5, 1, 3]), { q1: 2, q3: 4 });
  assert.deepEqual(quartiles([1, 2, 3, 4]), { q1: 2, q3: 3 });
  assert.deepEqual(quartiles([10, 20, 30, 40, 50]), { q1: 20, q3: 40 });
  assert.deepEqual(quartiles([159, 3800, 4126, 4779]), { q1: 2890, q3: 4289 });
});

test('summarizeRace reports q1 and q3 alongside min, median and max', () => {
  const race = MAYOR_RACES[2];
  const at = '2026-11-28T08:06:00Z';
  const reading = (source: string, a: number, b?: number) => ({ source, raceId: race.id, capturedAt: at,
    votes: b === undefined ? { 黃世杰: a } as Record<string, number> : { 黃世杰: a, 張善政: b } });
  const summary = summarizeRace({ contests: [], samples: [], latest: [
    reading('ttv', 1159, 100), reading('ctv', 3800, 200), reading('setn', 4126, 300), reading('tvbs', 4779),
  ] }, race);
  const huang = summary.rows.find(r => r.name === '黃世杰')!;
  assert.deepEqual([huang.min, huang.q1, huang.votes, huang.q3, huang.max], [1159, 3140, 3963, 4289, 4779]);
  assert.equal(boxCaption(huang), '各台 1,159–4,779・中間一半 3,140–4,289');
  assert.equal(boxLabel(huang), '各台最低 1,159、四分位 3,140–4,289、中位數 3,963、最高 4,779');
  const chang = summary.rows.find(r => r.name === '張善政')!;
  assert.deepEqual([chang.reported, chang.q1, chang.votes, chang.q3], [3, 150, 200, 250]);
});

test('summarizeRace shows the CEC count when the channels median trails it', () => {
  const race = MAYOR_RACES[2];
  const at = '2026-11-28T09:00:00Z';
  const reading = (source: string, a: number, b: number) => ({ source, raceId: race.id, capturedAt: at, votes: { 黃世杰: a, 張善政: b } });
  const official = { raceId: race.id, city: '桃園市', url: 'https://vote.cec.gov.tw/x.html', stationsReported: 10, stationsTotal: 100,
    candidates: [{ no: 1, name: '黃世杰', votes: 5000, share: 40, party: '民主進步黨' }, { no: 2, name: '張善政', votes: 100, share: 60, party: '中國國民黨' }] };
  const summary = summarizeRace({ contests: [], samples: [], latest: [reading('ttv', 3000, 900), reading('ctv', 4000, 1100)] }, race, official);
  const huang = summary.rows.find(r => r.name === '黃世杰')!;
  assert.deepEqual([huang.votes, huang.median, huang.official, huang.fromOfficial], [5000, 3500, 5000, true]);
  const chang = summary.rows.find(r => r.name === '張善政')!;
  assert.deepEqual([chang.votes, chang.median, chang.official, chang.fromOfficial], [1000, 1000, 100, undefined]);
  assert.equal(boxLabel(huang), '各台最低 3,000、四分位 3,250–3,750、中位數 3,500、最高 4,000、中選會 5,000');
  assert.equal(summary.official?.url, official.url);
  assert.equal(cecViewUrl(race.id), 'https://vote.cec.gov.tw/2026-local/zh-TW/indexP.html?cr=1&nid=k000');
  assert.equal(cecViewUrl('2026-T1-臺北市-03'), 'https://vote.cec.gov.tw/2026-local/zh-TW/indexP.html?cr=1&nid=i000');
  // No channel showing the race yet: the CEC count still appears.
  const empty = summarizeRace({ contests: [], samples: [], latest: [] }, race, official);
  assert.equal(empty.rows[0].votes, 5000);
});

test('channel pace ranks channels by how far ahead of the median channel they are', async () => {
  const { channelPace, MAYOR_RACES } = await import('../src/live-board.ts');
  const latest = [];
  const at = '2026-11-28T08:40:00Z';
  for (const race of MAYOR_RACES.slice(0, 2)) {
    const [a, b] = race.id.endsWith('臺北市') ? ['蔣萬安', '沈伯洋'] : ['李四川', '蘇巧慧'];
    for (const [source, scale] of [['fast', 1.5], ['mid', 1], ['slow', 0.5]] as const) latest.push({ source, raceId: race.id, capturedAt: at, votes: { [a]: 600 * scale, [b]: 400 * scale } });
  }
  const pace = channelPace({ election: '2026-11-28', mode: 'live', generatedAt: at, pending: 0, sources: [], contests: [], samples: [], latest } as never);
  assert.deepEqual(pace.channels.map(item => item.source), ['fast', 'mid', 'slow']);
  assert.equal(pace.channels[0].ratio, 1.5);
  assert.equal(pace.channels[2].ratio, 0.5);
});

test('the CEC official count is a separate reference row, not the baseline', async () => {
  const { channelPace, paceLabel, MAYOR_RACES } = await import('../src/live-board.ts');
  const latest = [];
  const at = '2026-11-28T09:40:00Z';
  const race = MAYOR_RACES[0];
  for (const [source, scale] of [['tv1', 1.2], ['tv2', 1], ['tv3', 0.9]] as const) {
    for (const r of MAYOR_RACES.slice(0, 2)) {
      const [a, b] = r.id.endsWith('臺北市') ? ['蔣萬安', '沈伯洋'] : ['李四川', '蘇巧慧'];
      latest.push({ source, raceId: r.id, capturedAt: at, videoId: `${source}-v`, votes: { [a]: 600 * scale, [b]: 400 * scale } });
    }
  }
  const official = { source: 'cec-web' as const, generatedAt: at, races: [{ raceId: race.id, city: '臺北市', url: 'u', stationsReported: 10, stationsTotal: 1790,
    candidates: [{ no: 5, name: '蔣萬安', votes: 60, share: 60, party: '中國國民黨' }, { no: 3, name: '沈伯洋', votes: 40, share: 40, party: '民主進步黨' }] }] };
  const pace = channelPace({ election: '2026-11-28', mode: 'live', generatedAt: at, pending: 0, sources: [], contests: [], samples: [], latest } as never, official);
  assert.deepEqual(pace.channels.map(item => item.source), ['tv1', 'tv2', 'tv3']);
  assert.equal(pace.channels[0].videoId, 'tv1-v');
  assert.equal(paceLabel(pace.channels[0].ratio), '多 20%');
  assert.equal(pace.official?.races, 1);
  assert.equal(pace.official?.stationsReported, 10);
  assert.equal(pace.official?.ratio, 0.1);
  assert.equal(paceLabel(1.002), '相同');
});

test('a newsroom data feed replaces the recognized panel of that channel and keeps its stream id', async () => {
  const { withMediaReadings } = await import('../src/live-board.ts');
  const snapshot = { election: '2026-11-28', mode: 'live', generatedAt: 'T', pending: 0, sources: [], contests: [], samples: [],
    latest: [{ source: 'ctinews', raceId: 'r', capturedAt: '2026-11-28T09:00:00Z', videoId: 'v1', votes: { a: 1 } },
      { source: 'ttv', raceId: 'r', capturedAt: '2026-11-28T09:00:00Z', votes: { a: 2 } }] } as never;
  const merged = withMediaReadings(snapshot, { generatedAt: 'T', readings: [{ source: 'ctinews', raceId: 'r', capturedAt: '2026-11-28T09:01:00Z', votes: { a: 9 }, via: 'ctinews-api' }] });
  assert.deepEqual(merged.latest.map(reading => [reading.source, reading.votes.a, reading.videoId]), [['ttv', 2, undefined], ['ctinews', 9, 'v1']]);
});

test('a panel far below the other channels is left out of the race summary', async () => {
  const { summarizeRace, MAYOR_RACES } = await import('../src/live-board.ts');
  const race = MAYOR_RACES[2];
  const reading = (source: string, a: number, b: number) => ({ source, raceId: race.id, capturedAt: '2026-11-28T09:06:00Z', votes: { 黃世杰: a, 張善政: b } });
  const summary = summarizeRace({ contests: [], samples: [], latest: [reading('a', 300, 400), reading('b', 320, 410), reading('c', 310, 405), reading('pts', 1, 2)] }, race);
  assert.deepEqual(summary.sources, ['a', 'b', 'c']);
  assert.equal(summary.rows[0].min, 400);
});

test('an archived snapshot describes the end of capture without declaring counting complete', () => {
  const snapshot = { election: '2026-11-28', mode: 'live', generatedAt: '2026-11-28T12:56:00Z', archivedAt: '2026-11-28T13:05:00Z', pending: 0,
    sources: [], contests: [], latest: [], samples: [] } as unknown as LiveSnapshot;
  const later = Date.parse('2026-11-29T03:00:00Z');
  assert.equal(isStale(snapshot, later), false);
  assert.equal(boardStatus(snapshot, later), '各台畫面已封存・最後辨識 20:56');
});

test('an official count without a channel reading does not imply voting has yet to start', () => {
  const summary = summarizeBoard(prestart)[0];
  assert.equal(reportLine({ ...summary, official: { url: 'https://vote.cec.gov.tw/' } }), '僅有中選會快照');
});

test('the overview names a lead only when both numbers share a basis', () => {
  const row = (name: string, votes?: number, fromOfficial = false) => ({ name, votes, fromOfficial });
  assert.equal(raceLead([row('甲', 500), row('乙', 380)]).text, '領先 120');
  assert.equal(raceLead([row('甲', 500, true), row('乙', 380)]).text, '前兩名來源不同，不計差距');
  assert.equal(raceLead([row('甲', 500), row('乙')]).text, '其他人尚無讀值');
  const tie = raceLead([row('甲', 500), row('乙', 500)]);
  assert.equal(tie.text, '首位同票');
  assert.equal(tie.leader, undefined);
  assert.equal(raceLead([row('甲', 0), row('乙', 0)]).text, '尚未開出票數');
  assert.equal(raceLead([row('甲')]).text, '尚無讀值');
  assert.equal(raceLead([]).text, '尚無讀值');
});

test('newsroom data gives the same numbers with or without the screen file', () => {
  const race = { id: 'r', city: '臺北市', choices: ['甲', '乙'] };
  const media = { generatedAt: '2026-11-28T10:30:00Z', readings: [{ source: 'cts', via: 'udn-api', raceId: 'r', capturedAt: '2026-11-28T10:30:00Z', votes: { 甲: 300, 乙: 250 } }] };
  const screens = { ...live, contests: [], samples: [], latest: [{ source: 'cts', raceId: 'r', capturedAt: '2026-11-28T10:30:00Z', votes: { 甲: 900, 乙: 800 } }] };
  const votes = (snapshot: Parameters<typeof summarizeRace>[0]) => summarizeRace(snapshot, race).rows.map(row => row.votes);
  assert.deepEqual(votes(voteSnapshot(undefined, media)!), [300, 250]);
  assert.deepEqual(votes(voteSnapshot(screens, media)!), [300, 250]);
  assert.deepEqual(votes(voteSnapshot(screens)!), [900, 800]);
  assert.equal(voteSnapshot(), undefined);
});

test('the map measures a lead only where the overview does', () => {
  const row = (votes?: number, fromOfficial = false) => ({ votes, fromOfficial });
  assert.equal(raceMargin([row(600), row(300), row(100)]), .3);
  assert.equal(raceMargin([row(600, true), row(300)]), undefined);
  assert.equal(raceMargin([row(600), row()]), undefined);
  assert.equal(raceMargin([row(0), row(0)]), undefined);
  assert.equal(raceMargin([row(600)]), 1);
});

test('feed notices keep the age of a retained copy and stay quiet about a file never published', () => {
  const data = { generatedAt: '2026-11-28T10:30:00Z' };
  assert.equal(feedNote('媒體 API', { data, state: 'failed', late: false }, '讀值', true), '媒體 API 更新失敗，沿用 18:30 讀值');
  assert.equal(feedNote('媒體 API', { data, state: 'ready', late: true }, '讀值', true), '媒體 API 尚未回應，沿用 18:30 讀值');
  assert.equal(feedNote('媒體 API', { state: 'missing', late: false }, '讀值', true), '');
  assert.equal(feedNote('媒體 API', { state: 'failed', late: false }, '讀值', true), '未取得媒體 API');
  assert.equal(feedNote('中選會', { state: 'missing', late: false }, '快照'), '未取得中選會快照');
  assert.equal(feedNote('中選會', { data, state: 'ready', late: false }, '快照'), '');
});

test('a screen replaces stale newsroom data outside the five-minute window, never counting the channel twice', () => {
  const screen = { source: 'cts', raceId: 'r', capturedAt: '2026-11-28T08:12:00Z', votes: { 甲: 1000, 乙: 800 } };
  const snapshot = { ...live, contests: [], latest: [], samples: [screen] };
  const votes = (capturedAt: string) => summarizeRace(voteSnapshot(snapshot, { generatedAt: capturedAt,
    readings: [{ ...screen, via: 'udn-api', capturedAt, votes: { 甲: 100, 乙: 80 } }] })!,
    { id: 'r', city: '', choices: ['甲', '乙'] }).rows.map(row => [row.votes, row.reported]);
  assert.deepEqual(votes('2026-11-28T08:00:00Z'), [[1000, 1], [800, 1]]);
  assert.deepEqual(votes('2026-11-28T08:07:00Z'), [[100, 1], [80, 1]]);
});

test('a gap requires the same channels, independent of their vote order', () => {
  const reading = (source: string, votes: Record<string, number>) => ({ source, raceId: 'r', capturedAt: '2026-11-28T08:12:00Z', votes });
  const rows = (a: Record<string, number>, b: Record<string, number>) => summarizeRace({
    contests: [], samples: [], latest: [reading('a', a), reading('b', b)],
  }, { id: 'r', city: '', choices: ['甲', '乙'] }).rows;
  for (const partial of [rows({ 甲: 600 }, { 乙: 300 }), rows({ 甲: 600, 乙: 300 }, { 甲: 500 })]) {
    assert.equal(raceLead(partial).text, '前兩名來源不同，不計差距');
    assert.equal(raceMargin(partial), undefined);
  }
  const tied = rows({ 甲: 500 }, { 乙: 500 });
  assert.equal(raceLead(tied).text, '前兩名來源不同，不計差距');
  assert.equal(raceLead(tied).leader, undefined);
  assert.equal(raceMargin(tied), undefined);
  const full = rows({ 甲: 610, 乙: 290 }, { 甲: 590, 乙: 310 });
  assert.equal(raceLead(full).text, '領先 300');
  assert.equal(raceMargin(full), 1 / 3);
});

test('mayor party falls back to the catalog only for the same race', async () => {
  const { mayorParty } = await import('../src/live-board.ts');
  const book = { 甲: { no: 1, race: 'r', party: '甲黨' } };
  assert.equal(mayorParty({ name: '甲' }, 'r', book), '甲黨');
  assert.equal(mayorParty({ name: '甲', officialParty: '乙黨' }, 'r', book), '乙黨');
  assert.equal(mayorParty({ name: '甲' }, 'other', book), undefined);
});

test('the mayor fallback catalog covers every ballot on the national roster', () => {
  const roster = JSON.parse(readFileSync(new URL('../data/roster-2026/national.json', import.meta.url), 'utf8'));
  const book = JSON.parse(readFileSync(new URL('../public/candidates/2026-mayors.json', import.meta.url), 'utf8'));
  for (const race of roster.races) {
    if (!/^2026-C[12]-/.test(race.id)) continue;
    for (const [i, name] of race.c.entries()) {
      assert.equal(book[name]?.race, race.id);
      assert.equal(book[name].no, i + 1);
      assert.ok(book[name].party);
    }
  }
});
