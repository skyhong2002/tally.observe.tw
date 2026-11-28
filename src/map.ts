import { boundsOf, MapView } from './map-view.ts';
import type { MapArea } from './map-view.ts';

const modes = { mayor: '縣市長', council: '議員', referendum: '公投' } as const;
type Mode = keyof typeof modes;
type Vote = [number, number, boolean];
type Result = [number, number, number, number];
type Region = MapArea & { referendum?: Result; contests?: Record<string, Vote[]>; combined?: boolean; reportedWith?: string };
type Contest = { title: string; kind: 'mayor' | 'council'; date: string; district: string; source: string; seats: number; candidates: Record<number, [string, string]> };
type Atlas = { version: 1; national: Region; counties: Region[]; races: Record<string, Contest> };
type Selection = { mode: Mode; county: string; town: string; village: string };

const ui = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
function text<K extends keyof HTMLElementTagNameMap>(tag: K, content: string) {
  const element = document.createElement(tag);
  element.textContent = content;
  return element;
}
const number = new Intl.NumberFormat('zh-TW');
const percentage = new Intl.NumberFormat('zh-TW', { style: 'percent', maximumFractionDigits: 2 });
const referendumSource = 'https://web.cec.gov.tw/referendum/article/37719';
const formatPercent = (numerator: number, denominator: number) => denominator ? percentage.format(numerator / denominator) : '—';

function link(label: string, href: string) {
  const anchor = text('a', label);
  anchor.href = href;
  return anchor;
}

async function load<T>(name: string): Promise<T> {
  const response = await fetch(`./map/${encodeURIComponent(name)}.json`);
  if (!response.ok) throw new Error(`Map data HTTP ${response.status}`);
  return await response.json() as T;
}

function readSelection(): Selection {
  const params = new URL(location.href).searchParams;
  const mode = params.get('map');
  return {
    mode: mode && Object.hasOwn(modes, mode) ? mode as Mode : 'mayor',
    county: params.get('county') ?? '', town: params.get('town') ?? '', village: params.get('village') ?? '',
  };
}

function selectedUrl(selection: Selection) {
  const url = new URL(location.href);
  url.hash = 'election-map';
  for (const [key, value] of Object.entries({ map: selection.mode, county: selection.county, town: selection.town, village: selection.village })) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  return url;
}

function options(select: HTMLSelectElement, regions: Region[], selected: string, placeholder: string) {
  const choices = regions.map(region => new Option(region.name + (region.combined ? '（合併開票）' : region.shape ? '' : '（歷史資料）'), region.id));
  select.replaceChildren(new Option(placeholder, ''), ...choices);
  select.value = selected;
  select.disabled = !regions.length;
}

function makeContest(contest: Contest, votes: Vote[], atCounty: boolean) {
  const details = document.createElement('details');
  const summary = text('summary', contest.title + (contest.kind === 'council' ? `・${contest.seats} 席` : ''));
  details.append(summary);
  const table = document.createElement('table');
  table.className = 'map-votes';
  const total = votes.reduce((sum, [, count]) => sum + count, 0);
  const header = table.createTHead().insertRow();
  for (const name of ['候選人', '得票', '得票率']) header.append(text('th', name));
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
  for (const key of ['candidate', 'source', 'metric']) url.searchParams.delete(key);
  url.hash = 'curve';
  const chartLink = link('查全選區的開票曲線 ↗', url.href);
  const references = document.createElement('div');
  references.className = 'map-result-links';
  references.append(chartLink, link('中選會結果 ↗', contest.source));
  details.append(text('p', contest.date + '・官方正式得票'), table, references);
  return details;
}

