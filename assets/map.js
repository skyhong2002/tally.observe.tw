var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
import { feeds } from "./live-feeds.js";
import { councilPartyLead } from "./council-seats.js";
import { boundsOf, MapView } from "./map-view.js";
import { COUNCIL_CITIES, ballotNumber, councilDistrictsOf, officeLabel, ownRaces, racesFor, reportingRaces } from "./map-2026.js";
const modes = { mayor: '縣市長', council: '議員', local: '鄉鎮村里', referendum: '公投' };
const ui = (id) => document.getElementById(id);
function text(tag, content) {
    const element = document.createElement(tag);
    element.textContent = content;
    return element;
}
const number = new Intl.NumberFormat('zh-TW');
const percentage = new Intl.NumberFormat('zh-TW', { style: 'percent', maximumFractionDigits: 2 });
const referendumSource = 'https://web.cec.gov.tw/referendum/article/37719';
const formatPercent = (numerator, denominator) => denominator ? percentage.format(numerator / denominator) : '—';
function link(label, href) {
    const anchor = text('a', label);
    anchor.href = href;
    return anchor;
}
async function load(name) {
    const response = await fetch(`./map/${encodeURIComponent(name)}.json`);
    if (!response.ok)
        throw new Error(`Map data HTTP ${response.status}`);
    return await response.json();
}
function readSelection() {
    const params = new URL(location.href).searchParams;
    const mode = params.get('map');
    return {
        mode: mode && Object.hasOwn(modes, mode) ? mode : 'mayor',
        county: params.get('county') ?? '', town: params.get('town') ?? '', village: params.get('village') ?? '',
    };
}
function selectedUrl(selection) {
    const url = new URL(location.href);
    url.hash = 'election-map';
    for (const [key, value] of Object.entries({ map: selection.mode, county: selection.county, town: selection.town, village: selection.village })) {
        if (value)
            url.searchParams.set(key, value);
        else
            url.searchParams.delete(key);
    }
    return url;
}
function options(select, regions, selected, placeholder, directory = false) {
    const choices = regions.map(region => new Option(region.name + (region.combined ? '（合併開票）' : directory || region.shape ? '' : '（歷史資料）'), region.id));
    select.replaceChildren(new Option(placeholder, ''), ...choices);
    select.value = selected;
    select.disabled = !regions.length;
}
function makeContest(contest, votes, atCounty) {
    const details = document.createElement('details');
    const summary = text('summary', contest.title + (contest.kind === 'council' ? `・${contest.seats} 席` : ''));
    details.append(summary);
    const table = document.createElement('table');
    table.className = 'map-votes';
    const total = votes.reduce((sum, [, count]) => sum + count, 0);
    const header = table.createTHead().insertRow();
    for (const name of ['候選人', '得票', '得票率'])
        header.append(text('th', name));
    const body = table.createTBody();
    for (const [no, count, elected] of [...votes].sort((a, b) => b[1] - a[1] || a[0] - b[0])) {
        const [name, party] = contest.candidates[no];
        const row = body.insertRow();
        const candidate = row.insertCell();
        candidate.append(text('strong', name), text('small', party + (elected && atCounty ? '・當選' : '')));
        row.insertCell().textContent = number.format(count);
        row.insertCell().textContent = formatPercent(count, total);
    }
    const url = new URL('/status.html', location.href);
    url.searchParams.set('year', '2022');
    url.searchParams.set('district', contest.district);
    for (const key of ['candidate', 'source', 'metric'])
        url.searchParams.delete(key);
    url.hash = 'curve';
    const chartLink = link('查全選區的開票曲線 ↗', url.href);
    const references = document.createElement('div');
    references.className = 'map-result-links';
    references.append(chartLink, link('中選會結果 ↗', contest.source));
    details.append(text('p', contest.date + '・官方正式得票'), table, references);
    return details;
}
function makeReferendum(result) {
    const [yes, no, invalid, electorate] = result;
    const card = document.createElement('div');
    const tally = document.createElement('dl');
    tally.className = 'map-referendum';
    for (const [label, count] of [['同意', yes], ['不同意', no]]) {
        const item = document.createElement('div');
        item.append(text('dt', label), text('dd', number.format(count)), text('small', formatPercent(count, yes + no)));
        tally.append(item);
    }
    const share = document.createElement('div');
    share.className = 'map-referendum-share';
    share.setAttribute('aria-hidden', 'true');
    const fill = document.createElement('span');
    fill.style.width = `${yes + no ? yes / (yes + no) * 100 : 0}%`;
    share.append(fill);
    card.append(text('h3', '18 歲公民權修憲複決・第 1 案'), text('p', '2022-11-26・全國結果未通過'), tally, share, text('p', `當區投票率 ${formatPercent(yes + no + invalid, electorate)}・無效票 ${number.format(invalid)}`), link('中選會投票公告 ↗', referendumSource));
    return card;
}
/** CEC referendum app opened on a county (依地區), or its landing page for the whole country. */
const REFERENDUM_AREA_NODES = {
    臺北市: 'c00', 新北市: 'd00', 桃園市: 'e00', 臺中市: 'f00', 臺南市: 'g00', 高雄市: 'h00', 新竹縣: 'i00', 苗栗縣: 'j00', 彰化縣: 'k00',
    南投縣: 'l00', 雲林縣: 'm00', 嘉義縣: 'n00', 屏東縣: 'o00', 宜蘭縣: 'p00', 花蓮縣: 'q00', 臺東縣: 'r00', 澎湖縣: 's00', 金門縣: 't00',
    連江縣: 'u00', 基隆市: 'v00', 新竹市: 'w00', 嘉義市: 'x00',
};
export function referendumViewUrl(area) {
    const node = REFERENDUM_AREA_NODES[area];
    return `https://vote.cec.gov.tw/2026-ref/zh-TW/indexP.html${node ? `?cr=1&nid=${node}` : ''}`;
}
/** Green for 同意 ahead, plum for 不同意 ahead; darker for a wider gap (a 40-point gap is fully saturated). */
export function referendumColor(result) {
    const total = result.agree + result.disagree;
    if (!total || result.agree === result.disagree)
        return undefined;
    const margin = (result.agree - result.disagree) / total;
    const [r, g, b] = margin >= 0 ? [39, 125, 100] : [146, 75, 92];
    return `rgba(${r}, ${g}, ${b}, ${Math.min(1, 0.35 + Math.abs(margin) * 1.6).toFixed(2)})`;
}
/** Live CEC count for case 22 in one area (the whole country or a county). */
function makeReferendum2026(result, question) {
    const card = document.createElement('div');
    card.className = 'm26-ref';
    card.append(text('h3', `全國性公投第22案・${result.area}`));
    if (question)
        card.append(text('p', question));
    const tally = document.createElement('dl');
    tally.className = 'map-referendum';
    const total = result.agree + result.disagree;
    for (const [label, count] of [['同意', result.agree], ['不同意', result.disagree]]) {
        const item = document.createElement('div');
        item.append(text('dt', label), text('dd', number.format(count)), text('small', formatPercent(count, total)));
        tally.append(item);
    }
    const share = document.createElement('div');
    share.className = 'map-referendum-share';
    share.setAttribute('aria-hidden', 'true');
    const fill = document.createElement('span');
    fill.style.width = `${total ? result.agree / total * 100 : 0}%`;
    share.append(fill);
    const facts = [`開出 ${number.format(result.stationsReported)}/${number.format(result.stationsTotal)} 所`];
    if (!total)
        facts.push('尚無有效票');
    else if (result.agree === result.disagree)
        facts.push('同意與不同意同票');
    if (result.turnoutPct !== undefined)
        facts.push(`投票率 ${result.turnoutPct.toFixed(2)}%`);
    facts.push(`無效票 ${number.format(result.invalid)}`);
    card.append(tally, share, text('p', facts.join('・')));
    // Passing needs 同意 > 不同意 and 同意 ≥ 1/4 of the whole electorate (公民投票法第 29 條).
    const agreePct = result.agreeOfElectoratePct ?? (result.electorate ? result.agree / result.electorate * 100 : undefined);
    const links = document.createElement('div');
    links.className = 'map-result-links';
    if (result.area !== '全國') {
        const local = agreePct === undefined ? '' : `同意票佔當地投票權人 ${agreePct.toFixed(2)}%。`;
        card.append(text('p', local + '通過門檻依全國票數判定。'));
        links.append(link('全國開票 ↗', referendumViewUrl('全國')));
    }
    else if (agreePct !== undefined) {
        const ahead = result.agree > result.disagree;
        const line = text('p', `同意票佔投票權人 ${agreePct.toFixed(2)}%（門檻 25%）・${ahead && agreePct >= 25 ? '目前同意多於不同意，且已過門檻'
            : ahead ? '目前同意較多，尚未過門檻' : result.agree === result.disagree ? (total ? '同票' : '尚無有效票') : '目前不同意較多'}`);
        line.className = 'm26-ref-threshold';
        card.append(line);
    }
    links.append(link(`中選會${result.area}開票 ↗`, referendumViewUrl(result.area)));
    card.append(links);
    return card;
}
/** Village chiefs are mostly independents: give them their own hue so the national village map is not all grey. */
const LOCAL_BASE = {
    中國國民黨: [31, 74, 191], 民主進步黨: [27, 128, 62], 台灣民眾黨: [24, 140, 140], 無黨籍及未經政黨推薦: [176, 124, 58],
};
export function localColor(race) {
    const ranked = [...(race?.candidates ?? [])].sort((a, b) => b.votes - a.votes);
    if (!ranked[0]?.votes || ranked[0].votes === ranked[1]?.votes)
        return '#d4d2c6';
    const total = ranked.reduce((sum, candidate) => sum + candidate.votes, 0);
    const margin = ranked.length === 1 ? 1 : (ranked[0].votes - ranked[1].votes) / total;
    const [r, g, b] = LOCAL_BASE[ranked[0].party] ?? [110, 114, 122];
    return `rgba(${r}, ${g}, ${b}, ${Math.min(1, 0.3 + margin * 1.4).toFixed(2)})`;
}
/** Roster ids spell characters outside Big5 as @<hex>@; map names use the real character. */
const placeKey = (text) => text.replace(/@([0-9A-F]{4,6})@/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16))).replace(/台/g, '臺');
const LIVE_POLL_MS = 15_000;
// Load the board module through the page's own (content-versioned) URL so it is one shared module instance.
function loadBoard() {
    const tag = document.querySelector('script[src*="assets/live-board.js"]');
    return import(__rewriteRelativeImportExtension(tag?.src ?? './live-board.js'));
}
function makeLiveRace(board, race, snapshot, compact, official, officialUrl, seats, unknown, book) {
    const details = document.createElement('details');
    details.className = 'm26-race';
    details.dataset.race = race.id;
    const summary = board.summarizeRace(snapshot ?? { contests: [], latest: [], samples: [] }, { id: race.id, city: race.t, choices: race.c, n: race.n }, official);
    const head = document.createElement('summary');
    const title = text('span', compact ? race.t.split(' ')[0] : race.t);
    title.className = 'm26-title';
    const leader = summary.rows.find(row => row.leader);
    const clock = summary.latestClock || (summary.latestAt ? board.taipeiClock(summary.latestAt) : '');
    const [first, second] = summary.rows;
    const sameBasis = second?.votes !== undefined && board.comparable(first, second);
    const top = leader ? `${leader.name} ${board.formatVotes(leader.votes)} 票` : first?.votes && sameBasis ? '首位同票' : '';
    const source = summary.sources.length
        ? `${summary.sources.length} 台回報${clock ? `・最新 ${clock}` : ''}`
        : official ? '中選會快照' : unknown ?? '尚無各台讀值';
    const mixed = !seats && first?.votes && second?.votes !== undefined && !sameBasis ? '・前兩名來源不同，不計差距' : '';
    const meta = text('small', `${top || `${race.c.length} 位候選人`}・${leader?.fromOfficial && summary.sources.length ? '中選會快照・' : ''}${source}${mixed}`);
    meta.className = top || summary.sources.length ? 'm26-meta m26-on' : 'm26-meta';
    head.append(title, meta);
    details.append(head);
    // Same race card as the live board at the top of the page.
    const scope = document.createElement('div');
    scope.className = 'lb-scope';
    const grid = document.createElement('ol');
    grid.className = 'lb-grid';
    const numbers = Object.fromEntries(race.c.flatMap(name => {
        const no = ballotNumber(race, name);
        return no === undefined ? [] : [[name, no]];
    }));
    grid.append(board.renderRaceCard({ ...summary, city: compact ? race.t.split(' ')[0] : race.t }, { numbers, official, officialUrl, seats, unknown, book }));
    scope.append(grid);
    details.append(scope);
    return details;
}
/** Draw Kinmen west of Taiwan and Matsu off Taoyuan (framed) so the national map is not dominated by sea. */
const OUTLYING_INSETS = { 金門縣: [987, -40], 連江縣: [308, 1006] };
const LEAN_BASE = {
    中國國民黨: [31, 74, 191], 民主進步黨: [27, 128, 62], 台灣民眾黨: [24, 140, 140],
};
/** Party colour with opacity growing with the lead (a 20-point lead is fully saturated). */
export function leanColor(party, margin) {
    const [r, g, b] = (party && LEAN_BASE[party]) || [176, 124, 58];
    const alpha = Math.min(1, 0.35 + Math.max(0, margin) * 3.25);
    return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(2)})`;
}
async function start() {
    // The county directory and 2026 results are independent of the national atlas.
    const atlas = await load('taiwan').catch(() => undefined);
    const directory = atlas?.version !== 1 || !atlas.counties?.length || !atlas.national || !atlas.races;
    const state = directory ? {
        version: 1, national: { id: '', name: '全臺' }, races: {},
        counties: COUNCIL_CITIES.map(([name, id]) => ({ name, id })),
    } : atlas;
    if (directory)
        ui('map-unavailable').hidden = false;
    let selection = readSelection();
    let renderId = 0;
    let lastScope = '';
    let currentDepth = 0;
    const cache = new Map();
    const regionsOf = (parent) => {
        let request = cache.get(parent);
        if (!request) {
            request = load(parent).catch(error => {
                cache.delete(parent);
                throw error;
            });
            cache.set(parent, request);
        }
        return request;
    };
    const rosters = new Map();
    const rosterOf = (name) => {
        let request = rosters.get(name);
        if (!request) {
            request = fetch(`./roster-2026/${encodeURIComponent(name)}.json`).then(async (response) => {
                if (!response.ok)
                    throw new Error(`Roster HTTP ${response.status}`);
                return await response.json();
            }).catch(error => { rosters.delete(name); throw error; });
            rosters.set(name, request);
        }
        return request;
    };
    const board = loadBoard();
    let mayors = {};
    void board.then(live => live.mayorBook()).then(book => {
        // Map cards use ballot details only. Keep portraits on the main board.
        mayors = Object.fromEntries(Object.entries(book).map(([name, { race, no, party }]) => [name, { race, no, party }]));
        show(true);
    });
    const liveFeed = feeds.get('/live-monitor.json');
    const mediaFeed = feeds.get('/media-official.json');
    const referendumFeed = feeds.get('/cec-referendum.json');
    const cecFeeds = { mayor: feeds.get('/cec-official.json'), council: feeds.get('/cec-council.json'), local: feeds.get('/cec-local.json') };
    // Filled from the feeds before every drawing.
    let snapshot;
    let official;
    let referendum;
    let councilMeta;
    let metaFailed = false;
    let metaPending = false;
    // Runs beside the vote requests and never delays them. Each poll tries again until the file has loaded.
    const loadCouncilMeta = async () => {
        if (councilMeta || metaPending)
            return;
        metaPending = true;
        councilMeta = await fetch('/council-meta-2026.json', { signal: AbortSignal.timeout(10_000) })
            .then(reply => reply.ok ? reply.json() : undefined).catch(() => undefined);
        metaPending = false;
        const news = Boolean(councilMeta) || !metaFailed;
        metaFailed = !councilMeta;
        if (news)
            show(true);
    };
    const opened = new Map();
    // The village file is large, so it is requested only where it is shown.
    const wantLocal = () => selection.mode === 'local' || Boolean(selection.town);
    const refreshVotes = feeds.watch(() => ['/live-monitor.json', '/media-official.json', '/cec-official.json', '/cec-council.json', '/cec-referendum.json',
        ...(wantLocal() ? ['/cec-local.json'] : [])], () => show(true));
    const poll = () => {
        void loadCouncilMeta();
        return refreshVotes();
    };
    // 鄉鎮村里 mode draws villages at every level: remember each village's county and township for clicks and colours.
    const villageParent = new Map();
    const villagesIn = async (county) => (await Promise.all((await regionsOf(county.id)).map(async (town) => {
        const villages = await regionsOf(town.id);
        for (const village of villages)
            villageParent.set(village.id, { county, town });
        return villages;
    }))).flat();
    let allVillages;
    let displayed;
    let incomplete = false;
    let loadedLevels = '';
    const stage = ui('map-canvas').closest('.map-stage');
    const panel = ui('map-results');
    const crumbs = ui('map-crumbs');
    const preview = document.querySelector('.map-help span');
    const resultLink = document.querySelector('.map-help a');
    const reading = () => panel.querySelector(':focus, .lb-box:hover, .lb-dist:hover');
    const view = new MapView(ui('map-canvas'), area => {
        window.tallyTrack?.('map_click', { mode: selection.mode, level: villageParent.has(area.id) ? 'village' : ['county', 'town', 'village'][currentDepth], area: area.name });
        // With an area file missing the map shows the parent itself. Selecting it again must not replace the asked place.
        if (area.id === selection.county || area.id === selection.town)
            return;
        const parent = selection.mode === 'local' ? villageParent.get(area.id) : undefined;
        if (parent)
            change({ county: parent.county.id, town: parent.town.id, village: area.id });
        else if (currentDepth === 0)
            change({ county: area.id, town: '', village: '' });
        else if (currentDepth === 1)
            change({ town: area.id, village: '' });
        else
            change({ village: area.id });
    });
    async function render(refresh = false) {
        const request = ++renderId;
        const current = selection;
        const status = ui('map-status');
        if (!refresh) {
            status.textContent = '讀取地區資料…';
            preview.textContent = '';
            resultLink.hidden = true;
            stage.inert = panel.inert = crumbs.inert = true;
            ui('map-retry').hidden = true;
            const newCounty = displayed?.county !== current.county;
            if (newCounty)
                ui('map-town').disabled = true;
            if (newCounty || displayed?.town !== current.town)
                ui('map-village').disabled = true;
        }
        const county = state.counties.find(area => area.id === current.county);
        // Boundaries and names below the county come from separate files. Losing one must not hide the 2026 votes.
        let failed = false;
        const lost = () => { failed = true; return []; };
        const towns = county ? await regionsOf(county.id).catch(lost) : [];
        const town = towns.find(area => area.id === current.town);
        const villages = town ? await regionsOf(town.id).catch(lost) : [];
        const [nationalRoster, countyRoster, live] = await Promise.all([rosterOf('national').catch(() => undefined),
            county ? rosterOf(county.id).catch(() => undefined) : undefined, board]);
        if (request !== renderId)
            return;
        const village = villages.find(area => area.id === current.village);
        // Keep the requested place, so a retry can still reach it.
        selection = failed ? current : { mode: current.mode, county: county?.id ?? '', town: town?.id ?? '', village: village?.id ?? '' };
        const active = village ?? town ?? county ?? state.national;
        const reportFor = (region) => {
            const hasOwnResult = selection.mode === 'referendum' ? region.referendum
                : Object.keys(region.contests ?? {}).some(id => state.races[id]?.kind === selection.mode);
            return hasOwnResult || !region.reportedWith ? region : villages.find(item => item.id === region.reportedWith) ?? region;
        };
        const resultArea = reportFor(active);
        currentDepth = town ? 2 : county ? 1 : 0;
        const drawVillages = current.mode === 'local' && !town && !directory && !failed;
        if (drawVillages) {
            if (!refresh)
                status.textContent = '讀取全部村里界線…';
            if (!county)
                allVillages ??= Promise.all(state.counties.map(villagesIn)).then(lists => lists.flat()).catch(error => {
                    allVillages = undefined;
                    throw error;
                });
        }
        const localAreas = drawVillages
            ? (await (county ? villagesIn(county) : allVillages).catch(lost)).map(area => ({ ...area, point: undefined }))
            : undefined;
        if (request !== renderId)
            return;
        if (refresh && reading())
            return;
        // Headings and menus only change in a full render, so run one whenever another level has arrived.
        const sixFirst = [...state.counties].sort((a, b) => Number(b.id.startsWith('6')) - Number(a.id.startsWith('6')));
        const levels = `${failed}/${towns.length}/${villages.length}`;
        if (refresh && incomplete && levels !== loadedLevels)
            return show();
        incomplete = failed;
        loadedLevels = levels;
        const parts = localAreas?.length ? localAreas : town ? villages : county ? towns : state.counties;
        const areas = parts.length ? parts : [town ?? county];
        const scope = [county?.id, town?.id, village?.id].filter(Boolean).join('/');
        const bounds = village?.box ?? boundsOf(areas);
        snapshot = live.voteSnapshot(liveFeed.data, mediaFeed.data);
        if (liveFeed.data)
            live.useSourceNames(liveFeed.data);
        referendum = referendumFeed.data;
        const files = Object.values(cecFeeds).flatMap(feed => feed.data ?? []);
        official = files.length ? { ...files[0], races: files.flatMap(file => file.races) } : undefined;
        const reporting = reportingRaces(snapshot);
        const available = new Set(reporting);
        for (const race of official?.races ?? []) {
            if (race.stationsReported || race.candidates.some(c => c.votes > 0))
                available.add(race.raceId);
        }
        const roster = countyRoster?.races ?? [];
        const districtsOf = (area, children = []) => councilDistrictsOf([
            ...Object.keys(area.contests ?? {}), ...(area.contests ? [] : children.flatMap(child => Object.keys(child.contests ?? {})))
        ]);
        const placeOf = (area, depth) => depth === 0 ? { county: area.name }
            : depth === 1 ? { county: county.name, town: area.name, councilDistricts: districtsOf(area, area === town ? villages : []) }
                : { county: county.name, town: town.name, village: area.name, councilDistricts: districtsOf(town, villages) };
        // Mayor leads: colour each county by the leading candidate's party, darker for a wider lead.
        const leanOf = (countyName) => {
            const race = nationalRoster?.races.find(item => /^2026-C[12]-/.test(item.id) && item.id.endsWith(`-${countyName}`));
            if (!race || !available.has(race.id))
                return undefined;
            const cec = official?.races.find(item => item.raceId === race.id);
            const summary = live.summarizeRace(snapshot ?? { contests: [], latest: [], samples: [] }, { id: race.id, city: countyName, choices: race.c }, cec);
            const [first, second] = summary.rows;
            if (!first?.votes || first.votes === second?.votes)
                return undefined;
            const party = live.mayorParty(first, race.id, mayors);
            // Without a comparable second number there is a leader but no measurable lead: always the lightest tone.
            return leanColor(party, live.raceMargin(summary.rows) ?? 0);
        };
        // Council leads: across the given districts, which party holds most seats inside the current winning lines.
        const councilLeanOf = (raceIds) => {
            const districts = [];
            for (const id of raceIds) {
                const meta = councilMeta?.[id];
                if (!meta?.seats || !available.has(id))
                    continue;
                const cec = official?.races.find(item => item.raceId === id);
                const district = roster.find(item => item.id === id);
                const ballot = Object.entries(meta.candidates).sort((a, b) => a[1].no - b[1].no);
                const choices = district?.c ?? ballot.map(([name]) => name);
                const n = district ? district.n : ballot.map(([, info]) => info.no);
                const summary = live.summarizeRace(snapshot ?? { contests: [], latest: [], samples: [] }, { id, city: id, choices, n }, cec);
                districts.push({ rows: summary.rows, seats: meta.seats, candidates: meta.candidates });
            }
            const lead = councilPartyLead(districts);
            return lead && leanColor(lead.party, lead.margin);
        };
        const villageRaces = new Map();
        if (selection.mode === 'local')
            for (const race of official?.races ?? []) {
                const match = /^2026-(?:里長|村長)-(.+)$/.exec(race.raceId);
                if (match)
                    villageRaces.set(placeKey(match[1]), race);
            }
        stage.hidden = directory;
        if (!directory)
            view.setRegions(areas, area => {
                if (selection.mode === 'local') {
                    const parent = villageParent.get(area.id) ?? (town && county ? { county, town } : undefined);
                    return parent ? localColor(villageRaces.get(placeKey(parent.county.name + parent.town.name + area.name))) : '#d4d2c6';
                }
                if (selection.mode === 'referendum') {
                    // The 2026 source only reports county totals. Keep township boundaries for the 2022 archive.
                    if (currentDepth !== 0)
                        return '#b5b7af';
                    const result = referendum?.results.find(item => item.area === area.name);
                    return (result && referendumColor(result)) ?? '#b5b7af';
                }
                if (currentDepth === 0 && selection.mode === 'mayor')
                    return leanOf(area.name) ?? '#b5b7af';
                if (selection.mode === 'council' && councilMeta) {
                    const ids = currentDepth === 0
                        ? Object.keys(councilMeta).filter(id => /^2026-T[12]-/.test(id) && id.split('-')[2] === area.name)
                        : ownRaces(roster, placeOf(area, currentDepth), 'council').map(race => race.id).filter(id => /^2026-T[12]-/.test(id));
                    return councilLeanOf(ids) ?? '#b5b7af';
                }
                if (currentDepth === 0) {
                    const prefix = selection.mode === 'mayor' ? /^2026-C[12]-/ : /^2026-T[12]-/;
                    return [...reporting].some(id => prefix.test(id) && id.split('-')[2] === area.name) ? '#2f7f86' : '#b5b7af';
                }
                return ownRaces(roster, placeOf(area, currentDepth), selection.mode).some(race => reporting.has(race.id)) ? '#2f7f86' : '#b5b7af';
            }, bounds, village?.id ?? '', lastScope !== `${selection.mode === 'local'}:${scope}` || lastScope === '', currentDepth === 0 ? OUTLYING_INSETS : {}, area => villageParent.get(area.id)?.county.name ?? area.name);
        lastScope = `${selection.mode === 'local'}:${scope}`;
        const key = ui('map-key');
        const partyKey = '藍 國民黨・綠 民進黨・青 民眾黨・赭 其他或黨籍未明・灰 同票或無可比較票數';
        key.textContent = selection.mode === 'mayor' && currentDepth === 0 ? `領先者政黨，票差越大顏色越深。前兩名票數來源不同或缺讀值時不計差距，一律最淺。${partyKey}`
            : selection.mode === 'council' && councilMeta ? `應選名次內席次最多的政黨，席差越大顏色越深。${partyKey}`
                : selection.mode === 'local' && failed ? '灰色：分區界線尚未載入，不代表沒有票數。'
                    : selection.mode === 'local' ? '村里長領先者：藍 國民黨・綠 民進黨・赭 無黨籍・顏色越深差距越大・淺灰 同票或尚無資料'
                        : selection.mode === 'referendum' && county ? `2026 僅有縣市合計，未提供鄉鎮或村里票色。可查下方 2022 正式結果。`
                            : selection.mode === 'referendum' ? '綠：同意較多・紫紅：不同意較多・灰：同票或尚無有效票・顏色越深差距越大'
                                : selection.mode === 'mayor' ? '縣市長票數只有全縣市合計，不分區上色。' + (areas.some(area => ownRaces(roster, placeOf(area, currentDepth), 'mayor').length)
                                    ? `藍綠色：已有 2026 ${currentDepth === 2 ? '村里長或鄉鎮市區長' : '鄉鎮市區長'}即時畫面・灰色：尚無畫面` : '')
                                    : `藍綠色：已有 2026 ${modes[selection.mode]}即時畫面・灰色：尚無畫面`;
        if (!refresh) {
            options(ui('map-county'), sixFirst, selection.county, '全臺', directory);
            options(ui('map-town'), towns, town?.id ?? '', !county ? '先選縣市' : towns.length ? '全縣市' : '暫時無法讀取');
            options(ui('map-village'), villages, village?.id ?? '', !town ? '先選鄉鎮' : villages.length ? '全鄉鎮市區' : '暫時無法讀取');
            const title = [county?.name, town?.name, village?.name].filter(Boolean).join(' › ') || '全臺';
            ui('map-region').textContent = selection.mode === 'referendum' && county ? `${county.name}合計` : title;
            ui('map-page').textContent = modes[selection.mode];
            const destination = selection.mode === 'referendum' && county ? county.name + '合計' : village?.name ?? town?.name ?? county?.name ?? '全臺';
            resultLink.textContent = `${destination}結果 ↓`;
            displayed = selection;
            crumbs.replaceChildren();
            const levels = [
                { label: '全臺', county: '', town: '', village: '' },
                ...(county ? [{ label: county.name, county: county.id, town: '', village: '' }] : []),
                ...(town ? [{ label: town.name, county: county.id, town: town.id, village: '' }] : []),
                ...(village ? [{ label: village.name, county: county.id, town: town.id, village: village.id }] : []),
            ];
            for (const [index, { label, ...params }] of levels.entries()) {
                if (index)
                    crumbs.append(text('span', ' › '));
                if (index === levels.length - 1)
                    crumbs.append(text('strong', label));
                else {
                    const button = text('button', label);
                    button.type = 'button';
                    button.addEventListener('click', () => change(params));
                    crumbs.append(button);
                }
            }
        }
        stage.inert = panel.inert = crumbs.inert = false;
        const openBoxes = live.openBoxes(panel);
        for (const element of panel.querySelectorAll('details[data-race]'))
            opened.set(element.dataset.race, element.open);
        const archiveOpen = panel.querySelector('details.m26-archive')?.open ?? false;
        panel.replaceChildren();
        const place = village ? placeOf(village, 2) : town ? placeOf(town, 1) : county ? { county: county.name } : {};
        const sourceRoster = selection.mode === 'referendum' || !county ? nationalRoster : countyRoster;
        const races = racesFor(sourceRoster?.races ?? [], place, selection.mode);
        const missingRoster = !sourceRoster && selection.mode !== 'referendum';
        const live2026 = document.createElement('div');
        live2026.className = 'm26';
        const referendumResult = selection.mode === 'referendum' ? referendum?.results.find(item => item.area === (county?.name ?? '全國')) : undefined;
        const reportingCount = referendumResult ? 1 : races.filter(race => available.has(race.id)).length;
        // Until every file for this mode has arrived, "0 races" would present a missing answer as a count.
        const cecFeed = cecFeeds[selection.mode];
        const absent = (selection.mode === 'referendum' ? [referendumFeed] : selection.mode === 'local' ? [cecFeed]
            : [liveFeed, cecFeed, ...(selection.mode === 'mayor' && mediaFeed.state !== 'missing' ? [mediaFeed] : [])]).filter(feed => !feed.data);
        const absence = absent.some(feed => feed.state === 'waiting') ? '讀取中' : '暫時無法取得';
        const unknown = absent.length ? absence : undefined;
        const tally = !absent.length ? `${reportingCount} 場已有開票資料` : reportingCount ? `目前取得 ${reportingCount} 場開票資料，部分來源${absence}` : `開票資料${absence}，場數尚未確定`;
        const lead = text('p', referendumResult ? `2026 公投・中選會開票${county ? `・僅列${county.name}合計` : '・點選縣市看各地結果'}${referendumResult.updatedAt ? `・更新 ${live.taipeiClock(referendumResult.updatedAt)}` : ''}`
            : races.length
                ? `2026 ${modes[selection.mode]}・${races.length} 場選舉，${tally}。`
                : missingRoster ? directory ? '2026 名冊暫時無法取得。' : '2026 名冊暫時無法取得，仍可查閱下方 2022 正式結果。'
                    : selection.mode === 'council' && !county ? '選擇縣市，查看各議員選舉區的 2026 開票畫面。'
                        : selection.mode === 'local' && !county ? '選擇縣市、鄉鎮市區與村里，查看村里長、鄉鎮市長與代表的中選會開票。'
                            : selection.mode === 'referendum' ? '公投開票畫面尚未納入。' : '名冊中沒有這個地區的 2026 選舉。');
        lead.className = 'm26-lead';
        if (selection.mode === 'council' && metaFailed)
            lead.append('應選席次暫時無法取得，先不標示應選名次與政黨色。');
        if (selection.mode === 'council' && county && councilMeta)
            lead.append('金線標出目前排名在應選席次內的人選。');
        resultLink.hidden = false;
        preview.textContent = county && races.length && !referendumResult
            ? absent.length && !reportingCount ? `開票資料${absence}` : `${reportingCount} / ${races.length} 場有開票資料`
            : referendumResult ? `${referendumResult.area}已送 ${number.format(referendumResult.stationsReported)} / ${number.format(referendumResult.stationsTotal)} 所`
                : directory ? '使用上方選單查票。' : '點地圖查票，也可用上方選單。';
        live2026.append(lead);
        if (missingRoster) {
            const retry = text('button', '重試 2026 名冊');
            retry.type = 'button';
            retry.className = 'map-roster-retry';
            retry.addEventListener('click', () => {
                ui('map-region').focus({ preventScroll: true });
                show();
            });
            live2026.append(retry);
        }
        const say = (note) => { if (note)
            live2026.append(text('p', note)); };
        if (selection.mode !== 'referendum' && live.feedTrouble(liveFeed))
            say(liveFeed.data
                ? `各台畫面${liveFeed.late ? '尚未回應' : '更新失敗'}，保留 ${live.taipeiClock(liveFeed.data.generatedAt)} 的讀值。`
                : `${liveFeed.late ? '各台畫面尚未回應' : '尚未取得各台畫面'}，${selection.mode === 'mayor' && mediaFeed.data?.readings.length ? `目前先列媒體 API ${live.taipeiClock(mediaFeed.data.generatedAt)} 讀值，` : ''}稍後自動重試。`);
        if (selection.mode === 'mayor') {
            const note = live.feedNote('媒體 API', mediaFeed, '讀值', true);
            say(note && `${note}。`);
        }
        if (cecFeed && live.feedTrouble(cecFeed))
            say(`中選會${modes[selection.mode]}資料${cecFeed.late ? '尚未回應' : '暫時無法讀取'}，稍後自動重試。` +
                (cecFeed.data ? `保留 ${live.taipeiClock(cecFeed.data.generatedAt)} 的快照。` : ''));
        if (selection.mode === 'referendum' && live.feedTrouble(referendumFeed)) {
            say(`公投快照${referendumFeed.late ? '尚未回應' : '更新失敗'}，稍後自動重試。` + (referendum ? `保留 ${live.taipeiClock(referendum.generatedAt)} 的快照。` : ''));
        }
        if (referendumResult)
            live2026.append(makeReferendum2026(referendumResult, referendum?.question));
        for (const [index, race] of (referendumResult ? [] : races).entries()) {
            const card = makeLiveRace(live, race, snapshot, !county && selection.mode === 'mayor', official?.races.find(item => item.raceId === race.id), councilMeta?.[race.id]?.url, councilMeta?.[race.id]?.seats, unknown, /^2026-C[12]-/.test(race.id) ? mayors : undefined);
            card.open = opened.get(race.id) ?? (index === 0 && Boolean(county));
            live2026.append(card);
        }
        if (selection.mode === 'referendum' && races.length && !reportingCount)
            live2026.append(text('p', referendumFeed.data ? '目前沒有中選會公投票數。' : live.feedTrouble(referendumFeed) ? '中選會公投票數暫時無法取得。' : '中選會公投票數讀取中。'));
        panel.append(live2026);
        if (!county) {
            const shortcuts = document.createElement('div');
            shortcuts.className = 'map-shortcuts';
            for (const area of sixFirst) {
                const button = text('button', area.name);
                button.type = 'button';
                button.addEventListener('click', () => change({ county: area.id, town: '', village: '' }));
                shortcuts.append(button);
            }
            panel.append(shortcuts);
        }
        const archive = document.createElement('details');
        archive.className = 'm26-archive';
        archive.open = archiveOpen || missingRoster;
        archive.append(text('summary', '2022 上屆正式結果'));
        if (directory && !(selection.mode === 'referendum' && resultArea.referendum)) {
            archive.append(text('p', '上屆資料需要全臺底圖檔，請重新載入地圖。'));
        }
        else if (selection.mode === 'referendum') {
            archive.append(resultArea.referendum ? makeReferendum(resultArea.referendum) : text('p', '中選會資料中沒有這個地區的公投票數。'));
        }
        else if (!county) {
            archive.append(text('p', `點選縣市，查看 2022 ${modes[selection.mode]}正式得票。`));
        }
        else {
            const results = Object.entries(resultArea.contests ?? {}).filter(([id]) => state.races[id]?.kind === selection.mode);
            for (const [index, [id, votes]] of results.entries()) {
                const card = makeContest(state.races[id], votes, !town);
                card.open = index === 0;
                archive.append(card);
            }
            if (!results.length)
                archive.append(text('p', '中選會資料中沒有這個地區的正式得票。'));
        }
        panel.append(archive);
        live.reopenBoxes(panel, openBoxes);
        ui('map-retry').hidden = !failed;
        status.textContent = failed ? `${county ? '分區' : '村里'}地圖與名單暫時無法讀取，以下列${town?.name ?? county?.name ?? '全臺'}層級的資料。`
            : resultArea.combined ? `中選會合併公布 ${resultArea.name} 的票數，以下為合計。`
                : !directory && active !== state.national && !active.shape ? '此歷史地區的票數可查，現行底圖沒有相符界線。' : '';
        for (const anchor of document.querySelectorAll('[data-map-mode]')) {
            const mode = anchor.dataset.mapMode;
            anchor.href = selectedUrl({ ...selection, mode }).href;
            if (mode === selection.mode)
                anchor.setAttribute('aria-current', 'page');
            else
                anchor.removeAttribute('aria-current');
        }
    }
    function show(refresh = false) {
        // A poll may finish during navigation. Let the pending render use the fresh data.
        const retry = ui('map-retry');
        if (refresh && (retry === document.activeElement || (stage.inert && retry.hidden) || reading()))
            return;
        if (stage.inert)
            refresh = false;
        const update = render(refresh);
        const request = renderId;
        void update.catch(() => {
            if (request !== renderId)
                return;
            ui('map-status').textContent = '地區資料暫時無法讀取，請重新載入或選其他地區。';
            panel.replaceChildren();
            preview.textContent = '地區資料暫時無法讀取';
            resultLink.hidden = true;
            ui('map-retry').hidden = false;
        });
    }
    function change(update) {
        selection = { ...selection, ...update };
        // Preserve the current scroll position during drill-down.
        const url = selectedUrl(selection);
        url.hash = location.hash;
        history.pushState(null, '', url);
        show();
        // Views that need the township/village CEC file fetch it now instead of on the next poll.
        if (update.mode === 'local' || update.town)
            void poll();
    }
    for (const anchor of document.querySelectorAll('[data-map-mode]')) {
        anchor.addEventListener('click', event => {
            if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
                return;
            event.preventDefault();
            change({ mode: anchor.dataset.mapMode });
        });
    }
    const controls = ['map-county', 'map-town', 'map-village'];
    for (const [index, name] of controls.entries())
        ui(name).addEventListener('change', event => {
            const { value } = event.currentTarget;
            if (index === 0)
                change({ county: value, town: '', village: '' });
            else if (index === 1)
                change({ town: value, village: '' });
            else
                change({ village: value });
        });
    ui('map-zoom-in').addEventListener('click', () => view.zoom(1.35));
    ui('map-zoom-out').addEventListener('click', () => view.zoom(1 / 1.35));
    ui('map-reset').addEventListener('click', () => view.fit());
    // The section title goes back to the whole of Taiwan (keeping the election type).
    document.querySelector('[data-map-home]')?.addEventListener('click', event => {
        const click = event;
        if (click.altKey || click.ctrlKey || click.metaKey || click.shiftKey)
            return;
        event.preventDefault();
        if (selection.county || selection.town || selection.village)
            change({ county: '', town: '', village: '' });
        else
            view.fit();
        document.getElementById('election-map')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
    });
    window.addEventListener('popstate', () => {
        selection = readSelection();
        show();
        if (selection.mode === 'local' || selection.town)
            void poll();
    });
    show();
    void poll();
    setInterval(() => { if (!document.hidden)
        void poll(); }, LIVE_POLL_MS);
    document.addEventListener('visibilitychange', () => { if (!document.hidden)
        void poll(); });
}
for (const id of ['map-retry', 'map-atlas-retry'])
    ui(id).addEventListener('click', () => location.reload());
void start().catch(() => {
    ui('map-status').textContent = '地圖暫時無法載入，請重新載入或稍後再試。';
    ui('map-retry').hidden = false;
    ui('map-county').replaceChildren(new Option('無法讀取'));
    ui('map-canvas').closest('.map-figure').hidden = true;
});
