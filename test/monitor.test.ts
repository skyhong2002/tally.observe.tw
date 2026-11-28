import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ageLabel, ageSeconds, monitorHealth } from '../src/monitor.ts';
import type { MonitorSnapshot } from '../src/monitor.ts';

const fixture = (sources: MonitorSnapshot['sources'], generatedAt: string): MonitorSnapshot => ({
  election: '2026', mode: 'live', generatedAt, pending: 0, sources, contests: [], latest: [], samples: [],
});

test('ages are measured from the monitor timestamp and labelled in Chinese', () => {
  const now = Date.parse('2026-11-28T08:00:00Z');
  assert.equal(ageSeconds('2026-11-28T07:59:15Z', now), 45);
  assert.equal(ageSeconds(undefined, now), undefined);
  assert.equal(ageSeconds('not a date', now), undefined);
  assert.equal(ageLabel(45), '45 秒前');
  assert.equal(ageLabel(125), '2 分 5 秒前');
  assert.equal(ageLabel(undefined), '—');
});

test('pipeline health flags a stale monitor before per-source problems', () => {
  const now = Date.parse('2026-11-28T08:00:00Z');
  const ok = { id: 'ttv', name: '台視', state: 'capturing' as const, frames: 3, analyzed: 3, errors: 0 };
  assert.equal(monitorHealth(fixture([ok], '2026-11-28T07:59:30Z'), now), 'ok');
  assert.equal(monitorHealth(fixture([{ ...ok, state: 'gap' }], '2026-11-28T07:59:30Z'), now), 'degraded');
  assert.equal(monitorHealth(fixture([{ ...ok, state: 'gap' }], '2026-11-28T07:50:00Z'), now), 'stale');
});

test('homepage defaults to 2026 and no longer carries operator sections', () => {
  const home = readFileSync('public/index.html', 'utf8');
  assert.match(home, /開票畫面觀測站・2026/);
  assert.match(home, /2026 結果待中選會公布/);
  for (const id of ['cadence', 'sources', 'evidence-section', 'index-plate']) assert.doesNotMatch(home, new RegExp(`id="${id}"`));
  const status = readFileSync('public/status.html', 'utf8');
  for (const id of ['cadence', 'sources', 'evidence-section', 'index-plate', 'monitor']) assert.match(status, new RegExp(`id="${id}"`));
});
