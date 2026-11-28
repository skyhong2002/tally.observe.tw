// Map every 2026 township head, township representative district and village chief race to its CEC result page.
// Usage: node scripts/build-cec-local-pages-2026.ts > data/cec-local-pages-2026.json
// The CEC app builds page paths as <prefix>/<county 5><district 2><town 3><village 3><ballot 4>.html (see its computeLink):
//   TD township/indigenous-district head: county + 00 + town + 000 + 0000
//   T4 township/indigenous-district representative: county + district + town + 000 + 0000
//   TV village/borough chief: county + 00 + town + village + 0000
import { readdirSync, readFileSync } from 'node:fs';

const BASE = 'https://vote.cec.gov.tw/2026-local/zh-TW';
const tree = await (await fetch(`${BASE}/../assets/def/tree-compiled.2026-local.min.json`)).json() as Record<string, unknown>;
type County = { zh: string; serial: { c: string }; next: string[] };
type Place = [level: number, code: string, name: string, en: string, children?: string[]];
// The roster spells characters outside Big5 as @<hex code point>@.
const normalize = (text: string) => text.replace(/@([0-9A-F]{4,6})@/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16))).replace(/台/g, '臺');

const towns = new Map<string, { county: string; code: string }>();      // 縣市+鄉鎮 -> codes
const villages = new Map<string, { county: string; town: string; code: string }>(); // 縣市+鄉鎮+村里 -> codes
for (const id of (tree._AREAROOT as { next: string[] }).next) {
  const county = tree[id] as County;
  for (const townId of county.next) {
    const town = tree[townId] as Place;
    if (!Array.isArray(town)) continue;
    towns.set(normalize(county.zh + town[2]), { county: county.serial.c, code: town[1] });
    for (const villageId of town[4] ?? []) {
      const village = tree[villageId] as Place;
      if (Array.isArray(village)) villages.set(normalize(county.zh + town[2] + village[2]), { county: county.serial.c, town: town[1], code: village[1] });
    }
  }
}

const rosterDir = new URL('../data/roster-2026/', import.meta.url);
const pages: Record<string, string> = {};
const missing: string[] = [];
for (const file of readdirSync(rosterDir).filter(name => /^\d+\.json$/.test(name))) {
  const roster = JSON.parse(readFileSync(new URL(file, rosterDir), 'utf8')) as { races: { id: string; s: string }[] };
  for (const race of roster.races) {
    const [, , kind, place, district] = /^(2026)-([^-]+)-([^-]+)(?:-(\d+))?$/.exec(race.id) ?? [];
    if (!kind || ['C1', 'C2', 'T1', 'T2', 'T3'].includes(kind)) continue;
    const key = normalize(place);
    if (/長$/.test(kind) && (kind === '村長' || kind === '里長')) {
      const found = villages.get(key);
      if (found) pages[race.id] = `${BASE}/TV/${found.county}00${found.town}${found.code}0000.html`;
      else missing.push(race.id);
    } else if (/長$/.test(kind)) {
      const found = towns.get(key);
      if (found) pages[race.id] = `${BASE}/TD/${found.county}00${found.code}0000000.html`;
      else missing.push(race.id);
    } else if (/代表$/.test(kind) && district) {
      const found = towns.get(key);
      if (found) pages[race.id] = `${BASE}/T4/${found.county}${district.padStart(2, '0')}${found.code}0000000.html`;
      else missing.push(race.id);
    }
  }
}
if (missing.length) console.error(`${missing.length} races without a CEC page, e.g. ${missing.slice(0, 5).join(', ')}`);
console.log(JSON.stringify(pages));
console.error(`${Object.keys(pages).length} races mapped`);
