// Split the CEC 2026 candidate roster into one small file per county for the election map.
// Usage: node scripts/build-roster-2026.ts [path/to/2026-roster.json]
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { RosterFile, RosterRace } from '../src/map-2026.ts';

type Source = { races: { id: string; kind: string; subject: string; themeName: string; city: string; areaCode: string;
  townships: string[]; candidates: { no: number; name: string }[] }[] };

const input = process.argv[2] ?? '/home/deck/Projects/tally-2020-2026/scratch/live/2026-roster.json';
const roster = JSON.parse(readFileSync(input, 'utf8')) as Source;
const atlas = JSON.parse(readFileSync('public/map/taiwan.json', 'utf8')) as { counties: { id: string; name: string }[] };
const countyId = new Map(atlas.counties.map(county => [county.name, county.id]));

const files = new Map<string, RosterRace[]>([['national', []]]);
for (const race of roster.races) {
  const candidates = [...race.candidates].sort((a, b) => a.no - b.no);
  const compact: RosterRace = { id: race.id, s: race.subject, t: race.themeName, c: candidates.map(item => item.name) };
  if (candidates.some((item, index) => item.no !== index + 1)) compact.n = candidates.map(item => item.no);
  if (race.townships[0]) compact.a = race.townships[0];
  const national = race.kind === 'referendum' || race.kind === 'mayor';
  const file = race.kind === 'referendum' ? 'national' : countyId.get(race.city);
  if (!file) throw new Error(`No map county for ${race.city} (${race.id})`);
  if (!files.has(file)) files.set(file, []);
  files.get(file)!.push(compact);
  if (national && file !== 'national') files.get('national')!.push(compact);
}

rmSync('data/roster-2026', { recursive: true, force: true });
mkdirSync('data/roster-2026', { recursive: true });
let bytes = 0;
for (const [name, races] of files) {
  const body = JSON.stringify({ version: 1, election: '2026-11-28', races } satisfies RosterFile) + '\n';
  bytes += Buffer.byteLength(body);
  writeFileSync(`data/roster-2026/${name}.json`, body);
}
console.log(`${roster.races.length} races → ${files.size} files, ${(bytes / 1024).toFixed(0)} KiB`);
