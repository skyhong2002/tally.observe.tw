// Export only district-level candidate totals from the official public election archive.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import type { Population, Race } from '../../src/capture-research.ts';

type Ticket = {
  prv_code: string; city_code: string; area_code: string; dept_code: string; li_code: string; tbox_no: string;
  cand_no: number; ticket_num: number;
};
type OfficialTotals = { url: string; sha256: string; votes: Record<string, number> };

function ticketUrl(race: Race): string {
  const location = race.kind === 'mayor' ? 'C/00_000_00_000_0000' : `A/${race.cityCode}_00_000_0000`;
  return `https://db.cec.gov.tw/static/elections/data/tickets/ELC/${race.subject}/${race.legislatorType}/${race.themeId}/${location}.json`;
}

const population: Population = JSON.parse(readFileSync('data/research/2022/population.json', 'utf8'));
const byUrl = new Map<string, Race[]>();
for (const race of population.races) {
  const url = ticketUrl(race);
  const races = byUrl.get(url) ?? [];
  races.push(race);
  byUrl.set(url, races);
}
const results: Record<string, OfficialTotals> = {};
for (const [url, races] of byUrl) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Official ticket archive: HTTP ${response.status} ${url}`);
  const payload = await response.text();
  const sha256 = createHash('sha256').update(payload).digest('hex');
  const rows = Object.values(JSON.parse(payload) as Record<string, Ticket[]>).flat();
  for (const race of races) {
    const votes: Record<string, number> = {};
    for (const row of rows) {
      if (`${row.prv_code}_${row.city_code}` !== race.cityCode || row.area_code !== race.areaCode ||
          row.dept_code !== '000' || row.li_code !== '0000' || row.tbox_no !== '0000') continue;
      const candidate = race.candidates.find(candidate => candidate.no === row.cand_no);
      if (!candidate || Object.hasOwn(votes, candidate.name) || !Number.isSafeInteger(row.ticket_num) || row.ticket_num < 0) {
        throw new Error(`Invalid or duplicate candidate result: ${race.id}/${row.cand_no}`);
      }
      votes[candidate.name] = row.ticket_num;
    }
    if (Object.keys(votes).length !== race.candidates.length) throw new Error(`Incomplete official result: ${race.id}`);
    results[race.id] = { url, sha256, votes };
  }
}
writeFileSync(process.argv[2] ?? 'data/research/2022/official-results.json', JSON.stringify({ version: 1, results }, null, 2) + '\n');
console.log(`Official results: ${Object.keys(results).length} districts from ${byUrl.size} source files`);
