import { accessSync, constants, lstatSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import {
  capture, checkUrl, currentSources, inspect, parseTaipei, phaseAt, plannedSources, readJson, slotAt, taipei,
  updateSource, validatePlan, withWriteLock, WriteLockBusy, writeJson,
} from './live2026-ops.ts';
import type { Mode, Plan, Source } from './live2026-ops.ts';
import { timestamp, validate } from '../src/replay.ts';
import type { Replay } from '../src/replay.ts';

const repo = realpathSync(new URL('..', import.meta.url));
const catalog = readJson<Omit<Plan, 'mode' | 'adapter'>>(join(repo, 'data/live2026.json'));
const commands = {
  catalog: [], init: ['mode', 'adapter', 'stop', 'sources'], source: ['source', 'url', 'status', 'note', 'collect', 'at'],
  preflight: ['source', 'at'], tick: ['at'], run: [], recover: ['source', 'slot', 'at'], status: ['at'], review: ['at'],
} as const;
type Option = 'session' | typeof commands[keyof typeof commands][number];

function drillPlan(): Plan {
  const replay = readJson<Replay>(join(repo, 'data/replay.json'));
  validate(replay);
  return {
    mode: 'drill', timezone: 'Asia/Taipei',
    start: `${replay.date}T${replay.start}+08:00`,
    stop: taipei(parseTaipei(`${replay.date}T${replay.end}+08:00`) + replay.intervalSeconds * 1000),
    intervalSeconds: replay.intervalSeconds, retrySeconds: catalog.retrySeconds, timeoutSeconds: catalog.timeoutSeconds,
    adapter: { program: process.execPath, args: [join(repo, 'scripts/live2026-drill.ts')] },
    sources: replay.sources.map(source => ({
      id: source.id, name: source.name, kind: 'broadcast', status: 'ready', collect: true,
      url: timestamp(source), reference: timestamp(source), note: '2022 歷史回放本機轉錄',
    })),
  };
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === '--help') {
    console.log('node scripts/live2026.ts catalog | <init|source|preflight|tick|run|recover|status|review> --session ID');
    return;
  }
  if (!Object.hasOwn(commands, command)) throw new Error('未知的指令，請使用 --help');
  const action = command as keyof typeof commands;
  const options = Object.fromEntries(['session', ...commands[action]].map(name => [name, { type: 'string' as const }]));
  const { values } = parseArgs({ args, options });
  const get = (key: Option) => values[key] as string | undefined;
  if (action === 'catalog') {
    console.log(JSON.stringify(catalog, null, 2));
    return;
  }
  const session = get('session');
  if (!session || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(session)) throw new Error('請指定 --session，使用小寫英數與連字號');
  const root = join(repo, 'scratch/live2026', session);

  if (action === 'init') {
    const mode = get('mode') as Mode | undefined;
    const adapter = get('adapter');
    if (mode !== 'live' && mode !== 'drill') throw new Error('請使用 --mode live 或 --mode drill');
    if (adapter && !isAbsolute(adapter)) throw new Error('--adapter 須為本機可執行檔的絕對路徑');
    if (mode === 'drill' && adapter) throw new Error('drill 模式只使用內附的離線 adapter');
    if (adapter) {
      accessSync(adapter, constants.X_OK);
      if (!statSync(adapter).isFile()) throw new Error('adapter 須是可執行檔案');
    }
    const liveAdapter = adapter
      ? { program: adapter, args: [] }
      : { program: process.execPath, args: [join(repo, 'scripts/live2026-adapter.ts')] };
    const plan: Plan = mode === 'drill' ? drillPlan() : { ...catalog, mode, adapter: liveAdapter };
    if (get('stop')) plan.stop = get('stop')!;
    const selected = get('sources')?.split(',');
    if (selected) {
      for (const id of selected) {
        if (!plan.sources.some(source => source.id === id)) throw new Error(`未知來源 ${id}`);
      }
      plan.sources = plan.sources.map(source => ({ ...source, collect: selected.includes(source.id) }));
    }
    validatePlan(plan);
    for (const directory of [join(repo, 'scratch'), join(repo, 'scratch/live2026'), root]) {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      if (realpathSync(directory) !== directory) throw new Error('場次目錄不可經由符號連結');
    }
    await withWriteLock(root, () => {
      const path = join(root, 'plan.json');
      try {
        lstatSync(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        writeJson(path, plan);
        return;
      }
      throw new Error('場次已存在，請使用相同 ID 繼續值班或補取');
    });
    console.log(root);
    return;
  }

  if (realpathSync(root) !== root) throw new Error('場次目錄不可經由符號連結');
  const plan = readJson<Plan>(join(root, 'plan.json'));
  validatePlan(plan);
  const at = get('at');
  if (at && plan.mode !== 'drill') throw new Error('--at 只供離線演練，正式場次使用系統時鐘');
  const now = () => at ? parseTaipei(at) : Date.now();
  if (plan.mode === 'drill' && !at) throw new Error('離線演練請使用 --at 指定模擬的台灣時間');

  if (action === 'status' || action === 'review') {
    console.log(JSON.stringify(await inspect(root, plan, now(), action === 'review'), null, 2));
    return;
  }

  const shutdown = new AbortController();
  const stop = () => shutdown.abort();
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    const tick = () => withWriteLock(root, async () => {
      const time = now();
      if (phaseAt(plan, time) !== 'in-window' || shutdown.signal.aborted) return;
      const results = await Promise.allSettled(currentSources(root, plan).filter(source => source.collect)
        .map(source => capture(root, plan, source, 'live', time, slotAt(plan, time), shutdown.signal)));
      const errors = results.flatMap(result => result.status === 'rejected' ? [String(result.reason)] : []);
      if (errors.length) throw new Error(errors.join('\n'));
    });

    switch (action) {
      case 'run':
        while (phaseAt(plan, now()) !== 'stopped' && !shutdown.signal.aborted) {
          const started = now();
          if (phaseAt(plan, started) === 'in-window') {
            try {
              await tick();
            } catch (error) {
              if (!(error instanceof WriteLockBusy)) throw error;
              console.error(error.message);
            }
          }
          if (shutdown.signal.aborted) break;
          const boundary = phaseAt(plan, started) === 'before-start' ? parseTaipei(plan.start)
            : parseTaipei(slotAt(plan, started)) + plan.intervalSeconds * 1000;
          const untilTick = Math.max(0, Math.min(started + plan.retrySeconds * 1000, boundary) - now());
          await wait(untilTick, undefined, { signal: shutdown.signal });
        }
        break;
      case 'tick':
        await tick();
        break;
      default:
        await withWriteLock(root, async () => {
          const time = now();
          const list = currentSources(root, plan);
          const id = get('source');
          const source = list.find(entry => entry.id === id);
          if (id && !source) throw new Error(`未知來源 ${id}`);
          if (action === 'source') {
            const url = get('url');
            const status = get('status') as Source['status'] | undefined;
            const note = get('note');
            const collect = get('collect');
            if (!source || !note?.trim() || (!url && !status && !collect) ||
                (status && !['candidate', 'scheduled', 'ready'].includes(status)) ||
                (collect && !['yes', 'no'].includes(collect))) {
              throw new Error('請指定 --source、--note，並用 --url、--status candidate|scheduled|ready 或 --collect yes|no 更新');
            }
            if (url && !status) throw new Error('替換網址時請一併指定 --status');
            const updated = { ...source, url: url ? checkUrl(url) : source.url, status: status ?? source.status,
              note, collect: collect ? collect === 'yes' : source.collect };
            if (!updated.url && updated.status !== 'candidate') throw new Error('此狀態需要來源網址');
            updateSource(root, updated, time);
          } else if (action === 'preflight') {
            if (phaseAt(plan, time) !== 'before-start') throw new Error('開票前試存須於場次開始前執行');
            const results = await Promise.allSettled((source ? [source] : list.filter(entry => entry.collect))
              .map(entry => capture(root, plan, entry, 'preflight', time, plan.start, shutdown.signal)));
            const errors = results.flatMap(result => result.status === 'rejected' ? [String(result.reason)] : []);
            if (errors.length) throw new Error(errors.join('\n'));
          } else {
            const slot = get('slot');
            if (!source || !plannedSources(root, plan).has(source.id) || !slot) {
              throw new Error('補取須指定曾納入採集的 --source 與原始 --slot');
            }
            const start = parseTaipei(slot);
            if (phaseAt(plan, start) !== 'in-window' || slotAt(plan, start) !== slot ||
                start + plan.intervalSeconds * 1000 > time) {
              throw new Error('補取時間須為已結束的有效採集格');
            }
            await capture(root, plan, source, 'recover', time, slot, shutdown.signal);
          }
        });
    }
  } catch (error) {
    if (!(shutdown.signal.aborted && (error as Error).name === 'AbortError')) throw error;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

process.umask(0o077);
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
