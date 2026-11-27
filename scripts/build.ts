import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Race } from '../src/capture-research.ts';
import type { ContestCatalog, ContestKind, Result } from '../src/observatory.ts';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json'], { stdio: 'inherit' });
cpSync('public/logos', 'dist/logos', { recursive: true });
for (const file of ['index.html', 'observatory.css']) cpSync(`public/${file}`, `dist/${file}`);
for (const file of ['2020/pts-reference.json', '2020/official-results.json', '2022/taipei-official.json']) {
  mkdirSync(`dist/research/${file.split('/')[0]}`, { recursive: true });
  cpSync(`data/research/${file}`, `dist/research/${file}`);
}

const geography = JSON.parse(readFileSync('public/map/taiwan.json', 'utf8'));
writeFileSync('dist/regions.json', JSON.stringify({
  boundary: geography.boundary,
  counties: geography.counties.map(({ name, point, box, shape }: Record<string, unknown>) => ({ name, point, box, shape })),
}));

const rehearsalRoster = JSON.parse(readFileSync('data/research/2022/rehearsal-roster.json', 'utf8')) as {
  races: Race[];
  results: Record<string, Result>;
};
const rehearsalKinds = new Map<string, ContestKind>([
  ['C1', '直轄市長'],
  ['C2', '縣市長'],
  ['T1', '直轄市議員'],
  ['T2', '縣市議員'],
  ['D1', '鄉鎮市長'],
  ['R1', '鄉鎮市民代表'],
  ['R2', '鄉鎮市民代表'],
  ['V1', '村里長'],
  ['D2', '直轄市山地原住民區長'],
  ['R3', '直轄市山地原住民區民代表'],
  ['A1', '憲法複決'],
]);
const rehearsalContests: ContestCatalog = [];
for (const [subject, kind] of rehearsalKinds) {
  for (const race of rehearsalRoster.races.filter(item => item.subject === subject)) {
    let label = race.themeName.trim();
    if (race.kind === 'mayor') label = `${race.city}長`;
    if (race.kind === 'council') {
      const category = race.legislatorDesc && race.legislatorDesc !== '區域' ? race.legislatorDesc : undefined;
      label = [`${race.city}議員`, category, race.district].filter(Boolean).join('・');
    }
    rehearsalContests.push({
      id: race.id, label, kind, county: race.kind === 'referendum' ? undefined : race.city,
      choices: race.candidates.map(candidate => candidate.name), official: rehearsalRoster.results[race.id],
    });
  }
}
if (rehearsalContests.length !== rehearsalRoster.races.length) throw new Error('Unmapped 2022 election category');
writeFileSync('dist/contests-2022.json', JSON.stringify(rehearsalContests));

const population = JSON.parse(readFileSync('data/research/2026/population.json', 'utf8'));
const contests = population.races.map(({ id, themeName, city, kind, candidates }: {
  id: string; themeName: string; city: string; kind: string; candidates: { name: string }[];
}) => ({
  id, label: themeName.trim(), county: city, kind: kind === 'mayor' ? '縣市首長' : '縣市議員',
  choices: candidates.map(candidate => candidate.name),
}));
contests.push({ id: '2026-referendum-22', label: '全國性公投第22案', kind: '公投', choices: ['同意', '不同意'] });
writeFileSync('dist/contests-2026.json', JSON.stringify(contests));
