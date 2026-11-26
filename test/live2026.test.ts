import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { capture, inspect, parseTaipei, phaseAt, withWriteLock, WriteLockBusy } from '../scripts/live2026-ops.ts';
import type { Plan, Source } from '../scripts/live2026-ops.ts';

type Report = Awaited<ReturnType<typeof inspect>>;

test('離線 CLI 可開票前試存、重連、保留缺格、隔日補取並審核原始證據', t => {
  const session = 'test-' + randomUUID();
  const root = join('scratch/live2026', session);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = (action: string, ...args: string[]) =>
    execFileSync(process.execPath, ['scripts/live2026.ts', action, '--session', session, ...args], { encoding: 'utf8' });
  const tick = (time: string) => run('tick', '--at', time);
  const report = (action: 'status' | 'review', at: string) => JSON.parse(run(action, '--at', at)) as Report;
  const preflight = '2022-11-26T15:55:00+08:00';
  const first = '2022-11-26T16:10:00+08:00';
  const second = '2022-11-26T16:15:00+08:00';
  const third = '2022-11-26T16:20:00+08:00';
  const stop = '2022-11-26T17:15:00+08:00';
  const nextDay = '2022-11-27T09:00:00+08:00';

  run('init', '--mode', 'drill');
  tick(preflight);
  run('preflight', '--at', preflight);
  const before = report('review', preflight).sources[0];
  assert.equal(before.preflight[0].result.status, 'captured');
  assert.equal(before.slots?.[0].state, 'pending');
  assert.equal(before.slots?.[0].attempts.length, 0);

  tick(first);
  tick(first);
  tick(second);
  tick('2022-11-26T16:15:20+08:00');
  const interrupted = report('status', '2022-11-26T16:15:20+08:00');
  assert.equal(interrupted.sources[0].state, 'awaiting-retry');
  assert.equal(interrupted.sources[0].lastCapturedAt, first);
  assert.equal(interrupted.sources[0].nextRetryAt, '2022-11-26T16:15:30+08:00');
  assert.equal(interrupted.sources[1].state, 'last-capture-ok');
  run('source', '--source', 'ttv', '--status', 'ready', '--url', 'https://youtu.be/rXkRzKwTW5A',
    '--note', '同一影片的短網址', '--at', '2022-11-26T16:15:45+08:00');
  tick('2022-11-26T16:16:00+08:00');

  tick(stop);
  tick(nextDay);
  const prior = report('review', nextDay);
  assert.equal(prior.window, 'stopped');
  const original = prior.sources[0].slots!;
  assert.equal(original[0].attempts.length, 1);
  assert.deepEqual(original[1].attempts.map(attempt => [attempt.result.status, attempt.url]), [
    ['unavailable', 'https://www.youtube.com/watch?v=rXkRzKwTW5A'],
    ['captured', 'https://youtu.be/rXkRzKwTW5A'],
  ]);
  assert.equal(original[2].state, 'gap');
  assert.equal(original.at(-1)?.state, 'gap');

  run('source', '--source', 'ttv', '--collect', 'no', '--note', '保存原場次，暫停即時採集', '--at', nextDay);
  run('recover', '--source', 'ttv', '--slot', third, '--at', nextDay);
  run('recover', '--source', 'ttv', '--slot', third, '--at', nextDay);
  const after = report('review', nextDay);
  assert.equal(after.sources[0].state, 'paused');
  const restored = after.sources[0].slots![2];
  assert.equal(restored.state, 'recovered');
  assert.equal(restored.liveGap, true);
  assert.equal(restored.attempts.length, 1);
  const capture = restored.attempts[0];
  assert.equal(capture.phase, 'recover');
  assert.equal(capture.requestedAt, nextDay);
  const file = join(root, capture.directory, 'evidence/replay-transcription.json');
  const archived = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(archived.date, '2022-11-26');
  assert.equal(archived.observation.status, 'other-district');
  assert.equal(archived.observation.votes, undefined);

  writeFileSync(file, 'changed');
  assert.equal(report('review', nextDay).sources[0].slots?.[2].state, 'evidence-error');
});

const source: Source = {
  id: 'example', kind: 'official-data', name: '測試來源', collect: true, status: 'ready',
  url: 'https://example.invalid/votes', reference: 'https://example.invalid/', note: '本機測試',
};

