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
cpSync('docs/timing-method.md', 'dist/timing-method.md');
cpSync('data/replay.json', 'dist/replay.json');
writeFileSync('dist/cadence.json', JSON.stringify(buildCadence(replay)) + '\n');
writeFileSync('dist/research.json', JSON.stringify(research) + '\n');
cpSync('data/aggregation-2026.json', 'dist/aggregation-2026.json');
cpSync('data/roster-2026', 'dist/roster-2026', { recursive: true });
cpSync('data/council-meta-2026.json', 'dist/council-meta-2026.json');

const researchFiles = {
  2022: ['official-results.json', 'expansion.json', 'coverage.json', 'sources.json', 'review-accuracy.json', 'sampling-sensitivity.json'],
  2026: ['live-smoke.json'],
};
for (const [year, files] of Object.entries(researchFiles)) {
  mkdirSync(`dist/research/${year}`, { recursive: true });
  for (const file of files) cpSync(`data/research/${year}/${file}`, `dist/research/${year}/${file}`);
}

// Version page-level CSS/JS URLs by content so a deploy can never mix a cached old script with new styles.
{
  const { createHash } = await import('node:crypto');
  const { readFileSync: read, writeFileSync: write, existsSync } = await import('node:fs');
  const version = (file: string) => createHash('sha256').update(read(file)).digest('hex').slice(0, 10);
  const timing = 'dist/assets/timing-page.js';
  write(timing, read(timing, 'utf8').replaceAll('./timing.js', `./timing.js?v=${version('dist/assets/timing.js')}`));
  for (const page of ['dist/index.html', 'dist/status.html', 'dist/archive.html', 'dist/timing.html']) {
    if (!existsSync(page)) continue;
    const html = read(page, 'utf8').replace(/((?:href|src)=")(\.?\/(?:[\w-]+\.css|assets\/[\w-]+\.js))(")/g, (_, open, url, close) => {
      const file = `dist/${url.replace(/^\.?\//, '')}`;
      if (!existsSync(file)) return `${open}${url}${close}`;
      return `${open}${url}?v=${version(file)}${close}`;
    });
    write(page, html);
  }
}
