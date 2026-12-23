// Live board for the 2026 city/county council races: one card per district for the selected city.
import type * as Board from './live-board.ts';
import type { CandidateRow, RaceSummary } from './live-board.ts';
import type { LiveSnapshot } from './live-snapshot.ts';
import type { MediaSnapshot } from './media-official.ts';
import type { OfficialRace, OfficialSnapshot } from './cec-official.ts';
import type { RosterFile, RosterRace } from './map-2026.ts';

/** Per district, from the CEC result page: seats (應選人數), page URL, and each candidate's ballot number and party. */
export type CouncilMeta = { seats: number; url: string; candidates: Record<string, { no: number; party: string }> };
export type CouncilMetaFile = Record<string, CouncilMeta>;

/** Six municipalities first, then the other counties; codes name the roster files. */
export const COUNCIL_CITIES: readonly [city: string, code: string][] = [
  ['臺北市', '63000'], ['新北市', '65000'], ['桃園市', '68000'], ['臺中市', '66000'], ['臺南市', '67000'], ['高雄市', '64000'],
  ['基隆市', '10017'], ['新竹市', '10018'], ['新竹縣', '10004'], ['苗栗縣', '10005'], ['彰化縣', '10007'], ['南投縣', '10008'],
  ['雲林縣', '10009'], ['嘉義市', '10020'], ['嘉義縣', '10010'], ['屏東縣', '10013'], ['宜蘭縣', '10002'], ['花蓮縣', '10015'],
  ['臺東縣', '10014'], ['澎湖縣', '10016'], ['金門縣', '09020'], ['連江縣', '09007'],
];
export const DEFAULT_CITY = '臺北市';
export const COUNCIL_POLL_MS = 15_000;
const STORAGE_KEY = 'tally.council-city';

const districtNumber = (id: string) => Number(/-(\d+)$/.exec(id)?.[1] ?? 0);

/** The city's council districts (T1 municipal, T2 county/city), in district order. */
export function councilRacesOf(roster: Pick<RosterFile, 'races'>, city: string): RosterRace[] {
  return roster.races.filter(race => /^2026-T[12]-/.test(race.id) && race.id.split('-')[2] === city)
    .sort((a, b) => districtNumber(a.id) - districtNumber(b.id));
}

/** Group council race ids by city, in COUNCIL_CITIES order, districts sorted by number. */
export function groupByCity(raceIds: Iterable<string>): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const id of raceIds) {
    const match = /^2026-T[12]-(.+)-(\d+)$/.exec(id);
    if (!match) continue;
    if (!groups.has(match[1])) groups.set(match[1], []);
    if (!groups.get(match[1])!.includes(id)) groups.get(match[1])!.push(id);
  }
  const order = COUNCIL_CITIES.map(([city]) => city);
  const rank = (city: string) => order.includes(city) ? order.indexOf(city) : order.length;
  return new Map([...groups.entries()].sort(([a], [b]) => rank(a) - rank(b))
    .map(([city, ids]) => [city, ids.sort((a, b) => districtNumber(a) - districtNumber(b))]));
}

/** 「第N選舉區」, with the indigenous-district note taken from the CEC page prefix (T2 lowland, T3 highland). */
export function districtLabel(id: string, meta?: Pick<CouncilMeta, 'url'>): string {
  const kind = /\/T2\//.test(meta?.url ?? '') ? '・平地原住民' : /\/T3\//.test(meta?.url ?? '') ? '・山地原住民' : '';
  return `第${districtNumber(id)}選舉區${kind}`;
}

export type CouncilRow = CandidateRow & { elected: boolean };

/**
 * Mark the top `seats` candidates (by median votes, as `summarizeRace` sorted them) as inside the winning line.
 * Nobody is marked before any votes are shown, or when seats are unknown.
 */
export function markWinners(rows: readonly CandidateRow[], seats: number): CouncilRow[] {
  const counting = rows.some(row => (row.votes ?? 0) > 0);
  return rows.map((row, index) => ({ ...row, elected: counting && seats > 0 && index < seats && (row.votes ?? 0) > 0 }));
}

/** Ballot number and party; a name spelled differently on the CEC page (e.g. indigenous names) falls back to the ballot number. */
export function candidateInfo(race: Pick<RosterRace, 'c' | 'n'>, name: string, meta?: Pick<CouncilMeta, 'candidates'>): { no?: number; party?: string } | undefined {
  const index = race.c.indexOf(name);
  const no = index < 0 ? undefined : race.n?.[index] ?? index + 1;
  const found = meta?.candidates[name] ?? Object.values(meta?.candidates ?? {}).find(item => item.no === no);
  return found ?? (no === undefined ? undefined : { no });
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** CandidateBook entries (ballot number, party) for the shared race card. */
export function councilBook(race: RosterRace, meta?: CouncilMeta): Board.CandidateBook {
  const book: Board.CandidateBook = {};
  for (const name of race.c) {
    const info = candidateInfo(race, name, meta);
    if (info?.no !== undefined) book[name] = { race: race.id, no: info.no, party: info.party ?? null };
  }
  return book;
}

/** The mayor board's card, plus the seats in its head and a gold marker on rows inside the winning line. */
function renderCard(board: typeof Board, race: RosterRace, summary: RaceSummary, meta?: CouncilMeta, official?: OfficialRace): HTMLElement {
  const card = board.renderRaceCard(summary, { book: councilBook(race, meta), official, officialUrl: meta?.url });
  if (meta?.seats) card.querySelector('.lb-city')?.after(el('span', 'cb-seats', `應選 ${meta.seats} 席`));
  const marked = markWinners(summary.rows, meta?.seats ?? 0);
  const items = [...card.querySelectorAll<HTMLElement>('.lb-row')];
  const lastIn = marked.reduce((last, row, index) => row.elected ? index : last, -1);
  marked.forEach((row, index) => {
    if (row.elected) items[index]?.classList.add('cb-in');
    if (index === lastIn && index < items.length - 1) items[index]?.classList.add('cb-line');
  });
  return card;
}

function readCity(): string {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && COUNCIL_CITIES.some(([city]) => city === saved)) return saved;
  } catch { /* storage unavailable */ }
  return DEFAULT_CITY;
}

