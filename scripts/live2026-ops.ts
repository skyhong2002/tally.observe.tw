import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join, normalize, resolve, sep } from 'node:path';

export type Mode = 'live' | 'drill';
export type Source = {
  id: string;
  name: string;
  kind: 'broadcast' | 'website' | 'official-data';
  status: 'ready' | 'candidate' | 'scheduled';
  collect: boolean;
  url: string | null;
  reference: string;
  note: string;
};
export type Adapter = { program: string; args: string[] };
export type Plan = {
  timezone: 'Asia/Taipei';
  start: string;
  stop: string;
  intervalSeconds: number;
  retrySeconds: number;
  timeoutSeconds: number;
  sources: Source[];
  mode: Mode;
  adapter: Adapter;
};
export type Phase = 'preflight' | 'live' | 'recover';
export type Request = {
  version: 1;
  mode: Mode;
  phase: Phase;
  source: Source;
  slot: string;
  slotEndsAt: string;
  requestedAt: string;
  timeoutMs: number;
  evidenceDir: 'evidence';
};
const adapterStatuses = ['captured', 'unavailable', 'not-started', 'ended', 'missing'] as const;
type Result = {
  status: typeof adapterStatuses[number] | 'adapter-error' | 'timeout' | 'interrupted';
  note?: string;
  observedAt?: string;
  retryAfterSeconds?: number;
  evidence: { file: string; sha256: string; bytes: number }[];
};
type Attempt = { path: string; request: Request; result?: Result };
type Update = { at: string; source: Source };

export function taipei(epoch: number): string {
  return new Date(epoch + 8 * 3600_000).toISOString().slice(0, 19) + '+08:00';
}

export function parseTaipei(value: string): number {
  const epoch = Date.parse(value);
  if (!Number.isFinite(epoch) || taipei(epoch) !== value) {
    throw new Error('請使用台灣時間 YYYY-MM-DDTHH:mm:ss+08:00');
  }
  return epoch;
}

export function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

function readOptional<T>(path: string): T | undefined {
  try {
    return readJson<T>(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

export function writeJson(path: string, value: unknown): void {
  const temporary = path + '.tmp';
  writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  renameSync(temporary, path);
}

export function checkUrl(value: string): string {
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('來源須使用不含帳密的 HTTP(S) 網址');
  }
  return url.href;
}

export function validatePlan(plan: Plan): void {
  const duration = (parseTaipei(plan.stop) - parseTaipei(plan.start)) / 1000;
  if (plan.timezone !== 'Asia/Taipei' || !Number.isInteger(plan.intervalSeconds) ||
      plan.intervalSeconds < 1 || duration <= 0 || duration > 24 * 3600 ||
      duration % plan.intervalSeconds !== 0 ||
      !Number.isInteger(plan.retrySeconds) || plan.retrySeconds < 1 ||
      !Number.isInteger(plan.timeoutSeconds) || plan.timeoutSeconds < 1 ||
      plan.timeoutSeconds >= plan.intervalSeconds) {
    throw new Error('採集期間須在 24 小時內，起訖須對齊取樣刻度，單次逾時須短於一格');
  }
  const ids = new Set<string>();
  for (const source of plan.sources) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(source.id) || ids.has(source.id) ||
        !['broadcast', 'website', 'official-data'].includes(source.kind) ||
        !['ready', 'candidate', 'scheduled'].includes(source.status) ||
        typeof source.collect !== 'boolean' || (!source.url && source.status !== 'candidate')) {
      throw new Error('來源清冊有無效或重複項目');
    }
    if (source.url) checkUrl(source.url);
    ids.add(source.id);
  }
}

export function phaseAt(plan: Plan, now: number): 'before-start' | 'in-window' | 'stopped' {
  if (now < parseTaipei(plan.start)) return 'before-start';
  return now < parseTaipei(plan.stop) ? 'in-window' : 'stopped';
}

export function slotAt(plan: Plan, now: number): string {
  const start = parseTaipei(plan.start);
  const interval = plan.intervalSeconds * 1000;
  return taipei(start + Math.floor((now - start) / interval) * interval);
}

function slotFolder(root: string, source: string, slot: string): string {
  // Preflight is intentionally outside the coverage grid.
  return join(root, 'attempts', source, slot);
}

