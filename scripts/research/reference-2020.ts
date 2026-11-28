import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const electionDate = '2020-01-11';
const timeZone = 'Asia/Taipei';
const archiveUrl = 'https://2020election.pts.org.tw/open/';
const archiveBase = new URL('/storage/data/tv/', archiveUrl);
const officialUrl = 'https://web.cec.gov.tw/central/article/30476';
const candidates = ['宋楚瑜', '韓國瑜', '蔡英文'] as const;
type Candidate = typeof candidates[number];
type Votes = Record<Candidate, number>;
const officialVotes: Votes = { 宋楚瑜: 608590, 韓國瑜: 5522119, 蔡英文: 8170231 };
const totalVotes = (votes: Votes) => candidates.reduce((sum, candidate) => sum + votes[candidate], 0);
const officialTotal = totalVotes(officialVotes);
const officialShare = officialVotes.蔡英文 / officialTotal * 100;
const sourceList = [
  { key: 10, id: 'ttv', name: '台視', kind: 'media' },
  { key: 8, id: 'ftv', name: '民視', kind: 'media' },
  { key: 7, id: 'setn', name: '三立', kind: 'media' },
  { key: 6, id: 'ebc', name: '東森', kind: 'media' },
  { key: 5, id: 'ctinews', name: '中天', kind: 'media' },
  { key: 4, id: 'pts', name: '公視', kind: 'media' },
  { key: 3, id: 'tvbs', name: 'TVBS', kind: 'media' },
  { key: 2, id: 'cts', name: '華視', kind: 'media' },
  { key: 9, id: 'cec-entry', name: '中選會（公視登錄）', kind: 'official-entry' },
  { key: null, id: 'cec-feed', name: '中選會（即時資料）', kind: 'official-feed' },
] as const;
type SourceId = typeof sourceList[number]['id'];
const sourceById = new Map(sourceList.map(source => [source.id, source]));
const intervalMinutes = 10;
const start = 16 * 60;
const end = 22 * 60 + 30;

type RawVote = {
  id: number;
  television_id?: number;
  prvCode?: string;
  cityCode?: string;
  deptCode?: string;
  tboxNo?: string;
  created_at: string;
  candNo_1_tks: number;
  candNo_2_tks: number;
  candNo_3_tks: number;
};
type RawSource = { id?: number; name: string; votes: (RawVote | null)[] };
type Reading = {
  sourceId: SourceId;
  recordedAt: string;
  votes: Votes;
  total: number;
  tsaiSharePercent: number | null;
  errorPoints: number | null;
  totalRatio: number | null;
  totalLeader: boolean | null;
  declinedCandidates: Candidate[];
};

function minuteLabel(minute: number) {
  return `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, '0')}`;
}