function saveCity(city: string) {
  try { localStorage.setItem(STORAGE_KEY, city); } catch { /* storage unavailable */ }
}

// Load the board module through the page's own (content-versioned) URL so it is one shared module instance.
function loadBoard(): Promise<typeof Board> {
  const tag = document.querySelector<HTMLScriptElement>('script[src*="assets/live-board.js"]');
  return import(tag?.src ?? './live-board.js') as Promise<typeof Board>;
}

// Share in-flight requests, but allow a retry after an HTTP or network failure.
export function createRosterLoader(request = fetch) {
  const rosters = new Map<string, Promise<RosterFile | undefined>>();
  return (code: string) => {
    if (!rosters.has(code)) rosters.set(code, request(`/roster-2026/${code}.json`).then(reply => {
      if (!reply.ok) throw new Error(String(reply.status));
      return reply.json() as Promise<RosterFile>;
    }).catch(() => {
      rosters.delete(code);
      return undefined;
    }));
    return rosters.get(code)!;
  };
}

export async function mountCouncilBoard(root: HTMLElement): Promise<void> {
  const board = await loadBoard();
  const switcher = root.querySelector<HTMLElement>('[data-council-cities]') ?? root.appendChild(el('div', 'cb-cities'));
  const grid = root.querySelector<HTMLElement>('[data-council-grid]') ?? root.appendChild(el('ol', 'lb-grid cb-grid'));
  let city = readCity();
  let snapshot: LiveSnapshot | undefined;
  let media: MediaSnapshot | undefined;
  let official: OfficialSnapshot | undefined;
  let metaFile: CouncilMetaFile = {};
  const rosterOf = createRosterLoader();
  const buttons = COUNCIL_CITIES.map(([name]) => {
    const button = el('button', 'cb-city', name);
    button.type = 'button';
    button.addEventListener('click', () => {
      if (city === name) return;
      city = name;
      saveCity(city);
      void render(true);
    });
    return button;
  });
  switcher.replaceChildren(...buttons);
  const render = async (force = false) => {
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.textContent === city));
    const code = COUNCIL_CITIES.find(([name]) => name === city)?.[1];
    const requested = city;
    if (force) grid.replaceChildren(el('li', 'lb-meta', `讀取${city}議員名冊中…`));
    const roster = code ? await rosterOf(code) : undefined;
    if (city !== requested) return;
    if (!roster) {
      const notice = el('li', 'lb-meta', `${city}議員名冊暫時無法載入。`);
      notice.setAttribute('role', 'status');
      const retry = el('button', 'cb-city', '重試');
      retry.type = 'button';
      retry.addEventListener('click', () => void render(true));
      notice.append(retry);
      grid.replaceChildren(notice);
      return;
    }
    // Do not pull the distribution popover out from under the reader; refresh on the next poll instead.
    if (!force && grid.querySelector('.lb-box:hover, .lb-dist:hover, :focus')) return;
    const races = councilRacesOf(roster, city);
    const data = snapshot ?? { contests: [], latest: [], samples: [] };
    grid.replaceChildren(...races.map(race => {
      const cec = official?.races.find(item => item.raceId === race.id);
      return renderCard(board, race, board.summarizeRace(data, { id: race.id, city: districtLabel(race.id, metaFile[race.id]), choices: race.c }, cec), metaFile[race.id], cec);
    }));
  };
  void fetch('/council-meta-2026.json').then(reply => reply.ok ? reply.json() as Promise<CouncilMetaFile> : {}).then(data => {
    metaFile = data;
    void render();
  }).catch(() => undefined);
  const poll = async () => {
    if (document.hidden) return;
    try {
      const reply = await fetch('/live-monitor.json', { cache: 'no-store' });
      if (!reply.ok) throw new Error(String(reply.status));
      const [live, mediaReply] = await Promise.all([reply.json() as Promise<LiveSnapshot>,
        fetch('/media-official.json', { cache: 'no-store' }).then(next => next.ok ? next.json() as Promise<MediaSnapshot> : media).catch(() => media)]);
      media = mediaReply;
      official = await fetch('/cec-council.json', { cache: 'no-store' })
        .then(next => next.ok ? next.json() as Promise<OfficialSnapshot> : official).catch(() => official);
      snapshot = board.withMediaReadings(live, media);
      board.useSourceNames(snapshot);
    } catch { /* keep the last snapshot */ }
    await render();
  };
  void render(true);
  void poll();
  setInterval(() => void poll(), COUNCIL_POLL_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void poll(); });
}

if (typeof document !== 'undefined') {
  const root = document.getElementById('council');
  if (root) void mountCouncilBoard(root);
}
