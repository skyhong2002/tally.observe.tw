import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFeeds } from '../src/live-feeds.ts';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function site(answer: (path: string) => Promise<Response> | Response) {
  const asked: string[] = [];
  const feeds = createFeeds({ timeoutMs: 60, graceMs: 20, request: (async (path: string) => { asked.push(path); return answer(path); }) as unknown as typeof fetch });
  return { asked, ...feeds };
}

test('a file that never answers neither delays the others nor blocks the next poll', async () => {
  let stuck = true;
  const { get, watch } = site(path => path === '/media' && stuck ? new Promise<Response>(() => undefined) : reply({ generatedAt: path }));
  const drawn: string[] = [];
  const refresh = watch(() => ['/live', '/media'], () => drawn.push(`${get('/live').state} ${get('/media').state} ${get('/media').late}`));
  await refresh();
  assert.deepEqual(drawn, ['ready waiting true'], 'the good file is drawn after the grace period');
  await wait(70);
  assert.equal(drawn.at(-1), 'ready failed false', 'the timeout is reported');
  stuck = false;
  await refresh();
  assert.equal(drawn.at(-1), 'ready ready false', 'the next poll recovers');
});

test('a failed refresh keeps the last copy, and a missing file is told apart from a broken one', async () => {
  let status = 200;
  const { get, load } = site(() => reply({ generatedAt: 'first' }, status));
  await load('/media');
  status = 503;
  await load('/media');
  assert.deepEqual({ ...get('/media') }, { data: { generatedAt: 'first' }, state: 'failed', late: false });
  status = 404;
  await load('/other');
  assert.deepEqual({ ...get('/other') }, { state: 'missing', late: false });
});

test('two views share one request and one copy', async () => {
  const { asked, get, watch } = site(() => reply({ generatedAt: 'a' }));
  const seen: unknown[] = [];
  const board = watch(() => ['/live'], () => seen.push(get('/live').data));
  const map = watch(() => ['/live', '/cec'], () => seen.push(get('/live').data));
  await Promise.all([board(), map()]);
  assert.deepEqual(asked, ['/live', '/cec']);
  assert.equal(new Set(seen).size, 1);
  await wait(30);
});

test('a fresh request from one view never marks a file the other view already has as late', async () => {
  let slow = false;
  const { get, load, watch } = site(async path => { if (slow || path === '/cec') await wait(10); return reply({ generatedAt: path }); });
  const seen: boolean[] = [];
  const board = watch(() => ['/live', '/cec'], () => seen.push(get('/live').late));
  const work = board();
  await wait(3);
  slow = true;
  void load('/live');
  await work;
  assert.deepEqual(seen, [false]);
});

test('every view hears that a file is late, and a known failure keeps its notice while retried', async () => {
  let mode = 'ok';
  const { get, watch } = site(() => mode === 'hang' ? new Promise<Response>(() => undefined) : reply({ generatedAt: 'a' }));
  let other = '';
  watch(() => ['/media'], () => { other = `${get('/media').state} ${get('/media').late}`; });
  const refresh = watch(() => ['/media'], () => undefined);
  await refresh();
  mode = 'hang';
  await refresh();
  assert.equal(other, 'ready true');
  await wait(60);
  assert.equal(other, 'failed false');
  await refresh();
  assert.equal(other, 'failed false');
  await wait(60);
});

test('a slow success with an unchanged timestamp clears the late warning in every view', async () => {
  let finish!: (reply: Response) => void;
  const delayed = new Promise<Response>(resolve => { finish = resolve; });
  let slow = false;
  const { get, watch, load } = site(() => slow ? delayed : reply({ generatedAt: 'same' }));
  const seen: boolean[] = [];
  watch(() => ['/media'], () => seen.push(get('/media').late));
  const refresh = watch(() => ['/media'], () => undefined);
  await refresh();
  slow = true;
  await refresh();
  const pending = load('/media');
  finish(reply({ generatedAt: 'same' }));
  await pending;
  assert.deepEqual(seen, [false, true, false]);
});