function attemptsAt(root: string, source: string, slot: string): Attempt[] {
  const folder = slotFolder(root, source, slot);
  let entries: string[];
  try {
    entries = readdirSync(folder).filter(name => /^\d{6}$/.test(name)).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  return entries.flatMap(name => {
    const path = join(folder, name);
    const request = readOptional<Request>(join(path, 'request.json'));
    return request ? [{ path, request, result: readOptional<Result>(join(path, 'result.json')) }] : [];
  });
}

function updates(root: string): Update[] {
  return readOptional<Update[]>(join(root, 'sources.json')) ?? [];
}

export function currentSources(root: string, plan: Plan, history = updates(root)): Source[] {
  const latest = new Map(history.map(update => [update.source.id, update.source]));
  return plan.sources.map(source => latest.get(source.id) ?? source);
}

export function plannedSources(root: string, plan: Plan, history = updates(root)): Set<string> {
  return new Set([...plan.sources, ...history.map(entry => entry.source)]
    .filter(source => source.collect).map(source => source.id));
}

export function updateSource(root: string, source: Source, now: number): void {
  writeJson(join(root, 'sources.json'), [...updates(root), { at: taipei(now), source }]);
}

// A Linux flock held by a child over its stdin lifetime releases even after SIGKILL.
// Each tick holds the lock only while it checks and writes its attempts.
export class WriteLockBusy extends Error {}

export async function withWriteLock<T>(root: string, work: () => Promise<T> | T): Promise<T> {
  const lock = spawn('flock', ['-n', '-E', '75', '-F', join(root, 'write.lock'), 'sh', '-c', 'printf locked; cat >/dev/null']);
  lock.stdin.on('error', () => {});
  const exit = new Promise<void>(done => lock.once('close', () => done()));
  try {
    await new Promise<void>((done, fail) => {
      lock.once('error', fail);
      lock.stdout.once('data', () => done());
      lock.once('close', code => fail(code === 75
        ? new WriteLockBusy('同場次有指令正在寫入，請稍後重試')
        : new Error('無法取得場次寫入鎖')));
    });
    return await work();
  } finally {
    lock.stdin.end();
    await exit;
  }
}

async function evidenceAt(attempt: string, file: string): Promise<Result['evidence'][number]> {
  const base = join(attempt, 'evidence');
  const path = resolve(base, file);
  if (!path.startsWith(base + sep) || realpathSync(path) !== path) {
    throw new Error('證據須存於該次的 evidence/，並使用一般檔案');
  }
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size === 0) throw new Error('證據須為非空檔案');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return { file, sha256: hash.digest('hex'), bytes: stat.size };
}

async function invoke(adapter: Adapter, attempt: string, request: Request, signal: AbortSignal): Promise<Result> {
  const child = spawn(adapter.program, [...adapter.args, join(attempt, 'request.json')], {
    cwd: attempt, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  let failure: 'timeout' | 'interrupted' | 'adapter-error' | undefined;
  function terminate(status: typeof failure) {
    failure ??= status;
    if (!child.pid) return;
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
  }
  const abort = () => terminate('interrupted');
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  const timeout = setTimeout(() => terminate('timeout'), request.timeoutMs);
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    if (stdout.length + chunk.length > 64 * 1024) terminate('adapter-error');
    else stdout += chunk;
  });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    stderr += chunk.slice(0, 64 * 1024 - stderr.length);
  });

  try {
    const code = await new Promise<number | null>(done => {
      child.once('error', error => {
        stderr = String(error);
        failure = 'adapter-error';
      });
      child.once('close', done);
    });
    if (stderr) writeFileSync(join(attempt, 'stderr.log'), stderr, { mode: 0o600 });
    if (failure || code !== 0) return { status: failure ?? 'adapter-error', evidence: [] };

    const payload = JSON.parse(stdout) as {
      status: Result['status']; observedAt?: string; note?: string; retryAfterSeconds?: number; evidence: string[];
    };
    if (!adapterStatuses.some(status => status === payload.status) ||
        !Array.isArray(payload.evidence) || new Set(payload.evidence).size !== payload.evidence.length ||
        payload.evidence.some(file => typeof file !== 'string' || !file || isAbsolute(file) ||
          file !== normalize(file) || file.split(sep).some(part => part === '.' || part === '..')) ||
        (payload.note !== undefined && typeof payload.note !== 'string') ||
        (payload.retryAfterSeconds !== undefined && (!Number.isSafeInteger(payload.retryAfterSeconds) ||
          payload.retryAfterSeconds < 0 || payload.retryAfterSeconds > 86_400))) throw new Error('adapter 回應格式無效');
    if (payload.observedAt !== undefined) parseTaipei(payload.observedAt);
    if (payload.status === 'captured') {
      if (!payload.evidence.length || !payload.observedAt) throw new Error('成功回應須附證據及觀測時間');
      const observed = parseTaipei(payload.observedAt);
      if (request.phase !== 'preflight' &&
          (observed < parseTaipei(request.slot) || observed >= parseTaipei(request.slotEndsAt))) {
        throw new Error('觀測時間不在指定時段內');
      }
    }
    const evidence = [];
    for (const file of payload.evidence) evidence.push(await evidenceAt(attempt, file));
    return {
      status: payload.status, observedAt: payload.observedAt, note: payload.note,
      retryAfterSeconds: payload.retryAfterSeconds || undefined, evidence,
    };
  } catch (error) {
    return { status: 'adapter-error', note: error instanceof SyntaxError ? 'adapter stdout 不是單筆 JSON' : String(error), evidence: [] };
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
}

