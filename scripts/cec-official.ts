// Poll the CEC mayor result pages once and write an OfficialSnapshot; append it to a JSONL history.
// Usage: node scripts/cec-official.ts <out.json> [history.jsonl]
import { appendFileSync, renameSync, writeFileSync } from 'node:fs';
import { CEC_MAYOR_PAGES, cecMayorUrl, parseCecMayorPage, type OfficialRace } from '../src/cec-official.ts';

const [out, history] = process.argv.slice(2);
if (!out) throw new Error('usage: cec-official.ts <out.json> [history.jsonl]');
const races: OfficialRace[] = [];
const errors: string[] = [];
await Promise.all(CEC_MAYOR_PAGES.map(async ([city, code]) => {
  const url = cecMayorUrl(code);
  try {
    const response = await fetch(url, { headers: { 'User-Agent': 'tally.observe.tw (+https://tally.observe.tw)' }, signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    races.push(parseCecMayorPage(await response.text(), city, url));
  } catch (error) {
    errors.push(`${city}: ${String(error)}`);
  }
}));
races.sort((a, b) => CEC_MAYOR_PAGES.findIndex(([city]) => city === a.city) - CEC_MAYOR_PAGES.findIndex(([city]) => city === b.city));
const snapshot = { source: 'cec-web', generatedAt: new Date().toISOString(), races, ...(errors.length ? { errors } : {}) };
const body = JSON.stringify(snapshot);
writeFileSync(`${out}.tmp`, body + '\n');
renameSync(`${out}.tmp`, out);
if (history) appendFileSync(history, body + '\n');
console.log(`${races.length} races, ${errors.length} errors`);
