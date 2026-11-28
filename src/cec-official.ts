/** Parse the CEC 2026 local-election result pages (vote.cec.gov.tw/2026-local/zh-TW/TC/<code>000000000000.html). */
export type OfficialCandidate = { no: number; name: string; votes: number; share: number; party: string };
export type OfficialRace = {
  raceId: string; city: string; url: string;
  stationsReported: number; stationsTotal: number; updatedAt?: string;
  candidates: OfficialCandidate[];
};
export type OfficialSnapshot = { source: 'cec-web'; generatedAt: string; races: OfficialRace[] };

export const CEC_MAYOR_PAGES: readonly [city: string, code: string][] = [
  ['臺北市', '63000'], ['新北市', '65000'], ['桃園市', '68000'], ['臺中市', '66000'], ['臺南市', '67000'], ['高雄市', '64000'],
  ['新竹縣', '10004'], ['苗栗縣', '10005'], ['彰化縣', '10007'], ['南投縣', '10008'], ['雲林縣', '10009'], ['嘉義縣', '10010'],
  ['屏東縣', '10013'], ['宜蘭縣', '10002'], ['花蓮縣', '10015'], ['臺東縣', '10014'], ['澎湖縣', '10016'], ['金門縣', '09020'],
  ['連江縣', '09007'], ['基隆市', '10017'], ['新竹市', '10018'], ['嘉義市', '10020'],
];
const MUNICIPALITIES = new Set(['臺北市', '新北市', '桃園市', '臺中市', '臺南市', '高雄市']);

export const cecMayorUrl = (code: string) => `https://vote.cec.gov.tw/2026-local/zh-TW/TC/${code}000000000000.html`;
export const mayorRaceId = (city: string) => `2026-${MUNICIPALITIES.has(city) ? 'C1' : 'C2'}-${city}`;

const decode = (text: string) => text
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
const cellsOf = (row: string) => [...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(match => decode(match[1].replace(/<[^>]+>/g, '')).trim());
const number = (text: string) => Number(text.replace(/[,\s]/g, ''));

/** `updatedAt` is resolved against `now` (the page shows only MM/DD HH:mm, Taiwan time). */
export function parseCecMayorPage(html: string, city: string, url: string, now = new Date()): OfficialRace {
  return parseCecPage(html, mayorRaceId(city), city, url, now);
}

/** Any CEC 2026 result page with a candidate table (mayor, council district, …). */
export function parseCecPage(html: string, raceId: string, city: string, url: string, now = new Date()): OfficialRace {
  const plain = decode(html.replace(/<[^>]+>/g, ' ')).replace(/\u00a0/g, ' ');
  const progress = /已送投票所數\/總投票所數[:：]\s*([\d,]+)\s*\/\s*([\d,]+)/.exec(plain);
  const stamp = /資料更新時間[:：]\s*(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})/.exec(plain);
  const candidates: OfficialCandidate[] = [];
  for (const row of html.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
    const cells = cellsOf(row);
    if (cells.length < 6 || !/^\d+$/.test(cells[0])) continue;
    const [no, name, , votes, share, party] = cells;
    if (!Number.isFinite(number(votes))) continue;
    candidates.push({ no: Number(no), name, votes: number(votes), share: number(share), party });
  }
  if (!candidates.length) throw new Error(`No candidate rows on ${url}`);
  const year = new Date(now.getTime() + 8 * 3600_000).getUTCFullYear();
  const updatedAt = stamp
    ? new Date(Date.UTC(year, Number(stamp[1]) - 1, Number(stamp[2]), Number(stamp[3]) - 8, Number(stamp[4]))).toISOString()
    : undefined;
  return { raceId, city, url, stationsReported: progress ? number(progress[1]) : 0,
    stationsTotal: progress ? number(progress[2]) : 0, updatedAt, candidates };
}
