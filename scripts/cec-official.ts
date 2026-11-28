// Poll CEC result pages once and write an OfficialSnapshot; append it to a JSONL history.
// Usage: node scripts/cec-official.ts <out.json> [history.jsonl] [--council <council-meta-2026.json> | --pages <cec-local-pages-2026.json>]
// Default: the 22 mayor pages. With --council: every council district page in the meta file; with --pages: every race in a
// { raceId: url } map (township heads, representatives, village chiefs). Both are fetched a few at a time.
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { CEC_MAYOR_PAGES, cecMayorUrl, mayorRaceId, parseCecPage, type OfficialRace } from '../src/cec-official.ts';

const args = process.argv.slice(2);
const councilAt = args.indexOf('--council');
const councilMeta = councilAt >= 0 ? args.splice(councilAt, 2)[1] : undefined;
const pagesAt = args.indexOf('--pages');
const pageMap = pagesAt >= 0 ? args.splice(pagesAt, 2)[1] : undefined;
// Village and township race ids carry the place as 縣市+鄉鎮(+村里); the first three characters are the county.
const cityOf = (raceId: string) => (raceId.split('-')[2] ?? '').slice(0, 3);
const [out, history] = args;
if (!out) throw new Error('usage: cec-official.ts <out.json> [history.jsonl] [--council <meta.json>]');
const pages: { raceId: string; city: string; url: string }[] = pageMap
  ? Object.entries(JSON.parse(readFileSync(pageMap, 'utf8')) as Record<string, string>).map(([raceId, url]) => ({ raceId, city: cityOf(raceId), url }))
  : councilMeta
  ? Object.entries(JSON.parse(readFileSync(councilMeta, 'utf8')) as Record<string, { url: string }>)
    .map(([raceId, meta]) => ({ raceId, city: raceId.split('-')[2], url: meta.url }))
  : CEC_MAYOR_PAGES.map(([city, code]) => ({ raceId: mayorRaceId(city), city, url: cecMayorUrl(code) }));
const races: OfficialRace[] = [];
const previous = new Map<string, OfficialRace>();
try {
  if (existsSync(out)) for (const race of (JSON.parse(readFileSync(out, 'utf8')) as { races?: OfficialRace[] }).races ?? []) previous.set(race.raceId, race);
} catch { /* first run or a torn file: start fresh */ }
const errors: string[] = [];
const queue = [...pages];
await Promise.all(Array.from({ length: pageMap ? 6 : councilMeta ? 6 : pages.length }, async () => {
  for (let page = queue.shift(); page; page = queue.shift()) {
    // On a cache miss the CEC's CDN may redirect to the site's front page instead of the result: try again after a pause.
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await fetch(page.url, { headers: { 'User-Agent': 'tally.observe.tw (+https://tally.observe.tw)' }, signal: AbortSignal.timeout(20_000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        if (response.redirected) throw new Error('redirected to the CEC front page');
        races.push(parseCecPage(await response.text(), page.raceId, page.city, page.url));
        break;
      } catch (error) {
        if (attempt < 2 && !String(error).includes('HTTP 404')) { await new Promise(resolve => setTimeout(resolve, 2000 * (attempt + 1))); continue; }
        // Keep the previous reading for this race rather than dropping it.
        const kept = previous.get(page.raceId);
        if (kept) races.push(kept);
        errors.push(`${page.raceId}: ${String(error)}`);
        break;
      }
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