function makeReferendum(result: Result) {
  const [yes, no, invalid, electorate] = result;
  const card = document.createElement('div');
  const tally = document.createElement('dl');
  tally.className = 'map-referendum';
  for (const [label, count] of [['同意', yes], ['不同意', no]] as const) {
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
  card.append(text('h3', '18 歲公民權修憲複決・第 1 案'), text('p', '2022-11-26・全國結果未通過'),
    tally, share, text('p', `當區投票率 ${formatPercent(yes + no + invalid, electorate)}・無效票 ${number.format(invalid)}`),
    link('中選會投票公告 ↗', referendumSource));
  return card;
}

async function start() {
  const state = await load<Atlas>('taiwan');
  if (state.version !== 1) throw new Error('Unsupported map data');
  let selection = readSelection();
  let renderId = 0;
  let lastScope = '';
  let currentDepth = 0;
  const cache = new Map<string, Promise<Region[]>>();
  const regionsOf = (parent: string) => {
    let request = cache.get(parent);
    if (!request) {
      request = load<Region[]>(parent).catch(error => {
        cache.delete(parent);
        throw error;
      });
      cache.set(parent, request);
    }
    return request;
  };
  const view = new MapView(ui<HTMLCanvasElement>('map-canvas'), area => {
    if (currentDepth === 0) change({ county: area.id, town: '', village: '' });
    else if (currentDepth === 1) change({ town: area.id, village: '' });
    else change({ village: area.id });
  });

  async function render() {
    const request = ++renderId;
    const current = selection;
    const status = ui('map-status');
    status.textContent = '讀取地區資料…';
    const county = state.counties.find(area => area.id === current.county);
    const towns = county ? await regionsOf(county.id) : [];
    const town = towns.find(area => area.id === current.town);
    const villages = town ? await regionsOf(town.id) : [];
    if (request !== renderId) return;
    const village = villages.find(area => area.id === current.village);
    selection = { mode: current.mode, county: county?.id ?? '', town: town?.id ?? '', village: village?.id ?? '' };
    const active = village ?? town ?? county ?? state.national;
    const reportFor = (region: Region) => {
      const hasOwnResult = selection.mode === 'referendum' ? region.referendum
        : Object.keys(region.contests ?? {}).some(id => state.races[id].kind === selection.mode);
      return hasOwnResult || !region.reportedWith ? region : villages.find(item => item.id === region.reportedWith) ?? region;
    };
    const resultArea = reportFor(active);
    const areas = town ? villages : county ? towns : state.counties;
    currentDepth = town ? 2 : county ? 1 : 0;
    const scope = [county?.id, town?.id, village?.id].filter(Boolean).join('/');
    const bounds = village?.box ?? boundsOf(areas);
    view.setRegions(areas, area => {
      const region = reportFor(area as Region);
      if (selection.mode === 'referendum') {
        if (!region.referendum) return '#b5b7af';
        const [yes, no] = region.referendum;
        return yes > no ? '#7fae9d' : no > yes ? '#ba929a' : '#bab7a7';
      }
      const available = Object.keys(region.contests ?? {}).some(id => state.races[id].kind === selection.mode);
      return available ? '#7f9da2' : '#b5b7af';
    }, bounds, village?.id ?? '', lastScope !== scope || lastScope === '');
    lastScope = scope;
    options(ui('map-county'), state.counties, selection.county, '全臺');
    options(ui('map-town'), towns, selection.town, '全縣市');
    options(ui('map-village'), villages, selection.village, '全鄉鎮市區');
    const title = [county?.name, town?.name, village?.name].filter(Boolean).join(' › ') || '全臺';
    ui('map-region').textContent = title;
    ui('map-page').textContent = modes[selection.mode];
    ui('map-key').textContent = selection.mode === 'referendum'
      ? '綠色同意票較多・紫色不同意票較多・灰色票數相同或缺資料'
      : '藍綠色有當區正式票數・灰色缺資料';
    const crumbs = ui('map-crumbs');
    crumbs.replaceChildren();
    const levels = [
      { label: '全臺', county: '', town: '', village: '' },
      ...(county ? [{ label: county.name, county: county.id, town: '', village: '' }] : []),
      ...(town ? [{ label: town.name, county: county!.id, town: town.id, village: '' }] : []),
      ...(village ? [{ label: village.name, county: county!.id, town: town!.id, village: village.id }] : []),
    ];
    for (const [index, { label, ...params }] of levels.entries()) {
      if (index) crumbs.append(text('span', ' › '));
      if (index === levels.length - 1) crumbs.append(text('strong', label));
      else {
        const button = text('button', label);
        button.type = 'button';
        button.addEventListener('click', () => change(params));
        crumbs.append(button);
      }
    }

    const panel = ui('map-results');
    panel.replaceChildren();
    if (selection.mode === 'referendum') {
      panel.append(resultArea.referendum ? makeReferendum(resultArea.referendum) : text('p', '中選會資料中沒有這個地區的公投票數。'));
    } else if (!county) {
      panel.append(text('p', `點選縣市，查看${modes[selection.mode]}正式得票與開票畫面。`));
      const shortcuts = document.createElement('div');
      shortcuts.className = 'map-shortcuts';
      for (const area of state.counties) {
        const button = text('button', area.name);
        button.type = 'button';
        button.addEventListener('click', () => change({ county: area.id, town: '', village: '' }));
        shortcuts.append(button);
      }
      panel.append(shortcuts);
    } else {
      const results = Object.entries(resultArea.contests ?? {}).filter(([id]) => state.races[id].kind === selection.mode);
      for (const [index, [id, votes]] of results.entries()) {
        const card = makeContest(state.races[id], votes, !town);
        card.open = index === 0;
        panel.append(card);
      }
      if (!results.length) panel.append(text('p', '中選會資料中沒有這個地區的正式得票。'));
    }
    status.textContent = resultArea.combined ? `中選會合併公布 ${resultArea.name} 的票數，以下為合計。`
      : active !== state.national && !active.shape ? '此歷史地區的票數可查，現行底圖沒有相符界線。' : '';
    for (const anchor of document.querySelectorAll<HTMLAnchorElement>('[data-map-mode]')) {
      const mode = anchor.dataset.mapMode as Mode;
      anchor.href = selectedUrl({ ...selection, mode }).href;
      if (mode === selection.mode) anchor.setAttribute('aria-current', 'page');
      else anchor.removeAttribute('aria-current');
    }
  }

  function show() {
    const update = render();
    const request = renderId;
    void update.catch(() => {
      if (request === renderId) ui('map-status').textContent = '地區資料暫時無法讀取，再選一次地區可重試。';
    });
  }
  function change(update: Partial<Selection>) {
    selection = { ...selection, ...update };
    // Preserve the current scroll position during drill-down.
    const url = selectedUrl(selection);
    url.hash = location.hash;
    history.pushState(null, '', url);
    show();
  }

  for (const anchor of document.querySelectorAll<HTMLAnchorElement>('[data-map-mode]')) {
    anchor.addEventListener('click', event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      change({ mode: anchor.dataset.mapMode as Mode });
    });
  }
  const controls = ['map-county', 'map-town', 'map-village'];
  for (const [index, name] of controls.entries()) ui<HTMLSelectElement>(name).addEventListener('change', event => {
    const { value } = event.currentTarget as HTMLSelectElement;
    if (index === 0) change({ county: value, town: '', village: '' });
    else if (index === 1) change({ town: value, village: '' });
    else change({ village: value });
  });
  ui('map-zoom-in').addEventListener('click', () => view.zoom(1.35));
  ui('map-zoom-out').addEventListener('click', () => view.zoom(1 / 1.35));
  ui('map-reset').addEventListener('click', () => view.fit());
  window.addEventListener('popstate', () => { selection = readSelection(); show(); });
  show();
}
void start().catch(() => { ui('map-status').textContent = '地圖暫時無法載入，重新整理後可再試。'; });
