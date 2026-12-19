// node scripts/verify-timing.ts <archive-2026/mayors.json>
// Cross-check the 2026 public archive without the original collection logs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { analyze } from '../src/timing.ts';
import type { Archive, Race, Series } from '../src/timing-contract.ts';

const path = process.argv[2];
if (!path) throw new Error('usage: node scripts/verify-timing.ts <archive-2026/mayors.json>');
const file = readFileSync(path);
const archive: Archive = JSON.parse(file.toString());
const { races, screenEnd, lastMinute } = archive;
assert.equal(new Set(races.map(race => race.city)).size, 22);
assert.equal(Date.parse(archive.start), Date.UTC(2026, 10, 28, 8));
const sources = [...new Set(races.flatMap(race => Object.keys(race.channels)))];
const ids = ['cec', 'median', ...sources].sort();
let candidates = 0, medianMinutes = 0, rowsChecked = 0;

// Independently reproduce each minute using a backward search in every channel.
// The latest record in [m-5, m] wins even when that candidate is missing.
function medianAt(race: Race, name: string, minute: number) {
  const counts: number[] = [];
  for (const series of Object.values(race.channels)) {
    let i = series.t.length - 1;
    while (i >= 0 && series.t[i] > minute) i--;
    if (i < 0 || minute - series.t[i] > 5) continue;
    const value = series.votes[name]?.[i];
    if (value >= 0) counts.push(value);
  }
  if (!counts.length) return -1;
  counts.sort((a, b) => a - b);
  const mid = (counts.length - 1) / 2;
  return Math.round((counts[Math.floor(mid)] + counts[Math.ceil(mid)]) / 2);
}

// Dense minute grid gives an independent reference for missing spans and first hits.
function grid(series: Series | undefined, name: string) {
  const result = Array<number>(lastMinute + 1).fill(-1);
  series?.t.forEach((t, i) => {
    assert(Number.isInteger(t) && t >= 0 && t <= lastMinute);
    result[t] = series.votes[name]?.[i] ?? -1;
  });
  return result;
}

function check(race: Race, name: string, threshold: number) {
  const series: Record<string, Series | undefined> = { ...race.channels, cec: race.cec, median: race.median };
  const rows = analyze(archive, race, name, threshold);
  assert.deepEqual(rows.map(row => row.id).sort(), ids);
  const cec = grid(race.cec, name).findIndex(v => v >= threshold);
  for (const { label, id, ...actual } of rows) {
    const values = grid(series[id], name);
    const times = values.flatMap((value, t) => value >= 0 ? [t] : []);
    const first = times.at(0) ?? null, last = times.at(-1) ?? null;
    const hit = times.find(t => values[t] >= threshold) ?? null;
    const previous = hit === null ? null : times.filter(t => t < hit).at(-1) ?? null;
    const drops = times.filter((t, i) => i > 0 && values[t] < values[times[i - 1]]).length;
    const gaps: number[][] = [];
    if (first !== null && last !== null) {
      for (let t = first; t < last; t++) {
        if (values[t] >= 0) continue;
        const start = t;
        while (values[t] < 0) t++;
        gaps.push([start, t - 1]);
      }
    }
    const kind = id === 'cec' || id === 'median' ? id : id.endsWith('-api') ? 'api' : 'screen';
    assert.deepEqual(actual, { kind, first, last, count: times.length, gaps, hit, previous, drops,
      votes: hit === null ? null : values[hit], delta: hit === null || cec < 0 ? null : cec - hit },
      [race.city, name, threshold, id, label].join(' '));
    rowsChecked++;
  }
  return rows;
}

for (const race of races) {
  assert(race.cec && race.median && race.candidates.length);
  for (const [id, channel] of Object.entries(race.channels)) {
    const tag = id.endsWith('-api') ? 'a' : 's';
    assert(channel.via?.length === channel.t.length && channel.via.every(value => value === tag), id);
  }
  for (const { name } of race.candidates) {
    candidates++;
    const medians = grid(race.median, name);
    for (let minute = 0; minute <= screenEnd; minute++) {
      assert.equal(medians[minute], medianAt(race, name, minute), [race.city, name, minute].join(' '));
      medianMinutes++;
    }
    assert(medians.slice(screenEnd + 1).every(v => v === -1));
    const final = race.cec.votes[name].at(-1)!;
    for (const threshold of new Set([1, 300_000, final, final + 1])) {
      const rows = check(race, name, threshold);
      if (threshold === 300_000 && ['蔣萬安', '李四川', '張善政', '賴瑞隆', '陳素月'].includes(name)) {
        const summary = rows.filter(r => r.kind === 'median' || r.kind === 'cec')
          .map(({ id, hit, votes, delta }) => ({ id, hit, votes, delta }));
        console.log(JSON.stringify({ city: race.city, name, threshold, summary }));
      }
    }
  }
}
console.log(JSON.stringify({ sha256: createHash('sha256').update(file).digest('hex'),
  races: races.length, candidates, medianMinutes, rowsChecked }));
