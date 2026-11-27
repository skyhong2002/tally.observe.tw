import { chartPoints, completeTotal, make2020, make2022, make2026, taipeiTime } from './observatory.ts';
import type { Contest, Edition, Official2020, PresidentArchive, Reading, Result, Year } from './observatory.ts';
import type { LiveSnapshot } from './live-monitor.ts';

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const year = get<HTMLSelectElement>('year');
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
year.value = yearLocked ? requestedYear! : '2020';
let timer: number | undefined;
let selection = '';
let latest = true;
let reportKey = '';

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

function reportTable(edition: Edition, contest: Contest, readings: Reading[], followLatest: boolean) {
  const root = get('votes');
  const coverage = get('coverage');
  const sources = followLatest ? edition.sources ?? [] : [];
  const bySource = new Map(readings.map(reading => [reading.source, reading]));
  const sourceInfo = new Map(sources.map(source => [source.id, source]));
  const rows = [...new Set([...sources.map(source => source.id), ...bySource.keys()])];
  coverage.textContent = sources.length
    ? `${readings.length}／${rows.length} 個來源有票數`
    : readings.length ? `${readings.length} 個來源` : '';
  const key = JSON.stringify([edition.year, contest.id, readings, sources]);
  if (reportKey === key && root.childElementCount) return;
  reportKey = key;
  if (!rows.length) {
    root.replaceChildren(element('p', '這個時段尚無報票。', 'status'));
    return;
  }
  const opened = new Set([...root.querySelectorAll<HTMLDetailsElement>('details[open]')].map(details => details.dataset.source));
  const focused = document.activeElement;
  const focusedDetails = focused?.closest<HTMLDetailsElement>('details[data-source]');
  const focusedSource = root.contains(focused) ? focusedDetails?.dataset.source : undefined;
  const headers = ['來源', ...contest.choices, '表列票數合計', edition.timeLabel, '證據'];
  const table = element('table');
  const heading = table.createTHead().insertRow();
  headers.forEach(label => { const cell = element('th', label); cell.scope = 'col'; heading.append(cell); });
  const body = table.createTBody();
  for (const id of rows) {
    const reading = bySource.get(id);
    const info = sourceInfo.get(id);
    const row = body.insertRow();
    const source = element('th', edition.sourceNames[id] ?? id);
    source.scope = 'row';
    if (info) {
      const labels = { waiting: '等候開播', connecting: '連線中', capturing: '採集中', gap: '擷取中斷', stopped: '已停止' };
      const last = info.lastCapture ? `・最近擷取 ${taipeiTime(info.lastCapture)}` : '';
      source.append(element('small', `${labels[info.state]}${last}`, 'source-caption'));
    }
    row.append(source);
    const proof = element('span', reading ? '—' : '尚無可用票數');
    if (reading && (reading.evidence || reading.screenClock || reading.capturedAt)) {
      const details = element('details');
      details.dataset.source = reading.source;
      details.open = opened.has(reading.source);
      details.append(element('summary', '來源細節'));
      if (reading.screenClock) details.append(element('small', `畫面鐘 ${reading.screenClock}`));
      if (reading.capturedAt) details.append(element('small', `票數擷取於 ${taipeiTime(reading.capturedAt)}`));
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
    const details = [...root.querySelectorAll<HTMLDetailsElement>('details[data-source]')].find(item => item.dataset.source === focusedSource);
    const target = focused instanceof HTMLAnchorElement ? details?.querySelector('a') : details?.querySelector('summary');
    target?.focus({ preventScroll: true });
  }
}
function official(contest: Contest | undefined) {
  const panel = get('official');
  if (!contest?.official) {
    panel.replaceChildren(element('p', '目前沒有正式結果可對照。', 'status'));
    return;
  }
  const list = element('ul');
  for (const [name, votes] of Object.entries(contest.official.votes)) {
    const row = element('li');
    row.append(element('span', name), element('strong', `${number(votes)} 票`));
    list.append(row);
  }
  panel.replaceChildren(list, external(contest.official.url, '正式結果來源 ↗'));
}
const colors = ['#176a65','#9c4535','#285791','#775091','#8a6719','#2f7497','#9b3969','#3d6e2b','#675442'];

function trend(edition: Edition, contest: Contest, slotIndex: number) {
  const mode = metric.value as 'votes' | 'share' | 'total';
  const slots = contest.slots.slice(0, slotIndex + 1);
  const points = chartPoints(slots, contest.choices, choice.value, mode);
  get('chart').hidden = !points.length;
  get('chart-empty').hidden = !!points.length;
  if (!points.length) return;
  const canvas = get<HTMLCanvasElement>('plot');
  const context = canvas.getContext('2d')!;
  const { width, height } = canvas;
  const indices = new Map(slots.map((slot, i) => [slot.time, i]));
  const limit = mode === 'share' ? 1 : Math.max(1, ...points.map(point => point.value));
  const x = (i: number) => 70 + i / Math.max(1, slots.length - 1) * (width - 100);
  const y = (value: number) => height - 38 - value / limit * (height - 60);
  context.clearRect(0, 0, width, height);
  context.font = '16px system-ui';
  context.fillStyle = '#3f5a66';
  const steps = mode === 'share' ? 4 : Math.min(4, limit);
  for (let i = 0; i <= steps; i++) {
    const v = mode === 'share' ? i / steps * limit : Math.round(i / steps * limit);
    context.strokeStyle = '#c4d8da';
    context.beginPath();
    context.moveTo(68, y(v));
    context.lineTo(width - 26, y(v));
    context.stroke();
    context.fillText(mode === 'share' ? percent.format(v) : compact.format(v), 4, y(v) + 5);
  }
  const stride = Math.max(1, Math.ceil(slots.length / 7));
  slots.forEach((slot, i) => { if (i % stride === 0) context.fillText(slot.time, x(i) - 16, height - 11); });
  const legend = get('legend');
  legend.replaceChildren();
  const sources = [...new Set(points.map(point => point.source))];
  for (const source of sources) {
    const index = Object.keys(edition.sourceNames).indexOf(source);
    const color = colors[Math.max(0, index) % colors.length];
    const label = element('li', edition.sourceNames[source] ?? source);
    label.style.borderColor = color;
    legend.append(label);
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
  url.searchParams.set('year', year.value);
  if (contestInput.value) url.searchParams.set('contest', contestInput.value);
  const label = get<HTMLOutputElement>('time-label').value;
  if (label !== '—' && label !== '最新') url.searchParams.set('time', label);
  history.replaceState(null, '', url);
}
function render() {
  const edition = editions.get(year.value as Year);
  options(contestInput, (edition?.contests ?? []).map(item => [item.id, item.label]));
  const requestedContest = params.get('contest');
  if (selection === '' && requestedContest && edition?.contests.some(item => item.id === requestedContest)) contestInput.value = requestedContest;
  const contest = edition?.contests.find(item => item.id === contestInput.value);
  get('status').textContent = edition ? `${edition.date}・${edition.status}` : failed.has(year.value as Year) ? '資料暫時無法載入。' : '載入報票資料…';
  contestInput.disabled = !contest;
  options(choice, (contest?.choices ?? []).map(name => [name, name]));
  choice.disabled = !contest;
  const sourceDetails = get('source-details');
  sourceDetails.hidden = !edition?.sources?.length;
  if (edition?.sources) {
    const names = { waiting: '等候', connecting: '連線中', capturing: '採集中', gap: '缺漏', stopped: '已停止' };
    get('source-list').replaceChildren(...edition.sources.map(source => element('li', `${source.name}・${names[source.state]}・${source.frames} 張截圖／${source.analyzed} 張已辨識${source.lastCapture ? `・最近擷取 ${taipeiTime(source.lastCapture)}` : ''}`)));
  }
  if (!edition || !contest) {
    reportKey = '';
    get('votes').replaceChildren(element('p', '目前沒有報票資料。', 'status'));
    get('coverage').textContent = '';
    time.disabled = play.disabled = true;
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
    const preferred = params.get('time') ?? (edition.year === '2020' ? '17:00' : '16:10');
    const index = contest.slots.findIndex(slot => slot.time === preferred);
    const explicitTime = params.has('time') && index >= 0;
    time.value = String(hasLive && !explicitTime ? max : Math.max(0, index));
    latest = hasLive && !explicitTime;
    selection = key;
  } else if (hasLive && latest) time.value = String(max);
  time.disabled = max === 0;
  play.disabled = contest.slots.length < 2;
  const index = Number(time.value);
  const atLatest = hasLive && index === max;
  const slot = contest.slots[index];
  const label = atLatest ? '最新' : slot?.time ?? '—';
  get<HTMLOutputElement>('time-label').value = label;
  time.setAttribute('aria-valuetext', label);
  get('range').textContent = edition.year === '2022' ? '測試時窗 16:00–17:00'
    : contest.slots.length ? `${contest.slots[0].time}–${contest.slots.at(-1)!.time}` : '';
  reportTable(edition, contest, atLatest ? contest.latest! : slot?.readings ?? [], atLatest);
  trend(edition, contest, index);
  official(contest);
}
function stop() {
  clearInterval(timer);
  timer = undefined;
  play.textContent = '播放';
}
function chooseYear() {
  yearLocked = true;
  selection = '';
  params.delete('contest');
  params.delete('time');
  stop();
  render();
  persist();
}
year.addEventListener('change', chooseYear);
contestInput.addEventListener('change', () => { yearLocked = true; stop(); params.delete('time'); render(); persist(); });
time.addEventListener('input', () => {
  yearLocked = true;
  latest = editions.get(year.value as Year)?.contests.find(item => item.id === contestInput.value)?.latest !== undefined && time.value === time.max;
  stop();
  render();
  persist();
});
for (const input of [choice, metric]) input.addEventListener('change', () => { yearLocked = true; render(); });
play.addEventListener('click', () => {
  if (timer !== undefined) { stop(); return; }
  yearLocked = true;
  latest = false;
  if (time.value === time.max) { time.value = '0'; render(); }
  play.textContent = '暫停';
  timer = window.setInterval(() => {
    time.stepUp();
    render();
    persist();
    if (time.value === time.max) stop();
  }, 1250);
});

async function json<T>(path: string): Promise<T> {
  const response = await fetch(path, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(path);
  return response.json();
}
async function put(key: Year, data: Promise<Edition>) {
  try {
    const edition = await data;
    editions.set(key, edition);
    failed.delete(key);
    if (key === '2026' && !yearLocked && edition.contests.some(contest => contest.latest?.length)) year.value = key;
  } catch {
    failed.add(key);
    if (key === '2026' && editions.has(key)) {
      const previous = editions.get(key)!;
      editions.set(key, { ...previous, status: '資料連線暫停・保留上次接收結果' });
    }
  }
  if (year.value === key) render();
}
async function refresh() {
  await put('2026', json<LiveSnapshot>('/live-monitor.json').then(make2026));
  window.setTimeout(() => void refresh(), 5000);
}
render();
void put('2020', Promise.all([json<PresidentArchive>('/research/2020/pts-reference.json'),
  json<Official2020>('/research/2020/official-results.json')]).then(([archive, official]) => make2020(archive, official)));
void (async () => {
  try {
    const result = await json<Result>('/research/2022/taipei-official.json');
    let snapshot: LiveSnapshot | undefined;
    const follow = async () => {
      try { snapshot = await json<LiveSnapshot>('/retest-live.json'); } catch { /* keep last received snapshot */ }
      await put('2022', Promise.resolve(make2022(snapshot, result)));
      window.setTimeout(() => void follow(), 2000);
    };
    void follow();
  } catch {
    failed.add('2022');
    if (year.value === '2022') render();
  }
})();
void refresh();
