import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson } from './live2026-ops.ts';
import type { Request } from './live2026-ops.ts';
import { timestamp, validate } from '../src/replay.ts';
import type { Replay } from '../src/replay.ts';

const request = readJson<Request>(process.argv[2]);
if (request.version !== 1 || request.mode !== 'drill') throw new Error('此 adapter 僅支援離線演練');

const replay = readJson<Replay>(fileURLToPath(new URL('../data/replay.json', import.meta.url)));
validate(replay);
const source = replay.sources.find(entry => entry.id === request.source.id);
const row = replay.observations.find(entry => entry.source === source?.id && entry.target === request.slot.slice(11, 19));
const matchesFixture = source && [timestamp(source), `https://youtu.be/${source.videoId}`].includes(request.source.url ?? '');

if (!row || !source || !matchesFixture) {
  console.log(JSON.stringify({ status: 'missing', evidence: [], note: '歷史轉錄沒有此來源網址或取樣格' }));
} else if (request.source.id === 'ttv' && request.phase === 'live' && request.slot.slice(11, 19) === '16:15:00' &&
    Date.parse(request.requestedAt) < Date.parse(request.slot) + 60_000) {
  console.log(JSON.stringify({ status: 'unavailable', evidence: [], note: '演練注入斷線，1 分鐘後可重新讀取歷史轉錄' }));
} else {
  const file = 'replay-transcription.json';
  writeFileSync(join(request.evidenceDir, file), JSON.stringify({
    recordType: 'historical-transcription', date: replay.date, election: replay.election, district: replay.district,
    timestamp: timestamp(source, row.offsetSeconds), observation: row,
  }, null, 2) + '\n');
  console.log(JSON.stringify({
    status: 'captured', observedAt: request.slot, evidence: [file],
    note: '2022 歷史資料的原始排程時間，畫面時鐘見 observation.screenTime',
  }));
}
