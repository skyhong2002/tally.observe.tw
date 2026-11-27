import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { validate } from '../src/replay.ts';
import { buildCadence } from './build-cadence.ts';
import { buildResearch } from './build-research.ts';

const replay = JSON.parse(readFileSync('data/replay.json', 'utf8'));
validate(replay);
const research = buildResearch(replay);
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json'], { stdio: 'inherit' });
cpSync('public', 'dist', { recursive: true });
cpSync('data/replay.json', 'dist/replay.json');
writeFileSync('dist/cadence.json', JSON.stringify(buildCadence(replay)) + '\n');
writeFileSync('dist/research.json', JSON.stringify(research) + '\n');

const researchFiles = {
  2020: ['replay-drill.json', 'pts-reference.json', 'official-results.json'],
  2022: ['official-results.json', 'expansion.json', 'coverage.json', 'sources.json', 'review-accuracy.json', 'sampling-sensitivity.json'],
  2026: ['live-smoke.json'],
};
for (const [year, files] of Object.entries(researchFiles)) {
  mkdirSync(`dist/research/${year}`, { recursive: true });
  for (const file of files) cpSync(`data/research/${year}/${file}`, `dist/research/${year}/${file}`);
}
