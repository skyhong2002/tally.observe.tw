// One-off: fetch each 2026 council district page from the CEC once and record seats, ballot numbers and parties.
// Usage: node scripts/build-council-meta-2026.ts
// Page URLs: https://vote.cec.gov.tw/2026-local/zh-TW/<T1|T2|T3>/<county5><NN>0000000000.html, where T1 is a regular
// district and T2/T3 the lowland/highland indigenous districts (prefixes from the site's tree-compiled JSON).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { RosterFile } from '../src/map-2026.ts';
import type { CouncilMeta } from '../src/council-board.ts';

const BASE = 'https://vote.cec.gov.tw/2026-local';
type Tree = Record<string, unknown>;
const tree = await (await fetch(`${BASE}/assets/def/tree-compiled.2026-local.min.json`)).json() as Tree;
const prefixOf: Record<string, string> = { rbd0: 'T2', sbd0: 'T3' };

const decode = (text: string) => text.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
const cellsOf = (row: string) => [...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(match => decode(match[1].replace(/<[^>]+>/g, '')).trim());

/** District number → page prefix for one county, from the tree's council (qbd0) branch. */
function districtPrefixes(county: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const node of Object.values(tree)) {
    const value = node as { serial?: { c?: string }; overrides?: { conditions?: { ancestors?: unknown }; mutations?: { next?: string[] } }[] };
    if (value?.serial?.c !== county) continue;
    const next = value.overrides?.find(item => JSON.stringify(item.conditions?.ancestors) === '["qbd0"]')?.mutations?.next ?? [];
    for (const key of next) {
      const district = tree[key] as unknown[];
      if (!Array.isArray(district)) continue;
      map.set(String(district[2]), district[0] === 4 ? prefixOf[String(district[3])] ?? 'T1' : 'T1');
    }
  }
  return map;
}

const meta: Record<string, CouncilMeta> = {};
for (const file of readdirSync('data/roster-2026').filter(name => /^\d{5}\.json$/.test(name)).sort()) {
  const county = file.slice(0, 5);
  const roster = JSON.parse(readFileSync(`data/roster-2026/${file}`, 'utf8')) as RosterFile;
  const prefixes = districtPrefixes(county);
  for (const race of roster.races.filter(item => item.s === 'T1' || item.s === 'T2')) {
    const number = race.id.slice(-2);
    const url = `${BASE}/zh-TW/${prefixes.get(number) ?? 'T1'}/${county}${number}0000000000.html`;
    await new Promise(resolve => setTimeout(resolve, 200));
    const response = await fetch(url);
    if (!response.ok) { console.warn(`${race.id}: ${response.status} ${url}`); continue; }
    const html = await response.text();
    const plain = decode(html.replace(/<[^>]+>/g, ' '));
    const seats = Number(/應選人數[:：]\s*(\d+)/.exec(plain)?.[1] ?? 0);
    const candidates: CouncilMeta['candidates'] = {};
    for (const row of html.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
      const cells = cellsOf(row);
      if (cells.length < 6 || !/^\d+$/.test(cells[0])) continue;
      candidates[cells[1]] = { no: Number(cells[0]), party: cells[5] };
    }
    const missing = race.c.filter(name => !candidates[name]);
    if (missing.length) console.warn(`${race.id}: roster names not on page: ${missing.join('、')}`);
    meta[race.id] = { seats, url, candidates };
  }
  console.log(`${county}: ${Object.keys(meta).length} districts so far`);
}
writeFileSync('data/council-meta-2026.json', JSON.stringify(meta) + '\n');
console.log(`${Object.keys(meta).length} districts → data/council-meta-2026.json`);
