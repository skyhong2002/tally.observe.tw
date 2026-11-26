// 2026 race population from the CEC election site candidate list (info.cec.gov.tw/vote2026).
// The 2022 builder (population.ts) uses the historical database; 2026 results are not in that database
// until after the election, so this reads the pre-election official candidate list instead.
// Limitations: the list has no legislator type (區域/原住民) or township mapping; those stay unknown.
// Usage: node scripts/research/population-2026.ts [--out data/research/2026/population.json]
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Population, Race } from '../../src/capture-research.ts';
import { argMap } from './tools.ts';

const { flags } = argMap(process.argv.slice(2));
const out = flags.get('out') ?? 'data/research/2026/population.json';
const url = 'https://info.cec.gov.tw/vote2026/static/json/cand/00000.json';
const response = await fetch(url, { headers: { 'User-Agent': 'tally.observe.tw research (+https://tally.observe.tw)' } });
if (!response.ok) throw new Error(`HTTP ${response.status} ${url}`);
const body = await response.text();
const rows = JSON.parse(body) as { no: number; name: string; type: string }[];
const MUNICIPALITIES = ['臺北市', '新北市', '桃園市', '臺中市', '臺南市', '高雄市'];
const groups = new Map<string, { no: number; name: string }[]>();
for (const row of rows) groups.set(row.type, [...(groups.get(row.type) ?? []), { no: row.no, name: row.name.trim() }]);
const races: Race[] = [];
for (const [type, candidates] of groups) {
  const head = /^(\S+?[市縣]) (市長|縣長)$/.exec(type);
  const council = /^(\S+?[市縣]) (市議員|縣議員)(第(\d+)選舉區)$/.exec(type);
  if (!head && !council) continue;
  const city = (head ?? council)![1];
  if (city.length > 3) continue; // 縣轄市長 such as 南投縣南投市
  const municipality = MUNICIPALITIES.includes(city);
  const subject = head ? (municipality ? 'C1' : 'C2') : (municipality ? 'T1' : 'T2');
  const district = council ? `第${council[4].padStart(2, '0')}選舉區` : null;
  races.push({
    id: `2026-${subject}-${city}${district ? `-${council![4].padStart(2, '0')}` : ''}`,
    kind: head ? 'mayor' : 'council', subject, legislatorType: 'unknown', legislatorDesc: null, themeId: '', themeName: type,
    voteDate: '2026-11-28', city, cityCode: city, district, areaCode: council ? council[4].padStart(2, '0') : '00', townships: [], seats: 0,
    candidates: candidates.sort((a, b) => a.no - b.no).map(c => ({ ...c, party: '' })),
  });
}
races.sort((a, b) => a.id.localeCompare(b.id, 'zh-Hant'));
const population: Population = {
  schema: 'tally-population/1',
  election: '115 年地方公職人員選舉（2026-11-28）直轄市長、縣市長、直轄市議員、縣市議員',
  retrievedAt: new Date().toISOString(),
  sourceBase: 'https://info.cec.gov.tw/vote2026/ (中央選舉委員會 選舉專區，候選人名單)',
  themes: [],
  rawFiles: [{ url, sha256: createHash('sha256').update(body).digest('hex'), bytes: Buffer.byteLength(body) }],
  remarks: [{ themeId: '', remarks: '候選人名單未含政黨、應選名額、區域/原住民別與選區所轄鄉鎮市區；這些欄位留空或 0，待中選會公告或開票後資料補上，不可推定。' }],
  races,
};
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(population, null, 1)}\n`);
console.log(`2026 races: mayor=${races.filter(r => r.kind === 'mayor').length}, council districts=${races.filter(r => r.kind === 'council').length}, candidates=${races.reduce((s, r) => s + r.candidates.length, 0)} -> ${out}`);
