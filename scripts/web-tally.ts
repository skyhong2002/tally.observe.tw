import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, mkdtemp, open, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isDistrictLabel, isWebSourceId, parseWebTally, webRequestUrl, webSources } from '../src/web-tally.ts';
import type { WebOutcome, WebSourceId } from '../src/web-tally.ts';

const maxBodyBytes = 1024 * 1024;
const timeoutMs = 8_000;
const evidenceVersion = 1;
const manifestFile = 'evidence.json';
const bodyFile = 'response.raw';

type ResponseMetadata = {
  status: number;
  contentType: string | null;
  retryAfter: string | null;
};
type Evidence = {
  version: 1;
  sourceId: WebSourceId;
  requestedDistrict: string;
  pageUrl: string;
  requestUrl: string | null;
  requestStartedAt: string | null;
  capturedAt: string;
  response: ResponseMetadata | null;
  failure: string | null;
  body: { bytes: number; sha256: string } | null;
};

function digest(body: Buffer): string {
  return createHash('sha256').update(body).digest('hex');
}

async function readLocal(path: string, limit: number): Promise<Buffer> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > limit) throw new Error('本機證據必須是符合大小上限的一般檔案');
    // A file modified concurrently can grow past its original stat size.
    const buffer = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) throw new Error('讀取本機證據時檔案大小已改變');
    return buffer.subarray(0, offset);
  } finally {
    await file.close();
  }
}

