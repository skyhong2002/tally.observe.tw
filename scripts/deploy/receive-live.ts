import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

const directory = process.argv[2];
const election = process.argv[3];
const mode = process.argv[4] ?? 'live';
if (!directory || !election) throw new Error('Usage: receive-live.ts STATE_DIRECTORY ELECTION_DATE');

const maxBytes = 8 * 1024 * 1024;
const chunks: Buffer[] = [];
let bytes = 0;
for await (const chunk of process.stdin) {
  bytes += chunk.length;
  if (bytes > maxBytes) throw new Error('Snapshot exceeds the size limit');
  chunks.push(chunk);
}
const snapshot = JSON.parse(Buffer.concat(chunks).toString('utf8'));
const capturedAt = Date.parse(snapshot.generatedAt);
if (snapshot.election !== election || snapshot.mode !== mode || !Number.isFinite(capturedAt)
    || capturedAt > Date.now() + 120_000
    || !['sources', 'contests', 'latest', 'samples'].every(key => Array.isArray(snapshot[key]))) {
  throw new Error('Invalid live snapshot');
}

await mkdir(directory, { recursive: true });
const file = join(directory, 'latest.json');
const previous = await readFile(file, 'utf8').catch(error => {
  if (error.code === 'ENOENT') return undefined;
  throw error;
});
if (previous && Date.parse(JSON.parse(previous).generatedAt) >= capturedAt) process.exit(0);
for (const reading of [...snapshot.latest, ...snapshot.samples]) delete reading.framePath;

const temporary = join(directory, `.latest-${randomUUID()}.json`);
try {
  await writeFile(temporary, JSON.stringify(snapshot) + '\n', { flag: 'wx', mode: 0o644 });
  await rename(temporary, file);
} finally {
  await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
}
