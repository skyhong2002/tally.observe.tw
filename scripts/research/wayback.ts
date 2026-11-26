// Inventory of archived (Wayback Machine) captures of media/official result websites on election night.
// Websites are a separate source category from video streams. Archive timestamps are the crawler's fetch time
// (UTC); a capture can still contain stale content, so they are listed, not interpreted as tally evidence.
// Usage: node scripts/research/wayback.ts [--from 20221126080000 --to 20221126160000] [--out data/research/2022/website-archives.json]
import { writeFileSync } from 'node:fs';
import { argMap, retry } from './tools.ts';

const { flags } = argMap(process.argv.slice(2));
const from = flags.get('from') ?? '20221126080000'; // 16:00 Asia/Taipei
const to = flags.get('to') ?? '20221126160000';     // 24:00 Asia/Taipei
const targets = [
  { id: 'udn-vote2022', publisher: '聯合新聞網', pattern: 'udn.com/vote2022/*' },
  { id: 'ltn-election2022', publisher: '自由時報', pattern: 'election.ltn.com.tw/2022/*' },
  { id: 'cec-www', publisher: '中央選舉委員會', pattern: 'www.cec.gov.tw/*' },
  { id: 'setn-election2022', publisher: '三立新聞網', pattern: 'www.setn.com/Election/2022/*' },
];
const results = [];
for (const target of targets) {
  const url = `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(target.pattern)}&from=${from}&to=${to}&output=json&limit=5000&fl=timestamp,original,statuscode,mimetype`;
  try {
    const rows = await retry(target.id, 3, async () => {
      const response = await fetch(url, { signal: AbortSignal.timeout(90_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      return text.trim() ? (JSON.parse(text) as string[][]).slice(1) : [];
    });
    const json = rows.filter(r => r[3] === 'application/json');
    results.push({ ...target, query: url, captures: rows.length, byMime: Object.fromEntries([...new Set(rows.map(r => r[3]))].map(m => [m, rows.filter(r => r[3] === m).length])),
      jsonCaptures: json.map(([timestamp, original, status]) => ({ timestamp, original, status, replay: `https://web.archive.org/web/${timestamp}id_/${original}` })) });
  } catch (error) {
    results.push({ ...target, query: url, captures: null, error: String((error as Error).message) });
  }
  console.error(`${target.id}: ${results.at(-1)!.captures ?? 'error'}`);
}
writeFileSync(flags.get('out') ?? 'data/research/2022/website-archives.json', `${JSON.stringify({ schema: 'tally-website-archives/1', generatedAt: new Date().toISOString(), window: { fromUtc: from, toUtc: to, note: '16:00–24:00 Asia/Taipei' }, results }, null, 1)}\n`);
