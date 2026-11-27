// Export display-sized stills from local, hash-checked capture logs. Raw frames stay in scratch.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import type { CaptureRecord } from './capture.ts';
import { ffmpeg, readJsonl, run } from './tools.ts';

const [output, ...logs] = process.argv.slice(2);
if (!output || !logs.length) throw new Error('Usage: prepare-frame-images.ts OUTPUT CAPTURES.jsonl ...');

function locate(path: string, log: string): string | undefined {
  if (isAbsolute(path)) return existsSync(path) ? path : undefined;
  let folder = dirname(resolve(log));
  while (folder !== dirname(folder)) {
    const candidate = resolve(folder, path);
    if (existsSync(candidate)) return candidate;
    folder = dirname(folder);
  }
}

const frames = new Map<string, { path: string; hash: string }>();
for (const log of logs) for (const row of readJsonl<CaptureRecord>(log)) {
  if (!row.ok || !row.sha256 || !/^[\w-]{11}$/.test(row.videoId) ||
      !Number.isSafeInteger(row.offsetSeconds) || row.offsetSeconds < 0 ||
      !/\.jpe?g$/i.test(row.file)) continue;
  const path = locate(row.file, log);
  if (path) frames.set(`${row.videoId}/${row.offsetSeconds}.webp`, { path, hash: row.sha256 });
}
const queue = [...frames.entries()];
let generated = 0;
const errors: string[] = [];
async function encode() {
  for (let job = queue.pop(); job; job = queue.pop()) {
    const [key, input] = job;
    const target = resolve(output, key);
    if (existsSync(target)) continue;
    const hash = createHash('sha256').update(readFileSync(input.path)).digest('hex');
    if (hash !== input.hash) {
      errors.push(`Digest mismatch: ${basename(input.path)}`);
      continue;
    }
    mkdirSync(dirname(target), { recursive: true });
    const temporary = target + '.partial.webp';
    try {
      await run(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-threads', '1', '-i', input.path,
        '-filter_threads', '1', '-vf', 'scale=min(720\\,iw):-2', '-frames:v', '1', '-c:v', 'libwebp',
        '-quality', '63', '-threads', '1', '-y', temporary], { timeoutMs: 15_000 });
      renameSync(temporary, target);
      generated++;
    } catch {
      errors.push(`Could not encode: ${key}`);
    }
  }
}
await Promise.all(Array.from({ length: 6 }, encode));
console.log(`Available inputs ${frames.size}, newly encoded ${generated}, errors ${errors.length}`);
if (errors.length) throw new Error(errors.slice(0, 10).join('\n'));
