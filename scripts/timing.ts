// Emit the same CSV as the static research page, with no network access.
import { readFileSync } from 'node:fs';
import type { Archive } from '../src/timing-contract.ts';
import { analyze, csv, selectRows } from '../src/timing.ts';

function run(args: string[]) {
  const [path, city, name, thresholdText, source = 'all'] = args;
  if (args.length < 4 || args.length > 5) {
    throw new Error('用法：node scripts/timing.ts <mayors.json> <縣市> <候選人> <門檻票數> [all|median|screen|api|來源 ID]');
  }
  if (!/^[0-9]+$/.test(thresholdText)) throw new RangeError('門檻須為正整數');
  const archive = JSON.parse(readFileSync(path, 'utf8')) as Archive;
  if (archive.start !== '2026-11-28T16:00:00+08:00') throw new Error('請提供 2026 開票時間軸的 mayors.json');
  const race = archive.races.find(item => item.city === city);
  if (!race) throw new RangeError(`找不到縣市：${city}`);
  if (!race.candidates.some(candidate => candidate.name === name)) throw new RangeError(`找不到候選人：${name}`);
  const threshold = Number(thresholdText);
  const rows = selectRows(analyze(archive, race, name, threshold), source);
  process.stdout.write(csv(archive, race, name, threshold, rows));
}

try {
  run(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