async function readBody(response: Response): Promise<Buffer> {
  const size = response.headers.get('content-length');
  const reader = response.body?.getReader();
  if (size !== null && Number(size) > maxBodyBytes) {
    void reader?.cancel().catch(() => undefined);
    throw new Error('body-too-large');
  }
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, bytes);
      bytes += value.byteLength;
      if (bytes > maxBodyBytes) {
        void reader.cancel().catch(() => undefined);
        throw new Error('body-too-large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

function parseBody(id: WebSourceId, district: string, body: Buffer, capturedAt: string | null): WebOutcome {
  try {
    return parseWebTally(id, district, new TextDecoder('utf-8', { fatal: true }).decode(body), capturedAt);
  } catch {
    return { status: 'needs-review', reason: 'invalid-utf8' };
  }
}

function interpret(evidence: Evidence, body: Buffer | null, mode: 'capture' | 'replay', evidencePath: string) {
  const { sourceId, requestedDistrict, requestUrl, pageUrl, capturedAt, requestStartedAt, response } = evidence;
  const base = {
    version: evidenceVersion, mode, channel: 'web', sourceId, year: webSources[sourceId].year,
    requestedDistrict, requestUrl, pageUrl, capturedAt, requestStartedAt, response, evidencePath,
  };
  if (requestUrl === null) return { ...base, status: 'no-tally-url', reason: 'announcement-only' };
  if (evidence.failure || body === null) {
    return { ...base, status: 'unavailable', reason: evidence.failure ?? 'missing-body' };
  }
  const mime = response?.contentType?.split(';', 1)[0].trim().toLowerCase();
  const expected = webSources[sourceId].format === 'json' ? 'application/json' : 'text/html';
  if (mime !== expected) return { ...base, status: 'needs-review', reason: 'unexpected-content-type' };
  return { ...base, ...parseBody(sourceId, requestedDistrict, body, capturedAt) };
}

async function evidenceDirectory(): Promise<string> {
  const scratch = join(await realpath(process.cwd()), 'scratch');
  const directory = join(scratch, 'web-tally');
  for (const path of [scratch, directory]) {
    await mkdir(path, { mode: 0o700 }).catch(error => {
      if (error.code !== 'EEXIST') throw error;
    });
    if (await realpath(path) !== path) throw new Error('證據目錄不可使用符號連結');
  }
  return directory;
}

export async function captureWebTally(
  sourceId: WebSourceId, requestedDistrict: string, options: { directory?: string; timeoutMs?: number } = {},
) {
  const directory = options.directory ?? await evidenceDirectory();
  const staging = await mkdtemp(join(directory, '.capture-'));
  const source = webSources[sourceId];
  const requestUrl = webRequestUrl(sourceId);
  const requestStartedAt = requestUrl === null ? null : new Date().toISOString();
  let response: ResponseMetadata | null = null;
  let failure: string | null = null;
  let body: Buffer | null = null;
  try {
    if (requestUrl !== null) {
      const signal = AbortSignal.timeout(Math.max(1, Math.min(timeoutMs, options.timeoutMs ?? timeoutMs)));
      try {
        const fetched = await fetch(requestUrl, {
          method: 'GET', redirect: 'manual', credentials: 'omit', signal,
          headers: {
            accept: source.format === 'json' ? 'application/json' : 'text/html',
            'cache-control': 'no-cache',
            'user-agent': 'tally.observe.tw/web-tally (public election observation)',
          },
        });
        response = {
          status: fetched.status,
          contentType: fetched.headers.get('content-type'),
          retryAfter: fetched.headers.get('retry-after'),
        };
        if (fetched.status === 200) {
          body = await readBody(fetched);
        } else {
          failure = fetched.status >= 300 && fetched.status < 400 ? 'redirect' : 'http-error';
          void fetched.body?.cancel().catch(() => undefined);
        }
      } catch (error) {
        failure = signal.aborted ? 'timeout' :
          error instanceof Error && error.message === 'body-too-large' ? 'body-too-large' : 'network-error';
      }
    }
    const capturedAt = new Date().toISOString();
    const evidence: Evidence = {
      version: evidenceVersion, sourceId, requestedDistrict, pageUrl: source.pageUrl,
      requestUrl, requestStartedAt, capturedAt, response, failure,
      body: body === null ? null : { bytes: body.length, sha256: digest(body) },
    };
    const destination = join(directory, `${capturedAt.replace(/[:.]/g, '-')}-${randomUUID()}`);
    const evidencePath = relative(process.cwd(), join(destination, manifestFile));
    const outcome = interpret(evidence, body, 'capture', evidencePath);
    if (body !== null) await writeFile(join(staging, bodyFile), body, { mode: 0o600, flag: 'wx' });
    await writeFile(join(staging, manifestFile), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    await rename(staging, destination);
    return outcome;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

function isIsoTime(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value;
}

async function replay(path: string) {
  const evidence: Evidence = JSON.parse((await readLocal(path, 32 * 1024)).toString('utf-8'));
  if (!evidence || evidence.version !== evidenceVersion || !isWebSourceId(evidence.sourceId) ||
    typeof evidence.requestedDistrict !== 'string' || !isDistrictLabel(evidence.requestedDistrict) ||
    evidence.pageUrl !== webSources[evidence.sourceId].pageUrl ||
    evidence.requestUrl !== webRequestUrl(evidence.sourceId) || !isIsoTime(evidence.capturedAt) ||
    (evidence.requestUrl === null ? evidence.requestStartedAt !== null :
      !isIsoTime(evidence.requestStartedAt) || evidence.requestStartedAt > evidence.capturedAt)) {
    throw new Error('證據清單版本、來源或時間不符');
  }
  let body: Buffer | null = null;
  if (evidence.body !== null) {
    if (evidence.response?.status !== 200 || evidence.failure !== null || evidence.requestUrl === null) {
      throw new Error('證據清單的 HTTP 狀態與回應檔案不符');
    }
    body = await readLocal(join(dirname(path), bodyFile), maxBodyBytes);
    if (body.length !== evidence.body.bytes || digest(body) !== evidence.body.sha256) {
      throw new Error('原始回應與證據清單的 SHA-256 或位元組數不符');
    }
  }
  return interpret(evidence, body, 'replay', path);
}

const usage = `node scripts/web-tally.ts sources
node scripts/web-tally.ts capture --source <ID> --district <原頁縣市名>
node scripts/web-tally.ts replay --evidence <evidence.json>
node scripts/web-tally.ts fixture --source <ID> --district <原頁縣市名> --file <離線樣本>`;

async function main(args: string[]) {
  const [command, ...options] = args;
  if (command === 'sources' && options.length === 0) {
    return Object.entries(webSources).map(([sourceId, source]) => ({ sourceId, channel: 'web', ...source }));
  }
  if (command === 'replay') {
    const { values } = parseArgs({ args: options, options: { evidence: { type: 'string' } } });
    if (values.evidence) return replay(resolve(values.evidence));
  }
  if (command === 'capture' || command === 'fixture') {
    const { values } = parseArgs({ args: options, options: {
      source: { type: 'string' }, district: { type: 'string' },
      ...command === 'fixture' ? { file: { type: 'string' as const } } : {},
    } });
    if (!values.source || !isWebSourceId(values.source) || !values.district || !isDistrictLabel(values.district)) {
      throw new Error(`來源 ID 或縣市名稱有誤\n${usage}`);
    }
    if (command === 'capture') return captureWebTally(values.source, values.district);
    if (typeof values.file === 'string' && values.file) {
      const source = webSources[values.source];
      const body = await readLocal(values.file, maxBodyBytes);
      return {
        version: evidenceVersion, mode: 'fixture', channel: 'web', sourceId: values.source,
        year: source.year, pageUrl: source.pageUrl, requestedDistrict: values.district,
        capturedAt: null, evidencePath: null, ...parseBody(values.source, values.district, body, null),
      };
    }
  }
  throw new Error(usage);
}

if (process.argv[1] && await realpath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length === 1 && args[0] === '--help') console.log(usage);
    else console.log(JSON.stringify(await main(args)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : '網頁採集命令執行失敗');
    process.exitCode = 1;
  }
}
