import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { python } from './tools.ts';

export type OcrBox = { box: [number, number, number, number]; text: string; norm: string; score: number };
export type OcrResult = { file: string; engine: string; boxes: OcrBox[]; error?: string };

export class OcrWorker {
  private child: ChildProcessWithoutNullStreams;
  private waiting: { accept: (line: string) => void; reject: (error: Error) => void }[] = [];
  private failure?: Error;
  constructor(engine = process.env.TALLY_OCR_ENGINE ?? 'rapidocr') {
    const script = fileURLToPath(new URL('./ocr_worker.py', import.meta.url));
    this.child = spawn(python, ['-I', script, '--engine', engine], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    this.child.stderr.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-1000); });
    this.child.on('error', error => this.fail(error));
    this.child.stdin.on('error', error => this.fail(error));
    this.child.on('close', (code, signal) => this.fail(new Error(`OCR worker exited (${signal ?? code}): ${stderr.trim()}`)));
    createInterface({ input: this.child.stdout }).on('line', line => this.waiting.shift()?.accept(line));
  }
  private fail(error: Error) {
    this.failure ??= error;
    for (const pending of this.waiting.splice(0)) pending.reject(this.failure);
  }
  private stop(error: Error) {
    this.fail(error);
    this.child.kill('SIGKILL');
  }
  private request<T>(payload: object): Promise<T> {
    return new Promise((resolve, reject) => {
      if (this.failure) { reject(this.failure); return; }
      const timeout = setTimeout(() => this.stop(new Error('OCR request timed out after 30 seconds')), 30_000);
      this.waiting.push({
        reject(error) {
          clearTimeout(timeout);
          reject(error);
        },
        accept(line) {
          clearTimeout(timeout);
          try {
            const value = JSON.parse(line);
            if (value.error) reject(new Error(value.error)); else resolve(value as T);
          } catch (error) { reject(error); }
        },
      });
      this.child.stdin.write(`${JSON.stringify(payload)}\n`);
    });
  }
  async ocr(file: string) {
    const result = await this.request<OcrResult>({ op: 'ocr', file });
    if (result?.file === file && Array.isArray(result.boxes)) return result;
    const error = new Error('OCR worker returned a response for the wrong frame');
    this.stop(error);
    throw error;
  }
  async norm(texts: string[]) { return (await this.request<{ norm: string[] }>({ op: 'norm', texts })).norm; }
  async replayText(file: string, areas: [number, number, number, number][]) {
    return (await this.request<{ text: string[] }>({ op: 'replay-text', file, areas })).text;
  }
  async replayColors(file: string, points: [number, number][]) {
    return (await this.request<{ colors: (number | null)[] }>({ op: 'replay-colors', file, points })).colors;
  }
  async replayDigits(file: string, crops: [width: number, height: number, x: number, y: number][]) {
    return (await this.request<{ digits: string[] }>({ op: 'replay-digits', file, crops })).digits;
  }
  info() { return this.request<{ engine: string; models: Record<string, string> }>({ op: 'info' }); }
  close() { this.child.stdin.end(); }
}