function publisherRetryTime(attempt?: Attempt): number | undefined {
  const seconds = attempt?.result?.retryAfterSeconds;
  if (attempt && seconds) return parseTaipei(attempt.request.requestedAt) + seconds * 1000;
}

export async function capture(
  root: string, plan: Plan, source: Source, phase: Phase, now: number, slot: string, signal: AbortSignal,
): Promise<void> {
  const key = phase === 'preflight' ? 'preflight' : slot;
  const previous = attemptsAt(root, source.id, key);
  if (phase !== 'preflight' && previous.some(attempt => attempt.result?.status === 'captured')) return;
  const last = previous.at(-1);
  const sameSource = last?.request.source.url === source.url && last?.request.source.status === source.status;
  if (phase === 'live') {
    if (last?.result && sameSource &&
        (source.status === 'candidate' || now - parseTaipei(last.request.requestedAt) < plan.retrySeconds * 1000)) return;
    if (source.status !== 'candidate') {
      let lastLive = previous.filter(attempt => attempt.request.phase === 'live').at(-1);
      for (let time = parseTaipei(slot) - plan.intervalSeconds * 1000;
        !lastLive && time >= parseTaipei(plan.start); time -= plan.intervalSeconds * 1000) {
        lastLive = attemptsAt(root, source.id, taipei(time)).filter(attempt => attempt.request.phase === 'live').at(-1);
      }
      if (lastLive?.request.source.url === source.url && now < (publisherRetryTime(lastLive) ?? 0)) return;
    }
  }
  if (signal.aborted) return;

  const folder = slotFolder(root, source.id, key);
  mkdirSync(folder, { recursive: true });
  const attempt = join(folder, String(readdirSync(folder).filter(name => /^\d{6}$/.test(name)).length + 1).padStart(6, '0'));
  mkdirSync(join(attempt, 'evidence'), { recursive: true });
  const slotEnds = parseTaipei(slot) + plan.intervalSeconds * 1000;
  const remaining = phase === 'live' ? slotEnds - now
    : phase === 'preflight' ? parseTaipei(plan.start) - now : Infinity;
  const request: Request = {
    version: 1, mode: plan.mode, phase, source, slot, slotEndsAt: taipei(slotEnds),
    requestedAt: taipei(now), timeoutMs: Math.min(plan.timeoutSeconds * 1000, remaining), evidenceDir: 'evidence',
  };
  writeJson(join(attempt, 'request.json'), request);
  const result: Result = source.status === 'candidate' || !source.url
    ? { status: 'missing', note: '待值班人員確認來源網址與狀態', evidence: [] }
    : await invoke(plan.adapter, attempt, request, signal);
  writeJson(join(attempt, 'result.json'), result);
}

