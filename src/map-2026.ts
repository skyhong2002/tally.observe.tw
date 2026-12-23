// Pure helpers that map the election map's county/township/village selection to 2026 roster races.
import type { LiveSnapshot } from './live-snapshot.ts';

/** Six municipalities first, then the other counties; codes name the roster files. */
export const COUNCIL_CITIES: readonly [city: string, code: string][] = [
  ['臺北市', '63000'], ['新北市', '65000'], ['桃園市', '68000'], ['臺中市', '66000'], ['臺南市', '67000'], ['高雄市', '64000'],
  ['基隆市', '10017'], ['新竹市', '10018'], ['新竹縣', '10004'], ['苗栗縣', '10005'], ['彰化縣', '10007'], ['南投縣', '10008'],
  ['雲林縣', '10009'], ['嘉義市', '10020'], ['嘉義縣', '10010'], ['屏東縣', '10013'], ['宜蘭縣', '10002'], ['花蓮縣', '10015'],
  ['臺東縣', '10014'], ['澎湖縣', '10016'], ['金門縣', '09020'], ['連江縣', '09007'],
];

/** Compact roster race: id (matches live feed raceId), s = CEC subject, t = title, c = candidate names in ballot order,
 * n = ballot numbers when they are not 1..N, a = township (or township+village) the race belongs to. */
export type RosterRace = { id: string; s: string; t: string; c: string[]; n?: number[]; a?: string };
export type RosterFile = { version: 1; election: string; races: RosterRace[] };
export type MapMode = 'mayor' | 'council' | 'referendum' | 'local';
export type Place = { county?: string; town?: string; village?: string; councilDistricts?: string[] };

const executive = new Set(['C1', 'C2', '市長', '鎮長', '鄉長', '區長', '里長', '村長']);
const councils = new Set(['T1', 'T2']);
const townChief = new Set(['市長', '鎮長', '鄉長', '區長']);
const villageChief = new Set(['里長', '村長']);
const representative = new Set(['市民代表', '鎮民代表', '鄉民代表', '區民代表']);

export function modeOf(race: RosterRace): MapMode {
  if (race.s === '公投') return 'referendum';
  return executive.has(race.s) ? 'mayor' : 'council';
}

export function ballotNumber(race: RosterRace, name: string): number | undefined {
  const index = race.c.indexOf(name);
  return index < 0 ? undefined : race.n?.[index] ?? index + 1;
}

/** 2022 council race ids end in the district number (e.g. 2022-T1-T1-63_000-03); 2026 keeps the same numbering. */
export function councilDistrictsOf(contestIds: Iterable<string>): string[] {
  const numbers = new Set<string>();
  for (const id of contestIds) {
    const match = /^2022-T[12]-T\d-.*-(\d{2})$/.exec(id);
    if (match) numbers.add(match[1]);
  }
  return [...numbers].sort();
}

const isCountyMayor = (race: RosterRace) => race.s === 'C1' || race.s === 'C2';
const isCouncil = (race: RosterRace, districts?: string[]) =>
  councils.has(race.s) && (!districts || districts.some(code => race.id.endsWith(`-${code}`)));

/** Races that cover the selected place for the given map tab, most specific first. */
export function racesFor(races: readonly RosterRace[], place: Place, mode: MapMode): RosterRace[] {
  if (mode === 'referendum') return races.filter(race => race.s === '公投');
  const { town, village } = place;
  // 鄉鎮村里: village chief, township head / indigenous district chief and township representatives together.
  if (mode === 'local') {
    if (!place.county) return [];
    if (!town) return races.filter(race => townChief.has(race.s));
    return [
      ...(village ? races.filter(race => villageChief.has(race.s) && race.a === town + village) : []),
      ...races.filter(race => townChief.has(race.s) && race.a === town),
      ...races.filter(race => representative.has(race.s) && race.a === town),
    ];
  }
  if (!place.county) return mode === 'mayor' ? races.filter(isCountyMayor) : [];
  if (!town) return races.filter(race => mode === 'mayor' ? isCountyMayor(race) : isCouncil(race));
  if (mode === 'mayor') {
    return [
      ...(village ? races.filter(race => villageChief.has(race.s) && race.a === town + village) : []),
      ...races.filter(race => townChief.has(race.s) && race.a === town),
      ...races.filter(isCountyMayor),
    ];
  }
  return [
    ...races.filter(race => isCouncil(race, place.councilDistricts ?? [])),
    ...races.filter(race => representative.has(race.s) && race.a === town),
  ];
}

/** Races at this exact level (excluding the county-wide mayor below county level), used to shade the map. */
export function ownRaces(races: readonly RosterRace[], place: Place, mode: MapMode): RosterRace[] {
  const list = racesFor(races, place, mode);
  return place.town && mode === 'mayor' ? list.filter(race => !isCountyMayor(race)) : list;
}

export function reportingRaces(snapshot: Pick<LiveSnapshot, 'latest' | 'samples'> | undefined): Set<string> {
  const ids = new Set<string>();
  for (const reading of [...(snapshot?.latest ?? []), ...(snapshot?.samples ?? [])]) {
    if (Object.keys(reading.votes).length) ids.add(reading.raceId);
  }
  return ids;
}

export const officeLabel: Record<string, string> = {
  C1: '直轄市長', C2: '縣市長', T1: '直轄市議員', T2: '縣市議員', 市長: '縣轄市長', 鎮長: '鎮長', 鄉長: '鄉長', 區長: '原住民區長',
  市民代表: '市民代表', 鎮民代表: '鎮民代表', 鄉民代表: '鄉民代表', 區民代表: '區民代表', 里長: '里長', 村長: '村長', 公投: '全國性公投',
};
