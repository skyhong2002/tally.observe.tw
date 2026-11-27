import { chartPoints, completeTotal, make2020, make2022, make2026, rehearsalProgress, taipeiTime } from './observatory.ts';
import type { ChartMetric, Contest, ContestCatalog, ContestKind, Edition, Official2020, PresidentArchive, Reading, Year } from './observatory.ts';
import type { LiveSnapshot } from './live-monitor.ts';

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const tabs = [...document.querySelectorAll<HTMLButtonElement>('[data-year]')];
const kind = get<HTMLSelectElement>('kind');
const county = get<HTMLSelectElement>('county');
const featured = get<HTMLSelectElement>('featured-source');
const contestInput = get<HTMLSelectElement>('contest');
const choice = get<HTMLSelectElement>('choice');
const metric = get<HTMLSelectElement>('metric');
const time = get<HTMLInputElement>('time');
const play = get<HTMLButtonElement>('play');
const dateFormat = new Intl.NumberFormat('zh-TW');
const compact = new Intl.NumberFormat('zh-TW', { notation: 'compact' });
const percent = new Intl.NumberFormat('zh-TW', { style: 'percent', maximumFractionDigits: 2 });
const editions = new Map<Year, Edition>();
const failed = new Set<Year>();
const params = new URLSearchParams(location.search);
const requestedYear = params.get('year') ?? /^\/replay-(2020|2022)/.exec(location.pathname)?.[1];
let yearLocked = requestedYear === '2020' || requestedYear === '2022' || requestedYear === '2026';
let year: Year = yearLocked ? requestedYear as Year : '2020';
let sourcePreference = params.get('source') ?? '';
let countyPreference = params.get('county');
let kindPreference = params.get('kind') ?? '';
let contestPreference = params.get('contest') ?? '';
if (requestedYear === '2022' && contestPreference === 'taipei-mayor') contestPreference = '2022-C1-63_000';
let timer: number | undefined;
let selection = '';
let latest = true;
let rehearsalStarted = false;
const hiddenSeries = new Set<string>();

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, name?: string) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (name) node.className = name;
  return node;
}
function external(url: string, label: string) {
  const anchor = element('a', label);
  anchor.href = url;
  anchor.target = '_blank';
  anchor.rel = 'noopener';
  return anchor;
}
function options(select: HTMLSelectElement, next: [string, string][]) {
  if (select.options.length === next.length && next.every(([value, label], i) => select.options[i].value === value && select.options[i].text === label)) return;
  const current = select.value;
  select.replaceChildren(...next.map(([value, label]) => new Option(label, value)));
  if (next.some(([value]) => value === current)) select.value = current;
}
const number = (value: number | undefined) => value === undefined ? '—' : dateFormat.format(value);

type Region = { name: string; point: [number, number]; box: [number, number, number, number]; shape: string };
const quickRegions = ['臺北市', '新北市', '桃園市', '臺中市', '臺南市', '高雄市'];
const regionsCanvas = get<HTMLCanvasElement>('region-map');
const candidateColors = ['#b94451', '#345f92', '#307965', '#795486', '#876627', '#477786'];
let regions: Region[] = [];
let regionPaths: { name: string; path: Path2D }[] = [];
const normalize = (value: string) => value.replaceAll('台', '臺');
const countyOf = (contest: Contest) => normalize(contest.county ?? /^(?:立委・)?(.{2}[縣市])/.exec(normalize(contest.label))?.[1] ?? '');
const kindOf = (contest: Contest): ContestKind => contest.kind ?? (/公投/.test(contest.label) ? '公投'
  : /[縣市]議員/.test(contest.label) ? '縣市議員' : /[村里]長/.test(contest.label) ? '村里長'
    : (/^[^-]+-市長-/.test(contest.id) || /[鄉鎮區]長|代表/.test(contest.label)) ? '鄉鎮市區' : '縣市首長');

function setRegionPaths() {
  const islands = ['金門縣', '澎湖縣', '連江縣'];
  regionPaths = regions.map(region => {
    const inset = islands.indexOf(region.name);
    const [left, top, right, bottom] = region.box;
    const scale = inset < 0 ? .072 : Math.min(.27, 40 / Math.max(right - left, bottom - top));
    const offsetX = inset < 0 ? 120 : 52 - region.point[0] * scale;
    const offsetY = inset < 0 ? 101 : 54 + inset * 82 - region.point[1] * scale;
    const path = new Path2D();
    path.addPath(new Path2D(region.shape), new DOMMatrix([scale, 0, 0, scale, offsetX, offsetY]));
    return { name: region.name, path };
  });
}