function attemptSummary(root: string, attempt: Attempt) {
  return {
    id: basename(attempt.path), phase: attempt.request.phase, requestedAt: attempt.request.requestedAt,
    url: attempt.request.source.url, sourceStatus: attempt.request.source.status,
    result: attempt.result ?? { status: 'incomplete', evidence: [] },
    directory: attempt.path.slice(root.length + 1),
  };
}

async function evidenceProblems(attempts: Attempt[]) {
  const problems = [];
  for (const attempt of attempts) {
    for (const item of attempt.result?.evidence ?? []) {
      try {
        const actual = await evidenceAt(attempt.path, item.file);
        if (actual.sha256 !== item.sha256 || actual.bytes !== item.bytes) throw new Error('證據內容已變更');
      } catch {
        problems.push({ attempt: basename(attempt.path), file: item.file });
      }
    }
  }
  return problems;
}

export async function inspect(root: string, plan: Plan, now: number, review: boolean) {
  const window = phaseAt(plan, now);
  const interval = plan.intervalSeconds * 1000;
  const history = updates(root);
  const planned = plannedSources(root, plan, history);
  const sources = [];
  for (const source of currentSources(root, plan, history)) {
    const preflight = attemptsAt(root, source.id, 'preflight');
    const counts: Record<string, number> = {};
    const slots = [];
    let latest: Attempt | undefined;
    let latestSuccess: Attempt | undefined;
    for (let time = parseTaipei(plan.start); planned.has(source.id) && time < parseTaipei(plan.stop); time += interval) {
      const slot = taipei(time);
      const attempts = attemptsAt(root, source.id, slot);
      for (const attempt of attempts) {
        if (attempt.request.phase !== 'live') continue;
        latest = attempt;
        if (attempt.result?.status === 'captured') latestSuccess = attempt;
      }
      const success = attempts.find(attempt => attempt.result?.status === 'captured');
      const liveGap = time + interval <= now && success?.request.phase !== 'live';
      let state = time > now ? 'pending' : liveGap ? 'gap' : 'open';
      if (success) state = success.request.phase === 'recover' ? 'recovered' : 'captured';
      if (review) {
        const problems = await evidenceProblems(attempts);
        if (problems.length) state = 'evidence-error';
        slots.push({ slot, state, liveGap, attempts: attempts.map(entry => attemptSummary(root, entry)), problems });
      }
      counts[state] = (counts[state] ?? 0) + 1;
    }
    const lastStatus = latest?.result?.status;
    const currentAttempt = latest && latest.request.source.url === source.url && latest.request.slot === slotAt(plan, now)
      ? latest : undefined;
    const retryTime = currentAttempt?.result
      ? parseTaipei(currentAttempt.request.requestedAt) + plan.retrySeconds * 1000 : undefined;
    const publisherRetry = latest?.request.source.url === source.url ? publisherRetryTime(latest) : undefined;
    const retryAt = publisherRetry !== undefined && publisherRetry > now
      ? taipei(Math.max(retryTime ?? 0, publisherRetry))
      : currentAttempt && retryTime !== undefined && retryTime < parseTaipei(currentAttempt.request.slotEndsAt)
        ? taipei(retryTime) : undefined;
    const liveState = source.status === 'candidate' ? 'awaiting-source'
      : !currentAttempt ? 'awaiting-current-slot'
      : lastStatus === 'captured' ? 'last-capture-ok'
      : lastStatus === 'not-started' || lastStatus === 'ended' ? lastStatus
      : 'awaiting-retry';
    sources.push({
      ...source,
      state: source.collect ? (window === 'in-window' ? liveState : window)
        : planned.has(source.id) ? 'paused' : 'reference',
      counts, lastAttempt: latest && attemptSummary(root, latest),
      lastCapturedAt: latestSuccess?.result?.observedAt,
      nextRetryAt: source.collect && source.status !== 'candidate' && window === 'in-window' && lastStatus !== 'captured'
        ? retryAt : undefined,
      preflight: review ? preflight.map(entry => attemptSummary(root, entry))
        : preflight.slice(-1).map(entry => attemptSummary(root, entry)),
      preflightProblems: review ? await evidenceProblems(preflight) : undefined,
      slots: review ? slots : undefined,
    });
  }
  return {
    mode: plan.mode, timezone: plan.timezone, at: taipei(now),
    start: plan.start, stop: plan.stop, window, sources,
    sourceUpdates: review ? history : undefined,
  };
}
