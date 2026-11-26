import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { python } from './tools.ts';

export type OcrBox = { box: [number, number, number, number]; text: string; norm: string; score: number };
export type OcrResult = { file: string; engine: string; boxes: OcrBox[]; error?: string };

export class OcrWorker {
  private child: ChildProcessWithoutNullStreams;
  private waiting: ((line: string) => void)[] = [];
  constructor(engine = process.env.TALLY_OCR_ENGINE ?? 'rapidocr') {
    const script = fileURLToPath(new URL('./ocr_worker.py', import.meta.url));
    this.child = spawn(python, ['-I', script, '--engine', engine], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.child.stderr.on('data', () => {});
    createInterface({ input: this.child.stdout }).on('line', line => this.waiting.shift()?.(line));
  }
  private request<T>(payload: object): Promise<T> {
    return new Promise((resolve, reject) => {
      this.waiting.push(line => {
        const value = JSON.parse(line);
        if (value.error) reject(new Error(value.error)); else resolve(value as T);
      });
      this.child.stdin.write(`${JSON.stringify(payload)}\n`);
    });
  }
  ocr(file: string) { return this.request<OcrResult>({ op: 'ocr', file }); }
  async norm(texts: string[]) { return (await this.request<{ norm: string[] }>({ op: 'norm', texts })).norm; }
  info() { return this.request<{ engine: string; models: Record<string, string> }>({ op: 'info' }); }
  close() { this.child.stdin.end(); }
}