function regionPicker(edition: Edition | undefined, contest: Contest | undefined) {
  const active = county.value || (contest ? countyOf(contest) : '');
  get('map-selection').textContent = active || '全臺';
  const available = new Set(edition?.contests.map(countyOf));
  const root = get('quick-counties');
  const signature = quickRegions.map(name => `${name}/${available.has(name)}/${active === name}`).join('|');
  if (root.dataset.selection !== signature) {
    root.dataset.selection = signature;
    root.replaceChildren(...quickRegions.map(name => {
      const button = element('button', name);
      button.type = 'button';
      button.disabled = !available.has(name);
      button.setAttribute('aria-pressed', String(name === active));
      button.addEventListener('click', () => selectRegion(name));
      return button;
    }));
  }
  const ctx = regionsCanvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, regionsCanvas.width, regionsCanvas.height);
  ctx.setLineDash([3, 3]);
  for (const y of [22, 104, 186]) {
    ctx.strokeStyle = '#c7bdb7';
    ctx.strokeRect(19, y, 67, 67);
  }
  ctx.setLineDash([]);
  for (const { name, path } of regionPaths) {
    ctx.fillStyle = name === active ? '#b32837' : available.has(name) ? '#cdb3b2' : '#ddd8d3';
    ctx.strokeStyle = '#fffdf8';
    ctx.lineWidth = 1.1;
    ctx.fill(path);
    ctx.stroke(path);
  }
  ctx.fillStyle = '#60525b';
  ctx.font = '12px system-ui';
  ['金門', '澎湖', '馬祖'].forEach((label, i) => ctx.fillText(label, 40, 83 + 82 * i));
}

function selectRegion(name: string) {
  const edition = editions.get(year);
  if (!edition) return;
  const grouped = edition.contests.filter(contest => countyOf(contest) === name);
  const next = grouped.find(contest => kindOf(contest) === kind.value) ?? grouped[0];
  if (!next) return;
  kind.value = kindOf(next);
  county.value = name;
  changeContest(kindOf(next), name, next.id);
  get('board').scrollIntoView({ block: 'start' });
}
regionsCanvas.addEventListener('click', event => {
  const ctx = regionsCanvas.getContext('2d');
  if (!ctx) return;
  const bounds = regionsCanvas.getBoundingClientRect();
  const x = (event.clientX - bounds.x) * regionsCanvas.width / bounds.width;
  const y = (event.clientY - bounds.y) * regionsCanvas.height / bounds.height;
  const matched = regionPaths.find(({ path }) => ctx.isPointInPath(path, x, y));
  if (matched) selectRegion(matched.name);
});

function orderedReadings(readings: Reading[], first?: string) {
  return [...readings].sort((a, b) => Number(b.source === first) - Number(a.source === first) || a.source.localeCompare(b.source));
}

function scoreboard(edition: Edition | undefined, contest: Contest | undefined, readings: Reading[]) {
  const root = get('scoreboard');
  const officialVotes = contest?.official?.votes;
  const sources = orderedReadings(readings);
  const byId = new Map(sources.map(reading => [reading.source, reading]));
  const labels = new Map(sources.map(reading => [reading.source, edition?.sourceNames[reading.source] ?? reading.source]));
  for (const source of contest?.latest !== undefined ? edition?.sources ?? [] : []) {
    if (!labels.has(source.id)) labels.set(source.id, source.name);
  }
  options(featured, [...labels]);
  featured.value = labels.has(sourcePreference) ? sourcePreference : byId.has('tvbs') ? 'tvbs'
    : sources[0]?.source ?? labels.keys().next().value ?? '';
  featured.disabled = labels.size < 2;
  const reading = byId.get(featured.value);
  const values = reading?.votes ?? (contest?.latest === undefined ? officialVotes : undefined);
  const names = contest?.choices ?? [];
  const total = reading && contest ? completeTotal(reading, names) : values && Object.values(values).reduce((sum, votes) => sum + votes, 0);
  const timeLabel = edition?.year === '2022' && reading ? reading.screenClock ? '畫面鐘' : '影片對齊時間' : edition?.timeLabel;
  const caption = reading
    ? `${edition?.sourceNames[reading.source] ?? reading.source}・${timeLabel} ${reading.time}${edition?.year === '2020' ? '' : '・畫面辨識待複核'}`
    : values ? '中選會正式結果'
      : labels.has(featured.value) ? `${labels.get(featured.value)}・此選區與時段尚無可用票數` : '目前尚無來源報票';
  const tiles = (values && !reading ? [...names].sort((a, b) => values[b] - values[a]).slice(0, 6) : names).map(name => {
    const value = values && Object.hasOwn(values, name) ? values[name] : undefined;
    const ratio = total && value !== undefined ? value / total : undefined;
    const tile = element('article', undefined, 'score-tile');
    tile.style.setProperty('--candidate', candidateColors[names.indexOf(name) % candidateColors.length]);
    const bar = element('progress');
    bar.max = 1;
    bar.value = ratio ?? 0;
    bar.hidden = ratio === undefined;
    bar.setAttribute('aria-label', `${name}得票率`);
    tile.append(element('p', name, 'score-label'), element('strong', number(value), 'score-total'),
      bar, element('span', ratio !== undefined ? percent.format(ratio) : value === undefined ? '等候報票' : '票', 'score-share'));
    return tile;
  });
  if (!tiles.length) {
    root.replaceChildren(element('p', caption, 'empty-state'));
    return;
  }
  const grid = element('div', undefined, 'score-grid');
  grid.append(...tiles);
  root.replaceChildren(grid, element('p', caption, 'score-caption'));
}

