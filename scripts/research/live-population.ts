import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Race } from '../../src/capture-research.ts';
import { argMap } from './tools.ts';

const url = 'https://info.cec.gov.tw/vote2026/static/json/cand/00000.json';
const categories = /^(市長|縣長|市議員|縣議員|[鄉鎮市]長|[鄉鎮市區]民代表|區長|[村里]長)(第(\d+)選舉區)?$/;
const municipalities = new Set(['臺北市', '新北市', '桃園市', '臺中市', '臺南市', '高雄市']);

export type LiveRoster = { source: string; sha256: string; races: Race[] };

export function buildLiveRoster(body: string): LiveRoster {
  const rows = JSON.parse(body) as { no: number; name: string; type: string }[];
  if (!Array.isArray(rows) || !rows.length) throw new Error('Empty CEC roster');
  const races = new Map<string, Race>();
  for (const row of rows) {
    const [place, office, extra] = row.type.trim().split(/\s+/);
    const label = categories.exec(office);
    if (!label || extra || !/^.{2}[縣市]/u.test(place) || !Number.isSafeInteger(row.no) || row.no < 1 || !row.name.trim()) {
      throw new Error(`Unrecognized CEC candidate: ${JSON.stringify(row)}`);
    }
    const city = place.slice(0, 3);
    const [, title, , ordinal] = label;
    const areaCode = ordinal?.padStart(2, '0') ?? '00';
    const kind = place === city && /^(?:[縣市]長|[縣市]議員)$/.test(title)
      ? title.endsWith('議員') ? 'council' : 'mayor' : 'local';
    const municipality = municipalities.has(city);
    const subject = kind === 'mayor' ? municipality ? 'C1' : 'C2' : kind === 'council' ? municipality ? 'T1' : 'T2' : title;
    const suffix = ordinal ? `-${areaCode}` : '';
    const id = kind === 'local' ? `2026-${title}-${place}${suffix}` : `2026-${subject}-${city}${suffix}`;
    const race = races.get(id) ?? {
      id, kind, subject, legislatorType: 'unknown', legislatorDesc: null, themeName: row.type, themeId: '',
      voteDate: '2026-11-28', city, cityCode: city, district: ordinal ? `第${areaCode}選舉區` : null,
      areaCode, townships: kind === 'local' ? [place.slice(3)] : [], seats: 0, candidates: [],
    };
    if (race.candidates.some(candidate => candidate.no === row.no)) throw new Error(`Duplicate number in ${row.type}: ${row.no}`);
    race.candidates.push({ no: row.no, name: row.name.trim(), party: '' });
    races.set(id, race);
  }
  races.set('2026-referendum-22', {
    id: '2026-referendum-22', kind: 'referendum', subject: '公投', legislatorType: 'unknown', legislatorDesc: null,
    themeId: '', themeName: '全國性公投第22案', voteDate: '2026-11-28', city: '全國', cityCode: '00',
    district: null, areaCode: '22', townships: [], seats: 0,
    candidates: [{ no: 1, name: '同意', party: '' }, { no: 2, name: '不同意', party: '' }],
  });
  return { source: url, sha256: createHash('sha256').update(body).digest('hex'), races: [...races.values()] };
}

if (import.meta.main) {
  const { flags } = argMap(process.argv.slice(2));
  const input = flags.get('input');
  const out = flags.get('out') ?? 'scratch/live/2026-roster.json';
  const body = input ? readFileSync(input, 'utf8') : await (async () => {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`CEC roster HTTP ${response.status}`);
    return response.text();
  })();
  const roster = buildLiveRoster(body);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(roster) + '\n');
  console.log(`${roster.races.length} contests -> ${out}`);
}
