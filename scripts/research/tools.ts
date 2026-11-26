// Local tool discovery and process helpers. Tools live outside the repo (default ~/.cache/tally-observe);
// override with TALLY_YTDLP, TALLY_FFMPEG, TALLY_PYTHON, TALLY_TOOLS.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const toolsDir = process.env.TALLY_TOOLS ?? join(homedir(), '.cache', 'tally-observe');
const pick = (env: string | undefined, local: string, fallback: string) => env ?? (existsSync(local) ? local : fallback);
export const ytdlp = pick(process.env.TALLY_YTDLP, join(toolsDir, 'bin', 'yt-dlp'), 'yt-dlp');
export const ffmpeg = process.env.TALLY_FFMPEG ?? 'ffmpeg';
export const python = pick(process.env.TALLY_PYTHON, join(toolsDir, 'venv', 'bin', 'python'), 'python3');
export const ytdlpArgs = ['--js-runtimes', 'node', '--no-warnings'];

export function run(file: string, args: string[], options: { timeoutMs?: number; input?: string } = {}): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    let env = process.env;
    if (file === ytdlp && !env.TMPDIR) {
      // The packaged executable unpacks before it starts, including on hosts with a small /tmp.
      const unpackDirectory = join(toolsDir, 'tmp');
      mkdirSync(unpackDirectory, { recursive: true, mode: 0o700 });
      env = { ...env, TMPDIR: unpackDirectory };
    }
    const child = execFile(file, args, { env, timeout: options.timeoutMs ?? 120_000, maxBuffer: 256 * 1024 * 1024, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { stderr: String(stderr).slice(-2000) }));
      else resolve({ stdout: String(stdout), stderr: String(stderr) });
    });
    if (options.input !== undefined) child.stdin?.end(options.input);
  });
}

export async function versions(): Promise<Record<string, string>> {
  const out: Record<string, string> = { node: process.version };
  const probe = async (name: string, file: string, args: string[], pick: (text: string) => string) => {
    try { out[name] = pick((await run(file, args, { timeoutMs: 30_000 })).stdout); } catch { out[name] = 'unavailable'; }
  };
  await probe('yt-dlp', ytdlp, ['--version'], text => text.trim());
  await probe('ffmpeg', ffmpeg, ['-version'], text => text.split('\n')[0]);
  await probe('python', python, ['-I', '-c', 'import sys;print(sys.version.split()[0])'], text => text.trim());
  await probe('rapidocr_onnxruntime', python, ['-I', '-c', 'import importlib.metadata as m;print(m.version("rapidocr_onnxruntime"))'], text => text.trim());
  await probe('tesseract', 'tesseract', ['--version'], text => text.split('\n')[0]);
  return out;
}

export const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export async function retry<T>(label: string, attempts: number, task: (attempt: number) => Promise<T>, log: (message: string) => void = console.error): Promise<T> {
  let last: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try { return await task(attempt); } catch (error) {
      last = error;
      log(`${label}: attempt ${attempt}/${attempts} failed: ${String((error as Error).message).split('\n')[0]}`);
      if (attempt < attempts) await sleep(Math.min(30_000, 1500 * 2 ** (attempt - 1)));
    }
  }
  throw last;
}

export function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, 'utf8')) as T;
}

export function readJsonl<T>(file: string): T[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as T);
}

export function argMap(argv: string[]): { flags: Map<string, string>; positional: string[] } {
  const flags = new Map<string, string>();
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const [key, inline] = argv[i].slice(2).split('=', 2);
      if (inline !== undefined) flags.set(key, inline);
      else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) flags.set(key, argv[++i]);
      else flags.set(key, 'true');
    } else positional.push(argv[i]);
  }
  return { flags, positional };
}

export type SourceInput = {
  schema: 'tally-source-input/1';
  election: string;
  timezone: string;
  window: { start: string; end: string };
  sources: { id: string; name: string; publisher: string; kind: string; tier: 'core' | 'extra'; videos: string[]; limitations: string[]; live?: string }[];
};