const stationLogos = new Set(['cec', 'ctinews', 'cts', 'ctv', 'ebc-news', 'era', 'nexttv', 'setn', 'ttv', 'tvbs']);
function sourceLabel(id: string, label: string) {
  const root = element('span', undefined, 'source-label');
  const key = id.startsWith('cec') ? 'cec' : id === 'ebc' ? 'ebc-news' : id;
  if (stationLogos.has(key)) {
    const graphic = element('img');
    graphic.src = `/logos/${key}.png`;
    graphic.alt = '';
    graphic.loading = 'lazy';
    root.append(graphic);
  }
  root.append(label);
  return root;
}

function reportTable(edition: Edition, contest: Contest, readings: Reading[], followLatest: boolean) {
  const root = get('votes');
  const coverage = get('coverage');
  const monitoring = contest.latest !== undefined ? edition.sources ?? [] : [];
  const bySource = new Map(readings.map(reading => [reading.source, reading]));
  const statusBySource = new Map(monitoring.map(source => [source.id, source]));
  const rows = [...new Set([...orderedReadings(readings, featured.value).map(reading => reading.source),
    ...statusBySource.keys()])];
  coverage.textContent = monitoring.length ? `${bySource.size}／${rows.length} 個來源有票數` : `${bySource.size} 個來源`;
  const reportKey = JSON.stringify([edition.year, contest.id, readings, featured.value, followLatest,
    monitoring.map(source => [source.id, source.name, ...(followLatest ? [source.state, source.lastCapture] : [])])]);
  if (root.dataset.report === reportKey) return;
  root.dataset.report = reportKey;
  if (!rows.length) {
    root.replaceChildren(element('p', '這個時段尚無報票。', 'empty-state'));
    return;
  }
  const opened = new Set([...root.querySelectorAll<HTMLDetailsElement>('details[open]')].map(details => details.dataset.source));
  const focused = document.activeElement;
  const focusedSource = root.contains(focused) ? focused?.closest<HTMLDetailsElement>('details[data-source]')?.dataset.source : undefined;
  const headers = ['來源', ...contest.choices, '表列票數合計', edition.timeLabel, '證據'];
  const table = element('table');
  const heading = table.createTHead().insertRow();
  headers.forEach(label => { const cell = element('th', label); cell.scope = 'col'; heading.append(cell); });
  const body = table.createTBody();
  for (const id of rows) {
    const reading = bySource.get(id);
    const status = statusBySource.get(id);
    const row = body.insertRow();
    const source = element('th');
    source.scope = 'row';
    source.append(sourceLabel(id, edition.sourceNames[id] ?? id));
    if (status && followLatest) {
      const labels = { waiting: '等候開播', connecting: '連線中', capturing: '採集中', gap: '擷取中斷', stopped: '已停止' };
      const last = status.lastCapture ? `・最近擷取 ${taipeiTime(status.lastCapture)}` : '';
      source.append(element('small', `${labels[status.state]}${last}`, 'source-caption'));
    }
    row.dataset.featured = String(id === featured.value);
    row.dataset.source = id;
    row.append(source);
    const proof = element('span', reading ? '—' : followLatest ? '尚無可用票數' : '此時段無報票資料');
    if (reading && (reading.evidence || reading.screenClock || reading.replayClock || reading.capturedAt)) {
      const details = element('details');
      details.dataset.source = reading.source;
      details.open = opened.has(reading.source);
      details.append(element('summary', '來源細節'));
      if (reading.screenClock) details.append(element('small', `畫面鐘 ${reading.screenClock}`));
      else if (reading.replayClock) details.append(element('small', `影片對齊時間 ${reading.replayClock}`));
      if (reading.capturedAt) details.append(element('small', `本機擷取 ${taipeiTime(reading.capturedAt)}`));
      if (reading.evidence) details.append(external(reading.evidence, `${reading.evidenceLabel ?? '開啟證據'} ↗`));
      proof.replaceChildren(details);
    }
    const votes = contest.choices.map(name => number(reading?.votes[name]));
    [...votes, number(reading ? completeTotal(reading, contest.choices) : undefined), reading?.time ?? '—', proof].forEach((value, i) => {
      const cell = row.insertCell();
      cell.dataset.label = headers[i + 1];
      cell.append(value);
    });
  }
  const scroll = element('div', undefined, 'table-wrap report-table');
  scroll.append(table);
  root.replaceChildren(scroll);
  if (focusedSource) {
    const details = [...root.querySelectorAll<HTMLDetailsElement>('details[data-source]')]
      .find(item => item.dataset.source === focusedSource);
    const target = focused instanceof HTMLAnchorElement ? details?.querySelector('a') : details?.querySelector('summary');
    target?.focus({ preventScroll: true });
  }
}
function official(contest: Contest | undefined) {
  const panel = get('official');
  if (!contest?.official) {
    panel.replaceChildren(element('p', '目前沒有正式結果可對照。', 'empty-state'));
    return;
  }
  const list = element('ul', undefined, 'result-list');
  const results = Object.entries(contest.official.votes).sort((a, b) => b[1] - a[1]);
  const total = results.reduce((sum, [, votes]) => sum + votes, 0);
  for (const [name, votes] of results) {
    const row = element('li', undefined, 'result-row');
    const line = element('div', undefined, 'result-label');
    line.append(element('span', name), element('strong', `${number(votes)} 票`));
    const bar = element('progress');
    bar.max = 1;
    bar.value = total ? votes / total : 0;
    bar.setAttribute('aria-label', `${name}得票率`);
    row.append(line, bar);
    list.append(row);
  }
  panel.replaceChildren(list, external(contest.official.url, '正式結果來源 ↗'));
}
const colors = ['#176a65','#9c4535','#285791','#775091','#8a6719','#2f7497','#9b3969','#3d6e2b','#675442'];

