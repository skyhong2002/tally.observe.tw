// Build the official race population (heads of city/county + every council electoral district)
// from the Central Election Commission election database (db.cec.gov.tw).
// Usage: node scripts/research/population.ts [--session 111] [--out data/research/2022/population.json] [--cache scratch/cec-cache]
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Population, Race } from '../../src/capture-research.ts';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1]);
const session = Number(args.get('session') ?? 111);
const out = args.get('out') ?? `data/research/${session + 1911}/population.json`;
const cacheDir = args.get('cache') ?? 'scratch/cec-cache';
const base = 'https://db.cec.gov.tw/static';
const rawFiles: Population['rawFiles'] = [];

async function get<T>(path: string): Promise<T> {
  const url = `${base}/${path}`;
  const cached = join(cacheDir, path);
  let body: string;
  if (existsSync(cached)) body = readFileSync(cached, 'utf8');
  else {
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await fetch(url, { headers: { 'User-Agent': 'tally.observe.tw research (+https://tally.observe.tw)' } });
        if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
        body = await response.text();
        break;
      } catch (error) {
        if (attempt >= 4) throw error;
        await new Promise(resolve => setTimeout(resolve, attempt * 2000));
      }
    }
    mkdirSync(dirname(cached), { recursive: true });
    writeFileSync(cached, body);
  }
  rawFiles.push({ url, sha256: createHash('sha256').update(body).digest('hex'), bytes: Buffer.byteLength(body) });
  return JSON.parse(body) as T;
}

type ThemeItem = { theme_id: string; subject_id: string; legislator_type_id: string; legislator_desc: string | null; theme_name: string; vote_date: string; session: number; data_level: string };
type Area = { prv_code: string; city_code: string; area_code: string; dept_code: string; area_name: string };
type Candidate = Area & { cand_no: number; cand_name: string; party_name: string; is_victor: string };
type Profile = Area & { elected_num: number };

// CEC encodes characters outside Big5 as @HEX@ (e.g. 江@2F97F@淵). Decode to Unicode and NFC-normalise
// (compatibility ideographs -> standard ones); the raw spelling is kept as rawName.
export function decodeName(raw: string): { name: string; rawName?: string } {
  const name = raw.trim().replace(/@([0-9A-F]{4,6})@/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16))).normalize('NFC');
  return name === raw.trim() ? { name } : { name, rawName: raw.trim() };
}

const subjects: { subject: string; kind: Race['kind'] }[] = [
  { subject: 'C1', kind: 'mayor' }, { subject: 'C2', kind: 'mayor' }, { subject: 'T1', kind: 'council' }, { subject: 'T2', kind: 'council' },
];
const themes: Population['themes'] = [];
const races: Race[] = [];
const remarksAll = await get<{ themeId: string; remarks: string }[]>('webs/remarks.json');

