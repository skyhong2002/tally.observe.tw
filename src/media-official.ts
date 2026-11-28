/** Newsroom vote counts published as data by broadcasters' own sites; they replace screen recognition for that channel. */
import { mayorRaceId } from './cec-official.ts';

export type MediaReading = { source: string; raceId: string; capturedAt: string; votes: Record<string, number>; via: string; progressPct?: number };
export type MediaSnapshot = { generatedAt: string; readings: MediaReading[]; errors?: string[] };

const city = (name: string) => name.replace(/台/g, '臺').replace(/(市|縣)長$/, '$1');

/** 中天: https://api-election.ctinews.com/api/v/{version}/mayor/national */
export function parseCtiMayors(body: unknown, capturedAt: string): MediaReading[] {
  const counties = (body as { counties?: { county: { name: string }; progress?: { pct?: number }; candidates?: { name: string; votes: number }[] }[] }).counties ?? [];
  return counties.filter(item => item.candidates?.length).map(item => ({
    source: 'ctinews', via: 'ctinews-api', raceId: mayorRaceId(city(item.county.name)), capturedAt,
    votes: Object.fromEntries(item.candidates!.map(candidate => [candidate.name, candidate.votes])),
    ...(item.progress?.pct !== undefined ? { progressPct: item.progress.pct } : {}),
  }));
}

/** 聯合: https://udn.com/vote2026/api/votecounting_first — carries 東森 and 華視 counts per candidate. */
const UDN_SOURCES: Record<string, string> = { 東森: 'ebc', 華視: 'cts' };
export function parseUdnMayors(body: unknown, capturedAt: string): MediaReading[] {
  const readings: MediaReading[] = [];
  for (const entry of Object.values(body as Record<string, { city?: string; candidate?: { name: string; list?: { source: string; votes: number }[] }[] }>)) {
    if (!entry?.city || !entry.candidate?.length) continue;
    for (const [label, source] of Object.entries(UDN_SOURCES)) {
      const votes = Object.fromEntries(entry.candidate.flatMap(candidate => {
        const value = candidate.list?.find(item => item.source === label)?.votes;
        return Number.isFinite(value) ? [[candidate.name, value as number]] : [];
      }));
      if (Object.keys(votes).length) readings.push({ source, via: 'udn-api', raceId: mayorRaceId(city(entry.city)), capturedAt, votes });
    }
  }
  return readings;
}

/** 中央社: public Google Sheet (gviz JSONP), one tab per city. */
export const CNA_SHEET = '1ojqORzDl--J7KK0PeJGede-g2yz026D0BrzixKozJ4o';
export const CNA_TABS: readonly [string, number][] = [['台北市長', 0], ['新北市長', 1312828917], ['桃園市長', 6432247], ['台中市長', 1267105506],
  ['台南市長', 1360744506], ['高雄市長', 672681357], ['基隆市長', 1022968606], ['新竹縣長', 1503087550], ['新竹市長', 1315092678],
  ['苗栗縣長', 106650817], ['彰化縣長', 1907566750], ['南投縣長', 430737134], ['雲林縣長', 1294513341], ['嘉義縣長', 1986244949],
  ['嘉義市長', 576517213], ['屏東縣長', 1902162957], ['宜蘭縣長', 1641044648], ['花蓮縣長', 565167687], ['台東縣長', 1121064582],
  ['澎湖縣長', 660561465], ['金門縣長', 352931208], ['連江縣長', 1282096937]];
export const cnaUrl = (gid: number) => `https://docs.google.com/spreadsheets/d/${CNA_SHEET}/gviz/tq?gid=${gid}&headers=1&tq=select%20*&tqx=out:json`;
export function parseCnaSheet(text: string, tab: string, capturedAt: string): MediaReading | undefined {
  const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  const table = (JSON.parse(json) as { table?: { cols: { label: string }[]; rows: { c: ({ v: unknown } | null)[] }[] } }).table;
  if (!table) return undefined;
  const nameAt = table.cols.findIndex(col => col.label.includes('姓名'));
  const votesAt = table.cols.findIndex(col => col.label.includes('得票數'));
  if (nameAt < 0 || votesAt < 0) return undefined;
  const votes = Object.fromEntries(table.rows.flatMap(row => {
    const name = row.c[nameAt]?.v;
    const value = Number(row.c[votesAt]?.v);
    return typeof name === 'string' && Number.isFinite(value) ? [[name.trim(), value]] : [];
  }));
  return Object.keys(votes).length ? { source: 'cna', via: 'cna-sheet', raceId: mayorRaceId(city(tab)), capturedAt, votes } : undefined;
}
