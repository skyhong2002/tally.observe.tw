import type { SamplingPolicy } from './aggregation.ts';

export type Entry = { id: string; name: string; number: number };
export type Contest = { id: string; category: string; county: string; district: string; entries: Entry[] };
export type Panel = { county: string; category: string; district: string; rows: { name: string; votes: number }[] };
export type Reading = { contest: string; votes: Record<string, number> };
export type Source = { id: string; label: string; url: string; streamUrl?: string; profile?: 'pts2020' | 'cts2020'; offset?: number; titlePattern?: string };
export type Campaign = { id: string; day: string; seconds: 3 | 5; sources: Source[]; vision?: { provider: 'luna'; model?: string }; catalog: string; finals?: string; sampling?: SamplingPolicy };

export const categories: Record<string, string> = {
  president: '總統', 'municipal-mayor': '直轄市長', 'county-mayor': '縣市長',
  'municipal-councilor': '直轄市議員', 'county-councilor': '縣市議員', 'township-mayor': '鄉鎮市長',
  'township-rep': '鄉鎮市民代表', 'indigenous-district-chief': '原住民區長',
  'indigenous-district-rep': '原住民區民代表', 'village-chief': '村里長', referendum: '公投',
};

export function normalize(text: string) {
  return text.normalize('NFKC').replace(/台/g, '臺').replace(/[\s·・．]/g, '')
    .replace(/第([一二三四五六七八九十]+)選(?:舉)?區/g, (_, ordinal: string) => {
      const digits = ' 一二三四五六七八九';
      const [tens, ones] = ordinal.split('十');
      return `第${ones === undefined ? digits.indexOf(tens) : (tens ? digits.indexOf(tens) : 1) * 10 + (ones ? digits.indexOf(ones) : 0)}選舉區`;
    }).replace(/第(\d+)選區/g, '第$1選舉區');
}

export function identity(county: string, category: string, district: string) {
  return [county, category, district].map(normalize).join('|');
}

export function indexCatalog(catalog: Contest[]) {
  const index = new Map<string, Contest[]>();
  for (const contest of catalog) {
    const key = identity(contest.county, contest.category, contest.district);
    index.set(key, [...(index.get(key) ?? []), contest]);
  }
  return index;
}

export function matchPanel(index: ReturnType<typeof indexCatalog>, value: unknown): Reading | null {
  if (!value || typeof value !== 'object') return null;
  const panel = value as Panel;
  if (![panel.county, panel.category, panel.district].every(text => typeof text === 'string' && text.trim() && text.length <= 100) ||
      !Array.isArray(panel.rows) || panel.rows.length < 1 || panel.rows.length > 100) return null;
  const matches = index.get(identity(panel.county, panel.category, panel.district));
  if (matches?.length !== 1) return null;
  const [contest] = matches;
  const votes: Record<string, number> = Object.create(null);
  for (const row of panel.rows) {
    if (!row || typeof row.name !== 'string' || !Number.isSafeInteger(row.votes) || row.votes < 0 || row.votes > 30_000_000) return null;
    const matches = contest.entries.filter(entry => normalize(entry.name) === normalize(row.name));
    if (matches.length !== 1 || Object.hasOwn(votes, matches[0].id)) return null;
    votes[matches[0].id] = row.votes;
  }
  return { contest: contest.id, votes };
}

export function readingKey(reading: Reading) {
  return JSON.stringify(Object.entries(reading.votes).sort(([left], [right]) => left.localeCompare(right)));
}

export class Gate {
  private pending = new Map<string, { key: string; frame: number }>();

  observe(reading: Reading, frame: number, last: Reading | undefined, seconds: number) {
    const key = readingKey(reading);
    const previous = this.pending.get(reading.contest);
    this.pending.set(reading.contest, { key, frame });
    const decrease = Object.entries(reading.votes).some(([id, votes]) => votes < (last?.votes[id] ?? 0));
    const surge = Object.entries(reading.votes).some(([id, votes]) => {
      const prior = last?.votes[id];
      return prior !== undefined && votes - prior > Math.max(500, prior * 0.3);
    });
    const regular = last && !decrease && !surge && Object.keys(reading.votes).every(id => Object.hasOwn(last.votes, id));
    const repeated = previous && previous.key === key && frame > previous.frame && frame - previous.frame <= seconds * 2000;
    return { accept: Boolean(regular || repeated), flag: decrease ? 'decrease' : surge ? 'surge' : null };
  }
}

export function completeTotal(contest: Contest, votes: Record<string, number>) {
  return contest.entries.every(entry => Object.hasOwn(votes, entry.id))
    ? contest.entries.reduce((total, entry) => total + votes[entry.id], 0) : null;
}

export function compare(contest: Contest, frames: { source: string; at: number; votes: Record<string, number> }[],
  entry: string, interval: number, official?: Record<string, number>) {
  const buckets = new Map<number, Map<string, (typeof frames)[number]>>();
  for (const frame of frames) {
    const bucket = Math.floor(frame.at / interval) * interval;
    const sources = buckets.get(bucket) ?? new Map();
    if ((sources.get(frame.source)?.at ?? -Infinity) < frame.at) sources.set(frame.source, frame);
    buckets.set(bucket, sources);
  }
  const finalTotal = official && completeTotal(contest, official);
  const finalShare = finalTotal && official ? official[entry] / finalTotal * 100 : null;
  return [...buckets].sort(([left], [right]) => left - right).flatMap(([bucket, sources]) => {
    const totals = [...sources.values()].map(frame => completeTotal(contest, frame.votes)).filter((value): value is number => value !== null);
    const average = totals.length >= 2 ? totals.reduce((sum, total) => sum + total, 0) / totals.length : 0;
    return [...sources.values()].map(frame => {
      const total = completeTotal(contest, frame.votes);
      const votes = frame.votes[entry] ?? null;
      const share = total && votes !== null ? votes / total * 100 : null;
      return { source: frame.source, bucket, votes, share, ratio: average && total !== null ? total / average : null,
        error: share === null || finalShare === null ? null : Math.abs(share - finalShare),
        leader: totals.length >= 2 && total !== null && total > 0 && total === Math.max(...totals) };
    });
  });
}
