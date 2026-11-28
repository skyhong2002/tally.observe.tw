// Poll CEC result pages once and write an OfficialSnapshot; append it to a JSONL history.
// Usage: node scripts/cec-official.ts <out.json> [history.jsonl] [--council <council-meta-2026.json>]
// Default: the 22 mayor pages. With --council: every council district page listed in the meta file (fetched a few at a time).
import { appendFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { CEC_MAYOR_PAGES, cecMayorUrl, mayorRaceId, parseCecPage, type OfficialRace } from '../src/cec-official.ts';

const args = process.argv.slice(2);
const councilAt = args.indexOf('--council');
const councilMeta = councilAt >= 0 ? args.splice(councilAt, 2)[1] : undefined;
const [out, history] = args;
if (!out) throw new Error('usage: cec-official.ts <out.json> [history.jsonl] [--council <meta.json>]');
const pages: { raceId: string; city: string; url: string }[] = councilMeta
  ? Object.entries(JSON.parse(readFileSync(councilMeta, 'utf8')) as Record<string, { url: string }>)
    .map(([raceId, meta]) => ({ raceId, city: raceId.split('-')[2], url: meta.url }))
  : CEC_MAYOR_PAGES.map(([city, code]) => ({ raceId: mayorRaceId(city), city, url: cecMayorUrl(code) }));
const races: OfficialRace[] = [];
const errors: string[] = [];
const queue = [...pages];
await Promise.all(Array.from({ length: councilMeta ? 6 : pages.length }, async () => {
  for (let page = queue.shift(); page; page = queue.shift()) {
    try {
      const response = await fetch(page.url, { headers: { 'User-Agent': 'tally.observe.tw (+https://tally.observe.tw)' }, signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      races.push(parseCecPage(await response.text(), page.raceId, page.city, page.url));
    } catch (error) {
      errors.push(`${page.raceId}: ${String(error)}`);
    }
  }
}));
const order = new Map(pages.map((page, index) => [page.raceId, index]));
races.sort((a, b) => order.get(a.raceId)! - order.get(b.raceId)!);
const snapshot = { source: 'cec-web', generatedAt: new Date().toISOString(), races, ...(errors.length ? { errors } : {}) };
const body = JSON.stringify(snapshot);
writeFileSync(`${out}.tmp`, body + '\n');
renameSync(`${out}.tmp`, out);
if (history) appendFileSync(history, body + '\n');
console.log(`${races.length} races, ${errors.length} errors`);
