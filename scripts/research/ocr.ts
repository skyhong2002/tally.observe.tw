// Run OCR over captured frames (resumable). Raw OCR boxes stay local in scratch (gitignored).
// Usage: node scripts/research/ocr.ts [--dir scratch/research/2022] [--limit N] [--only cec,ttv]
import { appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { CaptureRecord } from './capture.ts';
import { OcrWorker } from './ocr-client.ts';
import { argMap, readJsonl } from './tools.ts';

const { flags } = argMap(process.argv.slice(2));
const dir = flags.get('dir') ?? 'scratch/research/2022';
const out = join(dir, 'ocr.jsonl');
const only = flags.get('only')?.split(',');
const doneFiles = new Set(readJsonl<{ file: string; error?: string }>(out).filter(r => !r.error).map(r => r.file));
const captures = readJsonl<CaptureRecord>(join(dir, 'captures.jsonl'))
  .filter(r => r.ok && existsSync(r.file) && !doneFiles.has(r.file) && (!only || only.includes(r.source)));
const todo = [...new Map(captures.map(r => [r.file, r])).values()].slice(0, Number(flags.get('limit') ?? Infinity));
console.error(`ocr pending=${todo.length}`);
const worker = new OcrWorker();
let n = 0;
for (const record of todo) {
  const started = Date.now();
  try {
    const result = await worker.ocr(record.file);
    appendFileSync(out, `${JSON.stringify({ ...result, source: record.source, videoId: record.videoId, offsetSeconds: record.offsetSeconds, ocrAt: new Date().toISOString(), ms: Date.now() - started })}\n`);
  } catch (error) {
    appendFileSync(out, `${JSON.stringify({ file: record.file, source: record.source, videoId: record.videoId, offsetSeconds: record.offsetSeconds, error: String((error as Error).message), ocrAt: new Date().toISOString() })}\n`);
  }
  if (++n % 100 === 0) console.error(`ocr ${n}/${todo.length}`);
}
worker.close();
console.error(`ocr done ${n}`);
