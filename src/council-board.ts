// Live board for the 2026 city/county council races: one card per district for the selected city.
import type * as Board from './live-board.ts';
import type { LiveSnapshot } from './live-snapshot.ts';
import type { MediaSnapshot } from './media-official.ts';
import type { OfficialRace, OfficialSnapshot } from './cec-official.ts';
import { COUNCIL_CITIES } from './map-2026.ts';
import type { RosterFile, RosterRace } from './map-2026.ts';

/** Per district, from the CEC result page: seats (應選人數), page URL, and each candidate's ballot number and party. */
export type CouncilMeta = { seats: number; url: string; candidates: Record<string, { no: number; party: string }> };
export type CouncilMetaFile = Record<string, CouncilMeta>;

export { COUNCIL_CITIES } from './map-2026.ts';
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

export { markWinners, type CouncilRow } from './council-seats.ts';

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
  // A shared link names the city and ward. Otherwise start from this browser's last city.
  const linked = new URL(location.href).searchParams;
  let linkedWard = linked.get('ward');
  let city = COUNCIL_CITIES.find(([, code]) => code === linked.get('council'))?.[0] ?? readCity();
  const share = () => {
    const url = new URL(location.href);
    url.searchParams.set('council', COUNCIL_CITIES.find(([name]) => name === city)?.[1] ?? '');
    const ward = district.value || linkedWard;
    if (ward) url.searchParams.set('ward', ward);
    else url.searchParams.delete('ward');
    history.replaceState(history.state, '', url);
  };
  let snapshot: LiveSnapshot | undefined;
  let media: MediaSnapshot | undefined;
  let official: OfficialSnapshot | undefined;
  let metaFile: CouncilMetaFile = {};
  const rosterOf = createRosterLoader();
  const cityPicker = root.querySelector<HTMLSelectElement>('#council-city')!;
  const district = root.querySelector<HTMLSelectElement>('#council-district')!;
  cityPicker.replaceChildren(...COUNCIL_CITIES.map(([name]) => new Option(name, name)));
  const pickCity = (name: string) => {
    if (city === name) return;
    city = name;
    saveCity(city);
    linkedWard = null;
    district.value = '';
    chosen = true;
    share();
    void render(true);
  };
  cityPicker.addEventListener('change', () => pickCity(cityPicker.value));
  // The map adds history entries on this page. After going back, the address must still name the ward on screen.
  let chosen = linked.has('council');
  addEventListener('popstate', () => { if (chosen) share(); });
  district.addEventListener('change', () => {
    linkedWard = null;
    chosen = true;
    share();
    void render();
  });
  const buttons = COUNCIL_CITIES.map(([name]) => {
    const button = el('button', 'cb-city', name);
    button.type = 'button';
    button.addEventListener('click', () => pickCity(name));
    return button;
  });
  switcher.replaceChildren(...buttons);
  const paused = el('p', 'lb-meta', '查看卡片時暫停更新，離開卡片後顯示新資料。');
  paused.setAttribute('role', 'status');
  paused.hidden = true;
  const render = async (force = false) => {
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.textContent === city));
    const code = COUNCIL_CITIES.find(([name]) => name === city)?.[1];
    const requested = city;
    if (force) {
      cityPicker.value = city;
      district.disabled = true;
      district.replaceChildren(new Option('讀取中', ''));
      paused.hidden = true;
      grid.replaceChildren(el('li', 'lb-meta', `讀取${city}議員名冊中…`));
    }
    const roster = code ? await rosterOf(code) : undefined;
    if (city !== requested) return;
    if (!roster) {
      district.replaceChildren(new Option('未取得名冊', ''));
      const notice = el('li', 'lb-meta', `${city}議員名冊暫時無法載入。`);
      notice.setAttribute('role', 'status');
      const retry = el('button', 'cb-city', '重試');
      retry.type = 'button';
      retry.addEventListener('click', () => void render(true));
      notice.append(retry);
      grid.replaceChildren(notice);
      return;
    }
    // Keep the displayed snapshot stable and labelled while a reader is inspecting it.
    const reading = !force && grid.querySelector('.lb-box:hover, .lb-dist:hover, :focus');
    paused.hidden = !reading;
    if (reading) return;
    const races = councilRacesOf(roster, city);
    const options = [new Option('全部選區', ''), ...races.map(race => new Option(districtLabel(race.id, metaFile[race.id]), race.id))];
    if (district.length !== options.length || options.some((option, i) => option.text !== district.options[i].text || option.value !== district.options[i].value)) {
      const selected = district.value || linkedWard;
      linkedWard = null;
      district.replaceChildren(...options);
      if (selected && races.some(race => race.id === selected)) district.value = selected;
    }
    district.disabled = !races.length;
    if (!races.length) {
      grid.replaceChildren(el('li', 'lb-meta', `${city}目前沒有議員選區名冊。`));
      return;
    }
    const data = snapshot ?? { contests: [], latest: [], samples: [] };
    const open = board.openBoxes(grid);
    grid.replaceChildren(...races.filter(race => !district.value || district.value === race.id).map(race => {
      const cec = official?.races.find(item => item.raceId === race.id);
      const meta = metaFile[race.id];
      const summary = board.summarizeRace(data, { id: race.id, city: districtLabel(race.id, meta), choices: race.c }, cec);
      return board.renderRaceCard(summary, { book: councilBook(race, meta), seats: meta?.seats, official: cec, officialUrl: meta?.url });
    }));
    board.reopenBoxes(grid, open);
  };
  // Seats come from this file. Without it nothing can be marked as inside the winning line, so say so and try again.
  const explain = root.querySelector<HTMLElement>('.lb-explain');
  let metaLoaded = false, metaPending = false, seatsMissing = false;
  // Runs beside the vote requests and never delays them.
  const loadMeta = async () => {
    if (metaLoaded || metaPending) return;
    metaPending = true;
    try {
      const reply = await fetch('/council-meta-2026.json', { signal: AbortSignal.timeout(10_000) });
      if (!reply.ok) throw new Error(String(reply.status));
      metaFile = await reply.json() as CouncilMetaFile;
      metaLoaded = true;
    } catch { /* The next poll tries again. */ }
    metaPending = false;
    seatsMissing = !metaLoaded;
    if (explain) explain.hidden = seatsMissing;
    tell();
    await render();
  };
  const notice = el('p', 'lb-meta');
  notice.setAttribute('role', 'status');
  const retry = el('button', 'cb-city', '重新取得議員票數');
  retry.type = 'button';
  notice.hidden = retry.hidden = true;
  grid.before(notice, retry, paused);
  const resume = () => {
    if (!paused.hidden) requestAnimationFrame(() => { if (!paused.hidden) void render(); });
  };
  grid.addEventListener('focusout', resume);
  grid.addEventListener('pointerout', resume);
  let problems: string[] = [];
  const tell = () => {
    const all = [...problems, ...(seatsMissing ? ['應選席次暫時無法取得，先不標示應選名次。'] : [])];
    if (!all.length && document.activeElement === retry) {
      const active = cityPicker.offsetWidth ? cityPicker : switcher.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
      active?.focus({ preventScroll: true });
    }
    notice.hidden = retry.hidden = !all.length;
    const text = all.length ? all.join('') + '每 15 秒自動重試。' : '';
    if (notice.textContent !== text) notice.textContent = text;
  };
  let pending = false;
  const poll = async () => {
    if (document.hidden) return;
    void loadMeta();
    if (pending) return;
    pending = true;
    const failures: string[] = [];
    // Supplemental files may be absent. Flag failures when a retained value still affects the ranking.
    async function update<T extends { generatedAt: string }>(url: string, previous: T | undefined, label: string, required = false) {
      try {
        const reply = await fetch(url, { cache: 'no-store' });
        if (!reply.ok) throw new Error(String(reply.status));
        return await reply.json() as T;
      } catch {
        if (previous) failures.push(`${label}更新失敗，保留 ${board.taipeiClock(previous.generatedAt)} 的資料。`);
        else if (required) failures.push(`未取得${label}。`);
        return previous;
      }
    }
    try {
      const [live, news, cec] = await Promise.all([
        update<LiveSnapshot>('/live-monitor.json', undefined, '各台議員畫面'),
        update('/media-official.json', media, '媒體 API'),
        update('/cec-council.json', official, '中選會議員票數', true),
      ]);
      media = news;
      official = cec;
      if (!live) throw new Error('Missing live snapshot');
      snapshot = board.withMediaReadings(live, media);
      board.useSourceNames(snapshot);
    } catch {
      failures.push(snapshot ? `議員票數更新失敗，保留 ${board.taipeiClock(snapshot.generatedAt)} 的資料。` : '暫時無法取得各台議員票數。' + (official ? '仍可查看中選會快照。' : ''));
    } finally {
      pending = false;
    }
    problems = failures;
    tell();
    await render();
  };
  retry.addEventListener('click', poll);
  void render(true);
  void poll();
  setInterval(() => void poll(), COUNCIL_POLL_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void poll(); });
}

if (typeof document !== 'undefined') {
  const root = document.getElementById('council');
  if (root) void mountCouncilBoard(root);
}