test('正式採集採含起點、不含停表的台灣時間並隔離候選、逾時及不合規證據', async t => {
  mkdirSync('scratch/live2026', { recursive: true, mode: 0o700 });
  const root = mkdtempSync(resolve('scratch/live2026/test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const start = '2026-11-28T16:00:00+08:00';
  const stop = '2026-11-28T16:15:00+08:00';
  const plan: Plan = {
    mode: 'live', timezone: 'Asia/Taipei', start, stop,
    intervalSeconds: 300, retrySeconds: 30, timeoutSeconds: 1, sources: [source],
    adapter: { program: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'] },
  };
  const signal = new AbortController().signal;
  const epoch = parseTaipei(start);
  assert.equal(phaseAt(plan, epoch - 1), 'before-start');
  assert.equal(phaseAt(plan, epoch), 'in-window');
  assert.equal(phaseAt(plan, parseTaipei(stop)), 'stopped');
  assert.throws(() => parseTaipei('2026-02-30T16:00:00+08:00'));

  await withWriteLock(root, () => assert.rejects(withWriteLock(root, () => {}), WriteLockBusy));
  await withWriteLock(root, async () => {
    await capture(root, plan, { ...source, status: 'candidate' }, 'live', epoch, start, signal);
    await capture(root, plan, source, 'live', epoch + 299_950, start, signal);
    plan.adapter.args = ['-e', `console.log(JSON.stringify({ status: 'captured', observedAt: '${start}', evidence: ['../outside'] }))`];
    await capture(root, plan, source, 'live', epoch + 300_000, '2026-11-28T16:05:00+08:00', signal);
    plan.adapter.args = ['-e', `
      const fs = require('node:fs');
      const request = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
      fs.writeFileSync('evidence/payload.csv', 'original');
      console.log(JSON.stringify({ status: 'captured', observedAt: request.slot, evidence: ['payload.csv'] }));
    `];
    await capture(root, plan, source, 'live', epoch + 330_000, '2026-11-28T16:05:00+08:00', signal);
  });
  const slots = (await inspect(root, plan, parseTaipei(stop), true)).sources[0].slots!;
  assert.deepEqual(slots.map(slot => slot.state), ['gap', 'captured', 'gap']);
  assert.deepEqual(slots[0].attempts.map(attempt => attempt.result.status), ['missing', 'timeout']);
  assert.deepEqual(slots[1].attempts.map(attempt => attempt.result.status), ['adapter-error', 'captured']);
  assert.equal(slots[1].problems.length, 0);
});

test('來源要求的等待時間跨格保留，並允許於時間到達後繼續', async t => {
  mkdirSync('scratch/live2026', { recursive: true, mode: 0o700 });
  const root = mkdtempSync(resolve('scratch/live2026/test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const start = '2026-11-28T16:00:00+08:00';
  const next = '2026-11-28T16:05:00+08:00';
  const stop = '2026-11-28T16:10:00+08:00';
  const plan: Plan = {
    mode: 'live', timezone: 'Asia/Taipei', start, stop, intervalSeconds: 300,
    retrySeconds: 30, timeoutSeconds: 2, sources: [source],
    adapter: { program: process.execPath, args: ['-e', `
      console.log(JSON.stringify({ status: 'not-started', retryAfterSeconds: 300, evidence: [] }));
    `] },
  };
  const signal = new AbortController().signal;
  await withWriteLock(root, async () => {
    await capture(root, plan, source, 'live', parseTaipei(start) + 60_000, start, signal);
    await capture(root, plan, source, 'live', parseTaipei(next), next, signal);
    const status = (await inspect(root, plan, parseTaipei(next), false)).sources[0];
    assert.equal(status.nextRetryAt, '2026-11-28T16:06:00+08:00');
    await capture(root, plan, source, 'live', parseTaipei(next) + 60_000, next, signal);
  });
  const slots = (await inspect(root, plan, parseTaipei(stop), true)).sources[0].slots!;
  assert.deepEqual(slots.map(slot => slot.attempts.map(attempt => attempt.requestedAt)), [
    ['2026-11-28T16:01:00+08:00'], ['2026-11-28T16:06:00+08:00'],
  ]);
});