async function readSlot(minute: number) {
  const time = minuteLabel(minute);
  const file = new URL(`20200111${time.replace(':', '')}.json`, archiveBase).href;
  const response = await fetch(file, { signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error(`${file} 回傳 HTTP ${response.status}`);
  const raw = await response.text();
  const rows = JSON.parse(raw) as RawSource[];
  if (!Array.isArray(rows)) throw new Error(`${file} 缺少來源陣列`);

  const readings: Reading[] = [];
  for (const source of sourceList) {
    const matches = rows.filter(row => source.key === null
      ? row.id === undefined && row.name === '中選會'
      : row.id === source.key);
    if (matches.length !== 1 || !Array.isArray(matches[0].votes)) {
      throw new Error(`${file} 的 ${source.id} 來源資料有異`);
    }
    // The publisher's chart uses the first row for the selected file.
    const row = matches[0].votes[0];
    if (!row) continue;
    if (source.key === null) {
      if (row.prvCode !== '00' || row.cityCode !== '000' || row.deptCode !== '000' || row.tboxNo !== '0') {
        throw new Error(`${file} 的中選會即時資料缺少全國標記`);
      }
    } else if (row.television_id !== source.key) {
      throw new Error(`${file} 的 ${source.id} 首筆所屬來源有異`);
    }
    const stamp = /^2020-01-11 ((?:[01]\d|2[0-3]):[0-5]\d):[0-5]\d$/.exec(row.created_at);
    if (!stamp) throw new Error(`${file} 的 ${source.id} 資料列 ${row.id} 缺少有效的登錄時間`);
    if (minute === start || stamp[1] < minuteLabel(minute - intervalMinutes) || stamp[1] >= time) continue;

    const votes: Votes = { 宋楚瑜: row.candNo_1_tks, 韓國瑜: row.candNo_2_tks, 蔡英文: row.candNo_3_tks };
    if (!Object.values(votes).every(vote => Number.isSafeInteger(vote) && vote >= 0)) {
      throw new Error(`${file} 的 ${source.id} 含無效票數`);
    }
    const total = totalVotes(votes);
    const tsaiSharePercent = total > 0 ? votes.蔡英文 / total * 100 : null;
    readings.push({
      sourceId: source.id, recordedAt: row.created_at.slice(11), votes, total, tsaiSharePercent,
      errorPoints: tsaiSharePercent === null ? null : tsaiSharePercent - officialShare,
      totalRatio: null, totalLeader: null, declinedCandidates: [],
    });
  }

  const mediaReadings = readings.filter(reading => sourceById.get(reading.sourceId)?.kind === 'media');
  const mediaMean = mediaReadings.reduce((sum, reading) => sum + reading.total, 0) / mediaReadings.length;
  if (mediaReadings.length >= 2 && mediaMean > 0) {
    const mediaMax = Math.max(...mediaReadings.map(reading => reading.total));
    for (const reading of mediaReadings) {
      reading.totalRatio = reading.total / mediaMean;
      reading.totalLeader = reading.total === mediaMax;
    }
  }
  return {
    time, archiveUrl: file, archiveSha256: createHash('sha256').update(raw).digest('hex'),
    comparableMediaCount: mediaReadings.length, readings,
  };
}

function meanAbsoluteError(readings: Reading[]) {
  const errors = readings.flatMap(reading => reading.errorPoints === null ? [] : [Math.abs(reading.errorPoints)]);
  return errors.length > 0 ? errors.reduce((sum, error) => sum + error, 0) / errors.length : null;
}

const slotMinutes = Array.from({ length: (end - start) / intervalMinutes + 1 }, (_, i) => start + i * intervalMinutes);
const slots: Awaited<ReturnType<typeof readSlot>>[] = [];
for (let index = 0; index < slotMinutes.length; index += 6) {
  slots.push(...await Promise.all(slotMinutes.slice(index, index + 6).map(readSlot)));
}

const summaries = sourceList.map(({ id: sourceId, kind }) => {
  const samples = slots.flatMap(slot => {
    const reading = slot.readings.find(item => item.sourceId === sourceId);
    return reading ? [{ time: slot.time, reading }] : [];
  });
  const readings = samples.map(sample => sample.reading);
  let previous: Reading | undefined;
  for (const reading of readings) {
    if (previous) {
      const previousVotes = previous.votes;
      reading.declinedCandidates = candidates.filter(candidate => reading.votes[candidate] < previousVotes[candidate]);
    }
    previous = reading;
  }
  let earliestObservedStableWithinOnePoint: string | null = null;
  for (const { time, reading } of samples) {
    if (reading.errorPoints === null) continue;
    earliestObservedStableWithinOnePoint = Math.abs(reading.errorPoints) > 1
      ? null
      : earliestObservedStableWithinOnePoint ?? time;
  }
  return {
    sourceId, samples: readings.length,
    firstRecordedAt: readings[0]?.recordedAt ?? null, lastRecordedAt: readings.at(-1)?.recordedAt ?? null,
    meanAbsoluteErrorPoints: meanAbsoluteError(readings),
    meanAbsoluteError17To18Points: meanAbsoluteError(readings.filter(reading => reading.recordedAt >= '17:00:00' && reading.recordedAt < '18:00:00')),
    leadSlotsBefore19: kind === 'media' ? readings.filter(reading => reading.recordedAt < '19:00:00' && reading.totalLeader).length : 0,
    declineCount: readings.filter(reading => reading.declinedCandidates.length > 0).length,
    earliestObservedStableWithinOnePoint,
  };
});

const data = {
  electionDate, timeZone, archiveUrl,
  scope: {
    start: minuteLabel(start), end: minuteLabel(end), intervalMinutes,
    completeArchiveSlots: slots.length, expectedArchiveSlots: slotMinutes.length,
    notes: [
      '時間格使用公視原站的檔名。17:00 格只採其檔案第一筆、登錄時間在 16:50 至 17:00 前的資料，其他時間格依此類推。缺格不補值。',
      '登錄時間為公視檔內的 created_at。媒體是公視當年觀測登錄；中選會兩列分別為公視登錄和公視保存的即時資料。媒體資料登錄時間不等於原始播出時間。',
      '每格以其他可比媒體與本來源的總票數平均為 1，至少須有兩家媒體，並允許並列領先。19:00 前的排行只計入 19:00 以前登錄的資料。',
      '誤差為各格登錄的蔡英文得票率減去中選會正式得票率，單位為百分點。進入 ±1 個百分點的起點只依後續現存樣本計算。下修表示相鄰可用樣本至少一位候選人票數減少，原因不明。',
    ],
  },
  official: { url: officialUrl, total: officialTotal, tsaiSharePercent: officialShare, votes: officialVotes },
  sources: sourceList.map(({ id, name, kind }) => ({ id, name, kind })),
  slots,
  summaries,
};

const out = process.argv[2] ?? 'data/research/2020/pts-reference.json';
await writeFile(out, JSON.stringify(data, null, 2) + '\n');
console.log(`已產出 ${slots.length} 個參照時間格、${slots.flatMap(slot => slot.readings).length} 筆讀值至 ${out}`);
