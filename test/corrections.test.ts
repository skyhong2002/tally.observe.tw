import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CorrectionStore, detectFindings, type ObservationFrame } from '../src/corrections.ts';

const frame = (id: string, at: string, votes: Record<string, number>): ObservationFrame => ({ id, source: 'tvbs', capturedAt: at, imagePath: `${id}.jpg`, reading: { contest: 'president', votes } });

test('findings identify decreases, surges, stale values, and source disagreement', () => {
  const frames = [frame('a', '2026-11-28T08:00:00Z', { one: 1000 }), frame('b', '2026-11-28T08:00:05Z', { one: 900 }),
    frame('c', '2026-11-28T08:00:10Z', { one: 1500 }), frame('d', '2026-11-28T08:00:15Z', { one: 1500 }),
    { ...frame('e', '2026-11-28T08:00:15Z', { one: 1300 }), source: 'pts' }];
  const kinds = detectFindings(frames).map(finding => finding.kind);
  assert.deepEqual(kinds, ['decrease', 'surge', 'stale', 'disagreement']);
});

test('correction keeps original evidence and resolves related findings', () => {
  const store = new CorrectionStore();
  store.addFrame(frame('a', '2026-11-28T08:00:00Z', { one: 1000 }));
  store.addFrame(frame('b', '2026-11-28T08:00:05Z', { one: 900 }));
  const correction = store.correct('b', { contest: 'president', votes: { one: 1900 } }, '回看原始畫面，OCR 漏讀前導數字', 'reviewer', ['a']);
  const snapshot = store.snapshot();
  assert.equal(correction.before?.votes.one, 900);
  assert.equal(snapshot.frames[1].reading?.votes.one, 1900);
  assert.equal(snapshot.corrections.length, 1);
  assert.equal(snapshot.findings[0].status, 'resolved');
  assert.throws(() => store.correct('b', null, '', 'reviewer'), /reason/);
});
