import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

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
const population = JSON.parse(readFileSync('data/research/2026/population.json', 'utf8'));
const contests = population.races.map(({ id, themeName, city, kind, candidates }: {
  id: string; themeName: string; city: string; kind: string; candidates: { name: string }[];
}) => ({
  id, label: themeName.trim(), county: city, kind: kind === 'mayor' ? '縣市首長' : '縣市議員',
  choices: candidates.map(candidate => candidate.name),
}));
contests.push({ id: '2026-referendum-22', label: '全國性公投第22案', kind: '公投', choices: ['同意', '不同意'] });
writeFileSync('dist/contests-2026.json', JSON.stringify(contests));
