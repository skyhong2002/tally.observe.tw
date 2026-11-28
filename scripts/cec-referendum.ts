// Poll the CEC 2026 national referendum pages (country + 22 counties) once; write a ReferendumSnapshot and append it to a JSONL history.
// Usage: node scripts/cec-referendum.ts <out.json> [history.jsonl]
import { appendFileSync, renameSync, writeFileSync } from 'node:fs';
import { CEC_MAYOR_PAGES, parseCecReferendumPage, parseCecReferendumQuestion, REFERENDUM_CASE, referendumRaceId, referendumUrl,
  type ReferendumResult } from '../src/cec-official.ts';

const [out, history] = process.argv.slice(2);
if (!out) throw new Error('usage: cec-referendum.ts <out.json> [history.jsonl]');
const get = async (url: string) => {
  const response = await fetch(url, { headers: { 'User-Agent': 'tally.observe.tw (+https://tally.observe.tw)' }, signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
};
const pages: [area: string | undefined, code: string][] = [[undefined, '00000'], ...CEC_MAYOR_PAGES];
const results: ReferendumResult[] = [];
const errors: string[] = [];
let question: string | undefined;
await Promise.all([
  get('https://vote.cec.gov.tw/2026-ref/zh-TW/F1/question.html').then(html => { question = parseCecReferendumQuestion(html); })
    .catch(error => errors.push(`question: ${String(error)}`)),
  ...pages.map(async ([area, code]) => {
    const url = referendumUrl(code);
    try {
      results.push(parseCecReferendumPage(await get(url), referendumRaceId(area), area ?? '全國', url));
    } catch (error) {
      errors.push(`${area ?? '全國'}: ${String(error)}`);
    }
  }),
]);
const order = new Map(pages.map(([area], index) => [referendumRaceId(area), index]));
results.sort((a, b) => order.get(a.raceId)! - order.get(b.raceId)!);
const snapshot = { source: 'cec-web', generatedAt: new Date().toISOString(), case: REFERENDUM_CASE, ...(question ? { question } : {}), results,
  ...(errors.length ? { errors } : {}) };
const body = JSON.stringify(snapshot);
writeFileSync(`${out}.tmp`, body + '\n');
renameSync(`${out}.tmp`, out);
if (history) appendFileSync(history, body + '\n');
console.log(`${results.length} areas, ${errors.length} errors`);
