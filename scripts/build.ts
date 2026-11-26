import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { validate } from '../src/replay.ts';

validate(JSON.parse(readFileSync('data/replay.json', 'utf8')));
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json'], { stdio: 'inherit' });
cpSync('public', 'dist', { recursive: true });
cpSync('data/replay.json', 'dist/replay.json');