function trend(edition: Edition, contest: Contest, slotIndex: number) {
  const mode = metric.value as ChartMetric;
  const slots = contest.slots.slice(0, slotIndex + 1);
  const all = chartPoints(slots, contest.choices, choice.value, mode);
  const points = all.filter(point => !hiddenSeries.has(point.source));
  const hasTrend = new Set(all.map(point => point.time)).size > 1;
  get('trend-note').hidden = mode !== 'ratio';
  get('chart').hidden = !hasTrend;
  get('chart-empty').hidden = hasTrend;
  if (!hasTrend) return;
  const canvas = get<HTMLCanvasElement>('plot');
  const context = canvas.getContext('2d')!;
  const { width, height } = canvas;
  const indices = new Map(slots.map((slot, i) => [slot.time, i]));
  const largest = Math.max(0, ...points.map(point => point.value));
  const limit = mode === 'share' ? 1 : mode === 'ratio' ? Math.max(1, Math.ceil(largest * 2) / 2)
    : Math.max(4, Math.ceil(largest / 4) * 4);
  const x = (i: number) => 70 + i / Math.max(1, slots.length - 1) * (width - 100);
  const y = (value: number) => height - 38 - value / limit * (height - 60);
  context.clearRect(0, 0, width, height);
  context.font = '16px system-ui';
  context.fillStyle = '#3f5a66';
  for (let i = 0; i <= 4; i++) {
    const v = i / 4 * limit;
    context.strokeStyle = '#c4d8da';
    context.beginPath();
    context.moveTo(68, y(v));
    context.lineTo(width - 26, y(v));
    context.stroke();
    context.fillText(mode === 'share' ? percent.format(v) : mode === 'ratio' ? `${Math.round(v * 100) / 100} 倍` : compact.format(v), 4, y(v) + 5);
  }
  const stride = Math.max(1, Math.ceil(slots.length / 7));
  slots.forEach((slot, i) => { if (i % stride === 0) context.fillText(slot.time, x(i) - 16, height - 11); });
  const legend = get('legend');
  const sources = [...new Set(all.map(point => point.source))];
  const focusedSource = document.activeElement instanceof HTMLButtonElement && legend.contains(document.activeElement)
    ? document.activeElement.dataset.source : undefined;
  legend.replaceChildren();
  for (const source of sources) {
    const index = Object.keys(edition.sourceNames).indexOf(source);
    const color = colors[Math.max(0, index) % colors.length];
    const label = element('li');
    const toggle = element('button', edition.sourceNames[source] ?? source);
    toggle.type = 'button';
    toggle.dataset.source = source;
    toggle.style.borderColor = color;
    toggle.setAttribute('aria-pressed', String(!hiddenSeries.has(source)));
    toggle.addEventListener('click', () => {
      if (hiddenSeries.has(source)) hiddenSeries.delete(source);
      else hiddenSeries.add(source);
      trend(edition, contest, slotIndex);
    });
    label.append(toggle);
    legend.append(label);
    if (focusedSource === source) toggle.focus({ preventScroll: true });
    context.strokeStyle = context.fillStyle = color;
    context.lineWidth = 2.5;
    context.setLineDash(index >= colors.length ? [5, 4] : []);
    let previous: { i: number; value: number } | undefined;
    for (const point of points.filter(point => point.source === source)) {
      const i = indices.get(point.time)!;
      context.beginPath();
      if (previous && i === previous.i + 1) {
        context.moveTo(x(previous.i), y(previous.value));
        context.lineTo(x(i), y(point.value));
        context.stroke();
        context.beginPath();
      }
      context.arc(x(i), y(point.value), 3.6, 0, 2 * Math.PI);
      context.fill();
      previous = { i, value: point.value };
    }
    context.setLineDash([]);
  }
}

