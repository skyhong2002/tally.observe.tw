var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
/** Six municipalities first, then the other counties; codes name the roster files. */
export const COUNCIL_CITIES = [
    ['臺北市', '63000'], ['新北市', '65000'], ['桃園市', '68000'], ['臺中市', '66000'], ['臺南市', '67000'], ['高雄市', '64000'],
    ['基隆市', '10017'], ['新竹市', '10018'], ['新竹縣', '10004'], ['苗栗縣', '10005'], ['彰化縣', '10007'], ['南投縣', '10008'],
    ['雲林縣', '10009'], ['嘉義市', '10020'], ['嘉義縣', '10010'], ['屏東縣', '10013'], ['宜蘭縣', '10002'], ['花蓮縣', '10015'],
    ['臺東縣', '10014'], ['澎湖縣', '10016'], ['金門縣', '09020'], ['連江縣', '09007'],
];
export const DEFAULT_CITY = '臺北市';
export const COUNCIL_POLL_MS = 15_000;
const STORAGE_KEY = 'tally.council-city';
const districtNumber = (id) => Number(/-(\d+)$/.exec(id)?.[1] ?? 0);
/** The city's council districts (T1 municipal, T2 county/city), in district order. */
export function councilRacesOf(roster, city) {
    return roster.races.filter(race => /^2026-T[12]-/.test(race.id) && race.id.split('-')[2] === city)
        .sort((a, b) => districtNumber(a.id) - districtNumber(b.id));
}
/** Group council race ids by city, in COUNCIL_CITIES order, districts sorted by number. */
export function groupByCity(raceIds) {
    const groups = new Map();
    for (const id of raceIds) {
        const match = /^2026-T[12]-(.+)-(\d+)$/.exec(id);
        if (!match)
            continue;
        if (!groups.has(match[1]))
            groups.set(match[1], []);
        if (!groups.get(match[1]).includes(id))
            groups.get(match[1]).push(id);
    }
    const order = COUNCIL_CITIES.map(([city]) => city);
    const rank = (city) => order.includes(city) ? order.indexOf(city) : order.length;
    return new Map([...groups.entries()].sort(([a], [b]) => rank(a) - rank(b))
        .map(([city, ids]) => [city, ids.sort((a, b) => districtNumber(a) - districtNumber(b))]));
}
/** 「第N選舉區」, with the indigenous-district note taken from the CEC page prefix (T2 lowland, T3 highland). */
export function districtLabel(id, meta) {
    const kind = /\/T2\//.test(meta?.url ?? '') ? '・平地原住民' : /\/T3\//.test(meta?.url ?? '') ? '・山地原住民' : '';
    return `第${districtNumber(id)}選舉區${kind}`;
}
/**
 * Mark the top `seats` candidates (by median votes, as `summarizeRace` sorted them) as inside the winning line.
 * Nobody is marked before any votes are shown, or when seats are unknown.
 */
