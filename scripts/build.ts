import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json'], { stdio: 'inherit' });
for (const file of ['index.html', 'observatory.css']) cpSync(`public/${file}`, `dist/${file}`);
for (const file of ['2020/pts-reference.json', '2020/official-results.json', '2022/taipei-official.json']) {
  mkdirSync(`dist/research/${file.split('/')[0]}`, { recursive: true });
  cpSync(`data/research/${file}`, `dist/research/${file}`);
}