function persist() {
  const url = new URL('/', location.href);
  url.hash = location.hash;
  url.searchParams.set('year', year);
  if (contestInput.value) url.searchParams.set('contest', contestInput.value);
  if (sourcePreference) url.searchParams.set('source', sourcePreference);
  if (countyPreference !== null) url.searchParams.set('county', countyPreference);
  const label = get<HTMLOutputElement>('time-label').value;
  if (label !== '—' && label !== '最新') url.searchParams.set('time', label);
  history.replaceState(null, '', url);
}

function pickContest(edition: Edition | undefined) {
  const contests = edition?.contests ?? [];
  const requested = contests.find(contest => contest.id === contestPreference);
  const ready = contests.find(contest => contest.latest?.length);
  const first = requested ?? ready ?? contests.find(contest => contest.id === '2026-C1-臺北市') ?? contests[0];
  const kinds = [...new Set(contests.map(kindOf))];
  options(kind, kinds.map(category => [category, category]));
  kind.value = kinds.some(category => category === kindPreference) ? kindPreference : first ? kindOf(first) : '';
  const matching = contests.filter(contest => kindOf(contest) === kind.value);
  const counties = [...new Set(matching.map(countyOf).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-TW'));
  options(county, counties.length ? [['', '所有縣市'], ...counties.map(name => [name, name] as [string, string])] : [['', '全臺']]);
  county.value = countyPreference === null
    ? requested && counties.includes(countyOf(requested)) ? countyOf(requested) : ''
    : counties.includes(countyPreference) ? countyPreference : '';
  const filtered = matching.filter(contest => !county.value || countyOf(contest) === county.value);
  options(contestInput, filtered.map(contest => [contest.id, contest.label]));
  const selected = filtered.find(contest => contest.id === contestPreference) ??
    (first && filtered.includes(first) ? first : filtered[0]);
  contestInput.value = selected?.id ?? '';
  kind.disabled = !kinds.length;
  county.disabled = !counties.length;
  contestInput.disabled = !filtered.length;
  return selected;
}

function renderRehearsal(edition?: Edition) {
  const panel = get('rehearsal-progress');
  panel.hidden = year !== '2022';
  const data = edition?.rehearsal;
  const label = { waiting: '等候演練資料', running: '演練進行中', delayed: '演練資料更新延遲', finished: '演練已結束' }[data?.phase ?? 'waiting'];
  const state = get('rehearsal-state');
  if (state.textContent !== label) state.textContent = label;
  get('rehearsal-clock').textContent = data?.clock ?? '—';
  get('rehearsal-frames').textContent = number(data?.frames);
  get('rehearsal-capture').textContent = data?.lastCapture ? taipeiTime(data.lastCapture) : '—';
  const position = get<HTMLProgressElement>('rehearsal-position');
  position.hidden = data?.position === undefined;
  get('chart-empty').textContent = year === '2022'
    ? '趨勢每十分鐘彙整。演練期間可在上方查看逐步更新的票數和擷取時間。'
    : '有足夠的報票時間點後才顯示走勢。';
  if (data?.position !== undefined) position.value = data.position;
}

function renderNationwide(edition?: Edition) {
  const panel = get('nationwide');
  panel.hidden = edition?.year !== '2022' || !edition.contests.length;
  if (!edition || panel.hidden) return;
  const counties = new Map<string, { total: number; reporting: number }>();
  const reported: Contest[] = [];
  for (const contest of edition.contests) {
    const area = countyOf(contest);
    const counts = counties.get(area) ?? { total: 0, reporting: 0 };
    counts.total++;
    if (contest.latest?.length) {
      counts.reporting++;
      reported.push(contest);
    }
    if (area) counties.set(area, counts);
  }
  const summary = `${counties.size} 縣市・${number(edition.contests.length)} 個選區或案可查正式結果。演練票數來自各台當時播出的畫面。`;
  const status = get('nationwide-summary');
  if (status.textContent !== summary) status.textContent = summary;
  const root = get('nationwide-counties');
  const signature = JSON.stringify([...counties]);
  if (root.dataset.counts !== signature) {
    root.dataset.counts = signature;
    root.replaceChildren(...[...counties].sort(([a], [b]) => a.localeCompare(b, 'zh-TW')).map(([name, count]) => {
      const button = element('button');
      button.type = 'button';
      button.append(element('strong', name), element('small', `${number(count.total)} 區・${count.reporting} 有報票`));
      button.addEventListener('click', () => selectRegion(name));
      return button;
    }));
  }
  const seen = get('nationwide-live-summary');
  const message = reported.length ? `查看 ${reported.length} 個已收到演練報票的選區` : '尚未收到演練報票';
  if (seen.textContent !== message) seen.textContent = message;
  const list = get('nationwide-live-list');
  const key = reported.map(contest => contest.id).join('|');
  if (list.dataset.contests !== key) {
    list.dataset.contests = key;
    list.replaceChildren(...reported.map(contest => {
      const row = element('li');
      const link = element('a', `${contest.county ?? '全國'}・${contest.label}`);
      link.href = `/?year=2022&contest=${encodeURIComponent(contest.id)}#board`;
      row.append(link);
      return row;
    }));
  }
  const tableBody = get<HTMLTableElement>('nationwide-votes').tBodies[0];
  const tableKey = JSON.stringify(edition.contests.map(contest => [contest.id, contest.latest?.map(reading => [reading.source, reading.time, reading.votes])]));
  if (tableBody.dataset.snapshot !== tableKey) {
    tableBody.dataset.snapshot = tableKey;
    const rows = edition.contests.filter(contest => contest.latest?.length)
      .sort((a, b) => `${a.county ?? ''}${a.label}`.localeCompare(`${b.county ?? ''}${b.label}`, 'zh-TW'));
    tableBody.replaceChildren(...(rows.length ? rows.map(contest => {
      const readings = contest.latest ?? [];
      const latestTime = readings.map(reading => reading.time).sort().at(-1) ?? '—';
      const values = contest.choices.filter(name => readings.some(reading => Object.hasOwn(reading.votes, name))).map(name => {
        const value = readings.flatMap(reading => Object.hasOwn(reading.votes, name) ? [reading.votes[name]] : []).at(-1);
        return `${name} ${value === undefined ? '—' : number(value)}`;
      });
      const row = element('tr');
      row.append(element('td', contest.county ?? '全國'), element('td', contest.label), element('td', latestTime), element('td', String(readings.length)), element('td', values.join('　')));
      row.addEventListener('click', () => { contestPreference = contest.id; countyPreference = contest.county ?? null; kindPreference = kindOf(contest); selection = ''; render(); get('board').scrollIntoView({ block: 'start' }); });
      row.tabIndex = 0;
      return row;
    }) : [(() => { const row = element('tr', undefined, 'empty-row'); const cell = element('td', '目前尚無演練票數'); cell.colSpan = 5; row.append(cell); return row; })()]));
  }
}

function render() {
  const edition = editions.get(year);
  renderRehearsal(edition);
  renderNationwide(edition);
  tabs.forEach(tab => tab.setAttribute('aria-pressed', String(tab.dataset.year === year)));
  const contest = pickContest(edition);
  const date = edition?.date ?? { '2020': '2020-01-11', '2022': '2022-11-26', '2026': '2026-11-28' }[year];
  const headingDate = get<HTMLTimeElement>('election-date');
  headingDate.dateTime = date;
  headingDate.textContent = date.replaceAll('-', '.');
  const waiting = edition?.scheduledStart && Date.parse(edition.scheduledStart) > Date.now();
  get('election-badge').textContent = year === '2020' ? '歷史回放' : year === '2022' ? '即時演練'
    : waiting ? '開票準備中' : edition?.contests.some(row => row.latest?.length) ? '2026 即時報票' : '等候各台報票';
  get('status').textContent = edition?.status ?? (failed.has(year) ? '資料暫時無法載入。' : '載入報票資料中…');
  const sourceCount = edition?.sources
    ? `${edition.sources.filter(source => source.state === 'capturing').length} / ${edition.sources.length}`
    : edition ? String(Object.keys(edition.sourceNames).length || '—') : '—';
  get('hero-source-count').textContent = sourceCount;
  get('hero-source-caption').textContent = edition?.sources ? '採集中／總來源' : '觀測來源';
  get('hero-time').textContent = '—';
  get('hero-time-caption').textContent = '報票時段';

  get('board-title').textContent = contest?.label ?? '報票總覽';
  regionPicker(edition, contest);
  options(choice, (contest?.choices ?? []).map(name => [name, name]));
  choice.disabled = !contest;
  const sourceDetails = get('source-details');
  sourceDetails.hidden = !edition?.sources?.length;
  if (edition?.sources) {
    const names = { waiting: '等候', connecting: '連線中', capturing: '採集中', gap: '缺漏', stopped: '已停止' };
    get('source-list').replaceChildren(...edition.sources.map(source => element('li', `${source.name}・${names[source.state]}・${source.frames} 張截圖／${source.analyzed} 張已辨識${source.lastCapture ? `・最近擷取 ${taipeiTime(source.lastCapture)}` : ''}${source.reason ? `・${source.reason}` : ''}`)));
  }
  if (!edition || !contest) {
    scoreboard(edition, contest, []);
    delete get('votes').dataset.report;
    get('votes').replaceChildren(element('p', '目前沒有報票資料。', 'empty-state'));
    get('coverage').textContent = '0 個來源';
    time.disabled = play.disabled = true;
    get('latest-button').hidden = true;
    get<HTMLOutputElement>('time-label').value = '—';
    get('range').textContent = '';
    get('chart').hidden = true;
    get('chart-empty').hidden = false;
    official(undefined);
    return;
  }

  const key = `${edition.year}/${contest.id}`;
  const hasLive = contest.latest !== undefined;
  const max = Math.max(0, contest.slots.length - (hasLive ? 0 : 1));
  time.max = String(max);
  if (selection !== key) {
    const requestedTime = params.get('time');
    const preferred = requestedTime ?? (edition.year === '2020' ? '17:00' : '16:10');
    const index = contest.slots.findIndex(slot => slot.time === preferred);
    latest = hasLive && !(requestedTime && index >= 0);
    time.value = String(latest ? max : Math.max(0, index));
    selection = key;
    if (!contestPreference && (edition.year !== '2026' || contest.latest?.length)) contestPreference = contest.id;
    const officialLeader = Object.entries(contest.official?.votes ?? {})
      .filter(([name]) => contest.choices.includes(name)).sort((a, b) => b[1] - a[1])[0];
    if (officialLeader) choice.value = officialLeader[0];
  } else if (hasLive && latest) time.value = String(max);
  time.disabled = max === 0;
  play.disabled = contest.slots.length < 2;
  if (play.disabled && timer !== undefined) stop();
  const index = Number(time.value);
  const atLatest = hasLive && index === max;
  get('latest-button').hidden = !hasLive || atLatest;
  const slot = contest.slots[index];
  const label = atLatest ? '最新' : slot?.time ?? '—';
  get<HTMLOutputElement>('time-label').value = label;
  time.setAttribute('aria-valuetext', label);
  get('range').textContent = edition.year === '2022' ? `演練 16:00–${contest.slots.at(-1)?.time ?? '16:00'}`
    : contest.slots.length ? `${contest.slots[0].time}–${contest.slots.at(-1)!.time}` : '';
  const readings = atLatest ? contest.latest! : slot?.readings ?? [];
  const lastTime = atLatest ? readings.map(reading => reading.time).sort().at(-1) : undefined;
  get('hero-time').textContent = waiting && edition.scheduledStart ? taipeiTime(edition.scheduledStart).slice(0, 5)
    : lastTime?.slice(0, 5) ?? label;
  get('hero-time-caption').textContent = waiting ? '採集開始' : lastTime ? `最近${edition.timeLabel}` : '報票時段';
  scoreboard(edition, contest, readings);
  reportTable(edition, contest, readings, atLatest);
  trend(edition, contest, index);
  official(contest);
}
function stop() {
  clearInterval(timer);
  timer = undefined;
  play.textContent = '▶ 播放';
}
function setYear(next: Year) {
  year = next;
  hiddenSeries.clear();
  selection = sourcePreference = kindPreference = contestPreference = '';
  countyPreference = null;
  params.delete('time');
  stop();
  if (next === '2022') void loadRehearsal();
}
function changeContest(category: string, region: string, id = '') {
  yearLocked = true;
  kindPreference = category;
  countyPreference = region;
  contestPreference = id;
  selection = '';
  params.delete('time');
  stop();
  render();
  persist();
}
for (const tab of tabs) tab.addEventListener('click', () => {
  const next = tab.dataset.year as Year;
  if (next === year) return;
  yearLocked = true;
  setYear(next);
  render();
  persist();
});
kind.addEventListener('change', () => changeContest(kind.value, county.value));
county.addEventListener('change', () => changeContest(kind.value, county.value));
contestInput.addEventListener('change', () => changeContest(kind.value, county.value, contestInput.value));
featured.addEventListener('change', () => { sourcePreference = featured.value; yearLocked = true; render(); persist(); });
time.addEventListener('input', () => {
  yearLocked = true;
  latest = editions.get(year)?.contests.find(item => item.id === contestInput.value)?.latest !== undefined && time.value === time.max;
  stop();
  render();
  persist();
});
get('latest-button').addEventListener('click', () => {
  yearLocked = true;
  stop();
  latest = true;
  render();
  persist();
  time.focus();
});
for (const input of [choice, metric]) input.addEventListener('change', () => { yearLocked = true; render(); });
play.addEventListener('click', () => {
  if (timer !== undefined) { stop(); return; }
  yearLocked = true;
  latest = false;
  if (time.value === time.max) { time.value = '0'; render(); }
  play.textContent = 'Ⅱ 暫停';
  timer = window.setInterval(() => {
    time.stepUp();
    render();
    persist();
    if (time.value === time.max) { latest = true; stop(); }
  }, 1250);
});

async function json<T>(path: string): Promise<T> {
  const response = await fetch(path, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(path);
  return response.json();
}
async function put(key: Year, data: Promise<Edition | undefined>) {
  try {
    const edition = await data;
    if (!edition) return;
    editions.set(key, edition);
    failed.delete(key);
    if (key === '2026' && year !== key && !yearLocked && edition.contests.some(contest => contest.latest?.length)) setYear(key);
  } catch {
    failed.add(key);
    if (key === '2026' && editions.has(key)) {
      const previous = editions.get(key)!;
      editions.set(key, { ...previous, status: '資料連線暫停・保留上次接收結果' });
    }
  }
  if (year === key) render();
}
const catalog = json<ContestCatalog>('/contests-2026.json').catch(() => []);
let lastLiveUpdate: string | undefined;
async function refresh() {
  await put('2026', Promise.all([catalog, json<LiveSnapshot>('/live-monitor.json')]).then(([roster, snapshot]) => {
    if (snapshot.generatedAt === lastLiveUpdate && editions.has('2026') && !failed.has('2026')) return;
    const edition = make2026(snapshot, roster);
    lastLiveUpdate = snapshot.generatedAt;
    return edition;
  }));
  window.setTimeout(() => void refresh(), year === '2026' && !document.hidden ? 1000 : 5000);
}
render();
void json<{ counties: Region[] }>('/regions.json').then(data => {
  regions = data.counties.map(region => ({ ...region, name: normalize(region.name) }));
  setRegionPaths();
  render();
}).catch(() => {});
void catalog.then(roster => {
  if (!editions.has('2026') && roster.length) void put('2026', Promise.resolve(make2026(undefined, roster)));
});
void put('2020', Promise.all([json<PresidentArchive>('/research/2020/pts-reference.json'),
  json<Official2020>('/research/2020/official-results.json')]).then(([archive, official]) => make2020(archive, official)));
async function loadRehearsal() {
  if (rehearsalStarted) return;
  rehearsalStarted = true;
  try {
    const roster = await json<ContestCatalog>('/contests-2022.json');
    let snapshot: LiveSnapshot | undefined;
    let previousUpdate: string | undefined;
    let previousStale: boolean | undefined;
    const follow = async () => {
      try { snapshot = await json<LiveSnapshot>('/retest-live.json'); } catch { /* keep last received snapshot */ }
      const update = snapshot?.generatedAt;
      const stale = update ? Date.now() - Date.parse(update) > 20_000 : false;
      const edition = editions.get('2022');
      if (!edition || update !== previousUpdate || stale !== previousStale) {
        await put('2022', Promise.resolve(make2022(snapshot, roster)));
        previousUpdate = update;
        previousStale = stale;
      } else if (year === '2022' && snapshot?.scheduledStart) {
        edition.rehearsal = rehearsalProgress(snapshot);
        renderRehearsal(edition);
      }
      window.setTimeout(() => void follow(), year === '2022' && !document.hidden ? 1000 : 5000);
    };
    await put('2022', Promise.resolve(make2022(undefined, roster)));
    void follow();
  } catch {
    rehearsalStarted = false;
    failed.add('2022');
    if (year === '2022') render();
  }
}
if (year === '2022') void loadRehearsal();
void refresh();