export function markWinners(rows, seats) {
    const counting = rows.some(row => (row.votes ?? 0) > 0);
    return rows.map((row, index) => ({ ...row, elected: counting && seats > 0 && index < seats && (row.votes ?? 0) > 0 }));
}
/** Ballot number and party; a name spelled differently on the CEC page (e.g. indigenous names) falls back to the ballot number. */
export function candidateInfo(race, name, meta) {
    const index = race.c.indexOf(name);
    const no = index < 0 ? undefined : race.n?.[index] ?? index + 1;
    const found = meta?.candidates[name] ?? Object.values(meta?.candidates ?? {}).find(item => item.no === no);
    return found ?? (no === undefined ? undefined : { no });
}
function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className)
        node.className = className;
    if (text !== undefined)
        node.textContent = text;
    return node;
}
/** CandidateBook entries (ballot number, party) for the shared race card. */
export function councilBook(race, meta) {
    const book = {};
    for (const name of race.c) {
        const info = candidateInfo(race, name, meta);
        if (info?.no !== undefined)
            book[name] = { race: race.id, no: info.no, party: info.party ?? null };
    }
    return book;
}
/** The mayor board's card, plus the seats in its head and a gold marker on rows inside the winning line. */
function renderCard(board, race, summary, meta, official) {
    const card = board.renderRaceCard(summary, { book: councilBook(race, meta), official, officialUrl: meta?.url });
    if (meta?.seats)
        card.querySelector('.lb-city')?.after(el('span', 'cb-seats', `應選 ${meta.seats} 席`));
    const marked = markWinners(summary.rows, meta?.seats ?? 0);
    const items = [...card.querySelectorAll('.lb-row')];
    const lastIn = marked.reduce((last, row, index) => row.elected ? index : last, -1);
    marked.forEach((row, index) => {
        if (row.elected)
            items[index]?.classList.add('cb-in');
        if (index === lastIn && index < items.length - 1)
            items[index]?.classList.add('cb-line');
    });
    return card;
}
function readCity() {
    try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved && COUNCIL_CITIES.some(([city]) => city === saved))
            return saved;
    }
    catch { /* storage unavailable */ }
    return DEFAULT_CITY;
}
function saveCity(city) {
    try {
        localStorage.setItem(STORAGE_KEY, city);
    }
    catch { /* storage unavailable */ }
}
// Load the board module through the page's own (content-versioned) URL so it is one shared module instance.
function loadBoard() {
    const tag = document.querySelector('script[src*="assets/live-board.js"]');
    return import(__rewriteRelativeImportExtension(tag?.src ?? './live-board.js'));
}
export async function mountCouncilBoard(root) {
    const board = await loadBoard();
    const switcher = root.querySelector('[data-council-cities]') ?? root.appendChild(el('div', 'cb-cities'));
    const grid = root.querySelector('[data-council-grid]') ?? root.appendChild(el('ol', 'lb-grid cb-grid'));
    let city = readCity();
    let snapshot;
    let media;
    let official;
    let metaFile = {};
    const rosters = new Map();
    const rosterOf = (code) => {
        if (!rosters.has(code))
            rosters.set(code, fetch(`/roster-2026/${code}.json`).then(reply => reply.ok ? reply.json() : undefined).catch(() => {
                rosters.delete(code);
                return undefined;
            }));
        return rosters.get(code);
    };
    const buttons = COUNCIL_CITIES.map(([name]) => {
        const button = el('button', 'cb-city', name);
        button.type = 'button';
        button.addEventListener('click', () => {
            if (city === name)
                return;
            city = name;
            saveCity(city);
            void render(true);
        });
        return button;
    });
    switcher.replaceChildren(...buttons);
    const render = async (force = false) => {
        for (const button of buttons)
            button.setAttribute('aria-pressed', String(button.textContent === city));
        const code = COUNCIL_CITIES.find(([name]) => name === city)?.[1];
        const roster = code ? await rosterOf(code) : undefined;
        if (!roster) {
            grid.replaceChildren(el('li', 'lb-meta', '載入中…'));
            return;
        }
        // Do not pull the distribution popover out from under the reader; refresh on the next poll instead.
        if (!force && grid.querySelector('.lb-box:hover, .lb-box:focus'))
            return;
        const races = councilRacesOf(roster, city);
        const data = snapshot ?? { contests: [], latest: [], samples: [] };
        grid.replaceChildren(...races.map(race => {
            const cec = official?.races.find(item => item.raceId === race.id);
            return renderCard(board, race, board.summarizeRace(data, { id: race.id, city: districtLabel(race.id, metaFile[race.id]), choices: race.c }, cec), metaFile[race.id], cec);
        }));
    };
    void fetch('/council-meta-2026.json').then(reply => reply.ok ? reply.json() : {}).then(data => {
        metaFile = data;
        void render(true);
    }).catch(() => undefined);
    const poll = async () => {
        if (document.hidden)
            return;
        try {
            const reply = await fetch('/live-monitor.json', { cache: 'no-store' });
            if (!reply.ok)
                throw new Error(String(reply.status));
            const [live, mediaReply] = await Promise.all([reply.json(),
                fetch('/media-official.json', { cache: 'no-store' }).then(next => next.ok ? next.json() : media).catch(() => media)]);
            media = mediaReply;
            official = await fetch('/cec-council.json', { cache: 'no-store' })
                .then(next => next.ok ? next.json() : official).catch(() => official);
            snapshot = board.withMediaReadings(live, media);
            board.useSourceNames(snapshot);
        }
        catch { /* keep the last snapshot */ }
        await render();
    };
    void render(true);
    void poll();
    setInterval(() => void poll(), COUNCIL_POLL_MS);
    document.addEventListener('visibilitychange', () => { if (!document.hidden)
        void poll(); });
}
if (typeof document !== 'undefined') {
    const root = document.getElementById('council');
    if (root)
        void mountCouncilBoard(root);
}