for (const { subject, kind } of subjects) {
  const list = await get<{ theme_items: ThemeItem[] }[]>(`elections/list/ELC_${subject}.json`);
  const items = list.flatMap(group => group.theme_items).filter(item => item.session === session);
  for (const theme of items) {
    const legis = theme.legislator_type_id;
    const prefix = `elections/data/%s/ELC/${subject}/${legis}/${theme.theme_id}`;
    themes.push({ subject, legislatorType: legis, themeId: theme.theme_id, themeName: theme.theme_name, voteDate: theme.vote_date, url: `${base}/${prefix.replace('%s', 'areas')}/C/00_000_00_000_0000.json` });
    const cities = Object.values(await get<Record<string, Area[]>>(`${prefix.replace('%s', 'areas')}/C/00_000_00_000_0000.json`)).flat();
    if (kind === 'mayor') {
      const candidates = Object.values(await get<Record<string, Candidate[]>>(`${prefix.replace('%s', 'candidates')}/C/00_000_00_000_0000.json`)).flat();
      const profiles = Object.values(await get<Record<string, Profile[]>>(`${prefix.replace('%s', 'profiles')}/C/00_000_00_000_0000.json`)).flat();
      for (const city of cities) {
        const cityCode = `${city.prv_code}_${city.city_code}`;
        const inCity = (item: Area) => `${item.prv_code}_${item.city_code}` === cityCode;
        races.push({
          id: `${theme.vote_date.slice(0, 4)}-${subject}-${cityCode}${theme.vote_date.endsWith('11-26') ? '' : `-${theme.vote_date}`}`,
          kind, subject, legislatorType: legis, legislatorDesc: theme.legislator_desc, themeId: theme.theme_id, themeName: theme.theme_name,
          voteDate: theme.vote_date, city: city.area_name, cityCode, district: null, areaCode: '00', townships: [],
          seats: profiles.find(inCity)?.elected_num ?? 1,
          candidates: candidates.filter(inCity).sort((a, b) => a.cand_no - b.cand_no).map(c => ({ no: c.cand_no, ...decodeName(c.cand_name), party: c.party_name })),
        });
      }
      continue;
    }
    for (const city of cities) {
      const cityCode = `${city.prv_code}_${city.city_code}`;
      const key = `${cityCode}_00_000_0000`;
      const districts = Object.values(await get<Record<string, Area[]>>(`${prefix.replace('%s', 'areas')}/A/${key}.json`)).flat();
      const candidates = Object.values(await get<Record<string, Candidate[]>>(`${prefix.replace('%s', 'candidates')}/A/${key}.json`)).flat();
      const profiles = Object.values(await get<Record<string, Profile[]>>(`${prefix.replace('%s', 'profiles')}/A/${key}.json`)).flat();
      const townships = Object.entries(await get<Record<string, Area[]>>(`${prefix.replace('%s', 'areas')}/D/${key}.json`));
      for (const district of districts) {
        const sameDistrict = (item: Area) => item.area_code === district.area_code;
        const townshipList = townships.find(([areaKey]) => areaKey.split('_')[2] === district.area_code)?.[1] ?? [];
        races.push({
          id: `${theme.vote_date.slice(0, 4)}-${subject}-${legis}-${cityCode}-${district.area_code}`,
          kind, subject, legislatorType: legis, legislatorDesc: theme.legislator_desc, themeId: theme.theme_id, themeName: theme.theme_name,
          voteDate: theme.vote_date, city: city.area_name, cityCode, district: district.area_name, areaCode: district.area_code,
          townships: townshipList.map(item => item.area_name),
          seats: profiles.find(sameDistrict)?.elected_num ?? 0,
          candidates: candidates.filter(sameDistrict).sort((a, b) => a.cand_no - b.cand_no).map(c => ({ no: c.cand_no, ...decodeName(c.cand_name), party: c.party_name })),
        });
      }
    }
  }
}

const themeIds = new Set(themes.map(theme => theme.themeId));
const population: Population = {
  schema: 'tally-population/1',
  election: `${session} 年地方公職人員選舉（直轄市長、縣市長、直轄市議員、縣市議員）`,
  retrievedAt: new Date().toISOString(),
  sourceBase: 'https://db.cec.gov.tw/ (中央選舉委員會 選舉資料庫)',
  themes,
  rawFiles: [...new Map(rawFiles.map(file => [file.url, file])).values()].sort((a, b) => a.url.localeCompare(b.url)),
  remarks: [...new Map(remarksAll.filter(item => themeIds.has(item.themeId)).map(item => [`${item.themeId}|${item.remarks}`, { themeId: item.themeId, remarks: item.remarks }])).values()],
  races,
};
const ids = new Set(races.map(race => race.id));
if (ids.size !== races.length) throw new Error('Duplicate race ids');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(population, null, 1)}\n`);
const count = (kind: string, date?: string) => races.filter(race => race.kind === kind && (!date || race.voteDate === date)).length;
console.log(`races: mayor=${count('mayor')} (on 11-26: ${count('mayor', '2022-11-26')}), council districts=${count('council')}; seats=${races.reduce((sum, race) => sum + race.seats, 0)}; candidates=${races.reduce((sum, race) => sum + race.candidates.length, 0)}`);
console.log(`wrote ${out}`);
