import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

test('a missing timeline file is a 404 like other optional data, and a missing page stays a 500', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'tally-serve-'));
  mkdirSync(join(cwd, 'dist/archive-2026'), { recursive: true });
  writeFileSync(join(cwd, 'dist/archive-2026/mayors.json'), '{}');
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  probe.close();
  const server = spawn(process.execPath, [resolve('scripts/serve.ts')], { cwd, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    const [line] = await once(server.stdout, 'data');
    const base = String(line).trim();
    const status = async (path: string) => (await fetch(base + path)).status;
    assert.equal(await status('/archive-2026/mayors.json'), 200);
    for (const file of ['referendum', 'councils-index', 'cleaning-report', 'councils/63000']) assert.equal(await status(`/archive-2026/${file}.json`), 404, file);
    assert.equal(await status('/archive'), 500);
  } finally {
    server.kill();
    rmSync(cwd, { recursive: true, force: true });
  }
});
