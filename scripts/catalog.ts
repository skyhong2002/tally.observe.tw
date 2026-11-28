import { readFile, writeFile } from 'node:fs/promises';
import type { Contest } from '../src/tally.ts';

const origin = 'https://mayor2026.observe.tw/api/elections/2026/candidates.json';
const raw = process.argv[2] ? await readFile(process.argv[2], 'utf8') : await (async () => {
  const response = await fetch(origin, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw Error(`Catalog HTTP ${response.status}`);
  return response.text();
})();
const { candidates, total, electionDay } = JSON.parse(raw);
if (electionDay !== '2026-11-28' || !Array.isArray(candidates) || candidates.length !== total) throw Error('Incomplete 2026 catalog');
const contests = new Map<string, Contest>();
const ids = new Set<string>();
for (const candidate of candidates) {
  const { id, category, county, countyLabel, district, districtKey, name, number } = candidate;
  if (![id, category, county, countyLabel, district, districtKey, name].every(value => typeof value === 'string' && value.trim()) ||
      !Number.isSafeInteger(number) || number < 1 || ids.has(id)) throw Error(`Invalid catalog entry: ${id}`);
  ids.add(id);
  const key = `${county}-${category}-${districtKey}`;
  const contest: Contest = contests.get(key) ?? { id: key, category, county: countyLabel, district, entries: [] };
  if (contest.district !== district || contest.entries.some(entry => entry.number === number)) throw Error(`Conflicting ballot: ${key}`);
  contest.entries.push({ id: String(number), name, number });
  contests.set(key, contest);
}
await writeFile('data/2026-contests.json', '[\n' + [...contests.values()].map(contest => JSON.stringify(contest)).join(',\n') + '\n]\n');
console.log(`${contests.size} contests / ${ids.size} candidates`);
