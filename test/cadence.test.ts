import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cadenceCoverage, clockDrift, frameScreenshot, groupCadence, nearestReading } from '../src/cadence.ts';
import type { CadenceFrame } from '../src/cadence.ts';

test('cadence keeps actual times and district coverage apart per source', () => {
  const frame = { source: 'cec', video: 'mBxCcwCju1M', offset: 0, basis: 'reviewed-clock',
    reviewed: ['taipei-mayor'], proposed: [] } as const;
  const samples: CadenceFrame[] = [
    { ...frame, time: '16:04:59', reviewed: [], proposed: ['taipei-mayor'] },
    { ...frame, time: '16:05', offset: 5, reviewed: ['taipei-mayor'], proposed: [] },
    { ...frame, time: '16:35:05', offset: 10, reviewed: ['taipei-mayor'], proposed: [] },
    { ...frame, time: '17:00', offset: 15, basis: 'estimated', reviewed: ['taipei-mayor'], proposed: [] },
    { ...frame, time: '24:00', offset: 20, reviewed: ['taipei-mayor'], proposed: [] },
    { ...frame, offset: 22, basis: 'undetermined', reviewed: ['taipei-mayor'], proposed: [] },
    { ...frame, source: 'media', time: '16:05', offset: 25, reviewed: ['another-district'], proposed: [] },
  ];
  const groups = groupCadence(samples, 'taipei-mayor', 5);
  assert.deepEqual([...groups.get('cec')!.keys()], [960, 965, 995, 1020]);
  assert.deepEqual(cadenceCoverage(groups.get('cec'), 'taipei-mayor'), {
    captured: 4, candidates: 4, reviewed: 2, largestGap: 445,
  });
  assert.equal(cadenceCoverage(groups.get('media'), 'taipei-mayor').reviewed, 0);
  const broad = groupCadence(samples, 'taipei-mayor', 10).get('cec')!;
  assert.equal(broad.get(960)?.[0].offset, 5);
});

test('a screenshot resolves only to the exact archived video timestamp', () => {
  const images = new Set(['mBxCcwCju1M/2440.webp']);
  assert.equal(frameScreenshot('https://www.youtube.com/watch?v=mBxCcwCju1M&t=2440s', images), './frames/mBxCcwCju1M/2440.webp');
  assert.equal(frameScreenshot('https://www.youtube.com/watch?v=mBxCcwCju1M&t=2435s', images), undefined);
  assert.equal(frameScreenshot('https://example.org/?v=mBxCcwCju1M&t=2440s', images), undefined);
});

test('readings use the selected minute, preserve exact timestamps and never interpolate missing samples', () => {
  const minute = 17 * 60 + 5;
  const earlier = { second: minute * 60 - 1, votes: 0 };
  const exact = { second: minute * 60 + 38, votes: 198764 };
  const later = { second: minute * 60 + 60, votes: 202000 };
  assert.equal(nearestReading([earlier, exact, later], minute), exact);
  assert.equal(nearestReading([earlier, later], minute), earlier);
  assert.equal(nearestReading([exact, later], minute + 15), later);
});

test('clock differences keep the precision of the archived clock', () => {
  const minute = 17 * 60 + 5;
  assert.equal(clockDrift('17:05', minute), '同一分');
  assert.equal(clockDrift('17:04', minute), '早 1 分');
  assert.equal(clockDrift('17:18', minute), '晚 13 分');
  assert.equal(clockDrift('17:05:00', minute), '相差 0 秒');
  assert.equal(clockDrift('17:05:38', minute), '晚 38 秒');
  assert.equal(clockDrift('17:04:59', minute), '早 1 秒');
  assert.equal(clockDrift('17:02:14', minute), '早 2 分 46 秒');
  assert.equal(clockDrift('17:10:00', minute), '晚 5 分');
  assert.equal(clockDrift('17:10:22', minute), '晚 5 分 22 秒');
});
