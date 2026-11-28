// Poll newsroom data feeds (中天 API, 聯合 API, 中央社 sheet) once; write a MediaSnapshot and append it to a JSONL history.
// Usage: node scripts/media-official.ts <out.json> [history.jsonl] [--cna]
import { appendFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { CNA_TABS, cnaUrl, parseCnaSheet, parseCtiMayors, parseUdnMayors, type MediaReading } from '../src/media-official.ts';

const [out, history] = process.argv.slice(2).filter(arg => !arg.startsWith('--'));
const withCna = process.argv.includes('--cna');
const headers = { 'User-Agent': 'tally.observe.tw (+https://tally.observe.tw)' };
const get = async (url: string) => {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${url}`);
  return response;
};
const errors: string[] = [];
const readings: MediaReading[] = [];
const now = () => new Date().toISOString();
await Promise.all([
  (async () => {
    const { version } = await (await get('https://api-election.ctinews.com/api/current')).json() as { version: number };
    readings.push(...parseCtiMayors(await (await get(`https://api-election.ctinews.com/api/v/${version}/mayor/national`)).json(), now()));
  })().catch(error => errors.push(`ctinews: ${String(error)}`)),
  (async () => {
    readings.push(...parseUdnMayors(await (await get('https://udn.com/vote2026/api/votecounting_first')).json(), now()));
  })().catch(error => errors.push(`udn: ${String(error)}`)),
]);
// 中央社 tabs are polled less often and one at a time (the shared sheet rate-limits); keep the previous CNA readings otherwise.
let previous: { readings?: MediaReading[] } = {};
try { previous = JSON.parse(readFileSync(out, 'utf8')); } catch { /* first run */ }
const previousCna = (previous.readings ?? []).filter(reading => reading.via === 'cna-sheet');
const freshCna = new Map<string, MediaReading>();
if (withCna) {
  // Rotate through six tabs per run; a tab that fails keeps its previous reading.
  const start = (Math.floor(Date.now() / 60_000) * 6) % CNA_TABS.length;
  for (let index = 0; index < 6; index++) {
    const [tab, gid] = CNA_TABS[(start + index) % CNA_TABS.length];
    try {
      const reading = parseCnaSheet(await (await get(cnaUrl(gid))).text(), tab, now());
      if (reading) freshCna.set(reading.raceId, reading);
    } catch (error) { errors.push(`cna ${tab}: ${String(error).replace(/ https:\S+/, '')}`); }
    await new Promise(resolve => setTimeout(resolve, 700));
  }
}
readings.push(...freshCna.values(), ...previousCna.filter(reading => !freshCna.has(reading.raceId)));
const body = JSON.stringify({ generatedAt: now(), readings, ...(errors.length ? { errors } : {}) });
writeFileSync(`${out}.tmp`, body + '\n');
renameSync(`${out}.tmp`, out);
if (history) appendFileSync(history, body + '\n');
console.log(`${readings.length} readings, ${errors.length} errors`);
