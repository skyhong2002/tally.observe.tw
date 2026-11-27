import { compareLiveSamples, isLiveFramePath } from './live-monitor.ts';
import type { LiveReading, LiveSnapshot } from './live-monitor.ts';

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const raceInput = get<HTMLSelectElement>('live-race');
const choiceInput = get<HTMLSelectElement>('live-choice');
const metricInput = get<HTMLSelectElement>('live-monitor-metric');
const status = get('live-monitor-status');
const count = new Intl.NumberFormat('zh-TW');
const decimals = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 2 });
const taipei = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', hourCycle: 'h23', timeStyle: 'medium' });
const states = { waiting: '等候開播', connecting: '連線中', capturing: '採集中', gap: '缺漏', stopped: '已停止' };
let snapshot: LiveSnapshot | undefined;
let hasLocalEvidence = false;
let voteBoardKey: string | undefined;

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function evidenceLink(href: string, label: string) {
  const link = node('a', label);
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener';
  return link;
}

function offsetLabel(seconds: number) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
}

function voteLabel(value: number | undefined) {
  return value === undefined ? '—' : count.format(value);
}

function renderTable(root: HTMLElement, headers: string[], rows: (string | Node)[][]) {
  const table = document.createElement('table');
  const heading = table.createTHead().insertRow();
  for (const label of headers) {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.textContent = label;
    heading.append(cell);
  }
  const body = table.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    for (const [index, value] of values.entries()) {
      if (index === 0) {
        const label = node('th');
        label.scope = 'row';
        label.append(value);
        row.append(label);
      } else row.insertCell().append(value);
    }
  }
  root.replaceChildren(table);
}

function options(input: HTMLSelectElement, next: [string, string][]) {
  const current = input.value;
  if (input.options.length === next.length && next.every(([value], i) => input.options[i].value === value)) return;
  input.replaceChildren(...next.map(([value, label]) => new Option(label, value)));
  if (next.some(([value]) => value === current)) input.value = current;
}

function drawTrend(compared: ReturnType<typeof compareLiveSamples>, names: Map<string, string>) {
  get('live-monitor-chart').hidden = !compared.length;
  if (!compared.length) return;
  const canvas = get<HTMLCanvasElement>('live-monitor-canvas');
  const context = canvas.getContext('2d');
  if (!context) return;
  const { width, height } = canvas;
  const chart = { left: 66, right: width - 28, top: 20, bottom: height - 42 };
  const share = metricInput.value === 'share';
  const values = compared.map(item => share ? item.share : item.ratio);
  const max = share ? 1 : Math.max(2, Math.ceil(Math.max(...values)));
  const times = [...new Set(compared.map(item => Date.parse(item.at)))].sort((a, b) => a - b);
  const start = times[0];
  const span = Math.max(600_000, times.at(-1)! - start);
  const x = (time: number) => chart.left + (time - start) / span * (chart.right - chart.left);
  const y = (value: number) => chart.bottom - value / max * (chart.bottom - chart.top);
  context.clearRect(0, 0, width, height);
  context.font = '15px system-ui';
  context.fillStyle = '#384352';
  for (const i of [0, 1, 2, 3, 4]) {
    const value = max * i / 4;
    context.strokeStyle = '#d2d8df';
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(chart.left, y(value));
    context.lineTo(chart.right, y(value));
    context.stroke();
    context.fillText(share ? `${decimals.format(value * 100)}%` : decimals.format(value), 8, y(value) + 5);
  }
  const labelEvery = Math.ceil(times.length / 7);
  times.filter((_, i) => i % labelEvery === 0).forEach(time =>
    context.fillText(taipei.format(new Date(time)).slice(0, 5), x(time) - 18, chart.bottom + 24));
  const palette = ['#145aa4', '#ad4034', '#157464', '#754491', '#996013', '#2b6676'];
  const legend = get('live-monitor-legend');
  legend.replaceChildren();
  for (const [index, source] of [...new Set(compared.map(item => item.source))].entries()) {
    const color = palette[index % palette.length];
    const marker = document.createElement('li');
    marker.style.borderColor = color;
    marker.textContent = names.get(source) ?? source;
    legend.append(marker);
    context.strokeStyle = context.fillStyle = color;
    context.lineWidth = 2.5;
    context.setLineDash(index < palette.length ? [] : [4, 4]);
    let previous: { time: number; value: number } | undefined;
    for (const item of compared.filter(item => item.source === source)) {
      const time = Date.parse(item.at);
      const value = share ? item.share : item.ratio;
      if (previous && time - previous.time === 600_000) {
        context.beginPath();
        context.moveTo(x(previous.time), y(previous.value));
        context.lineTo(x(time), y(value));
        context.stroke();
      }
      context.beginPath();
      context.arc(x(time), y(value), 3.5, 0, 2 * Math.PI);
      context.fill();
      previous = { time, value };
    }
    context.setLineDash([]);
  }
}

function readingCard(reading: LiveReading, choices: string[], sourceName: string) {
  const card = node('article', undefined, 'live-reading-card');
  const votes = node('dl', undefined, 'live-reading-votes');
  for (const choice of choices) {
    const value = Object.hasOwn(reading.votes, choice) ? reading.votes[choice] : undefined;
    const count = node('dd', value === undefined ? '—' : `${voteLabel(value)} 票`);
    if (value !== undefined && reading.decreased?.includes(choice)) {
      count.append(node('small', '較前一張下降', 'live-reading-change vote-revision'));
    }
    votes.append(node('dt', choice), count);
  }
  const labels = node('dl', undefined, 'live-reading-meta');
  const captureTime = node('time', taipei.format(new Date(reading.capturedAt)));
  captureTime.dateTime = reading.capturedAt;
  const captured = node('dd');
  captured.append(captureTime);
  labels.append(node('dt', '擷取時間'), captured, node('dt', '畫面鐘（OCR）'), node('dd', reading.screenClock ?? '—'));
  card.append(node('h3', sourceName), votes, labels);

  const proof = node('p', undefined, 'live-reading-proof');
  if (reading.videoId) {
    const url = new URL('https://www.youtube.com/watch');
    url.searchParams.set('v', reading.videoId);
    const offset = reading.offsetSeconds;
    if (offset !== undefined) url.searchParams.set('t', `${offset}s`);
    proof.append(evidenceLink(url.href, offset === undefined ? '直播 ↗' : `回放 ${offsetLabel(offset)} ↗`));
  }
  if (reading.framePath && hasLocalEvidence && isLiveFramePath(reading.framePath)) {
    if (proof.hasChildNodes()) proof.append(' · ');
    proof.append(evidenceLink(`./live-frame/${reading.framePath}`, '截圖 ↗'));
  }
  if (proof.hasChildNodes()) card.append(proof);
  return card;
}

function renderVoteBoard(raceId: string, choices: string[], readings: LiveReading[], names: Map<string, string>) {
  const root = get('live-monitor-votes');
  const key = JSON.stringify([raceId, choices, hasLocalEvidence, readings]);
  if (key === voteBoardKey) return;
  voteBoardKey = key;
  if (!readings.length) {
    root.textContent = '這個選區目前沒有畫面讀值。';
    return;
  }

  const focused = document.activeElement;
  const focusedHref = focused instanceof HTMLAnchorElement && root.contains(focused) ? focused.href : undefined;
  const grid = node('div', undefined, 'live-reading-grid');
  for (const reading of readings) grid.append(readingCard(reading, choices, names.get(reading.source) ?? reading.source));
  root.replaceChildren(grid);
  if (focusedHref) [...grid.querySelectorAll('a')].find(link => link.href === focusedHref)?.focus({ preventScroll: true });
}

type ReplayDrill = {
  official: { source: string; votes: Record<string, number> };
  sources: {
    name: string;
    video: string;
    frames: { offsetSeconds: number; screenClock: string | null; visuallyChecked: boolean; votes: Record<string, number> | null }[];
  }[];
};

async function renderReplayDrill() {
  const archive = document.getElementById('live-replay-2020');
  const fallback = (archive ?? document).querySelector<HTMLAnchorElement>('a[href$="/2020/replay-drill.json"]');
  if (!archive && !fallback) return;
  try {
    const response = await fetch('./research/2020/replay-drill.json', { signal: AbortSignal.timeout(4500) });
    if (!response.ok) return;
    const report: ReplayDrill = await response.json();
    const candidates = Object.keys(report.official.votes);
    const rows = report.sources.flatMap(source => {
      const frame = source.frames.find(value => value.visuallyChecked && value.votes !== null);
      if (!frame || source.video.length === 0) return [];
      const url = new URL(source.video);
      if (url.protocol !== 'https:' || url.hostname !== 'www.youtube.com') return [];
      url.searchParams.set('t', `${frame.offsetSeconds}s`);
      return [[source.name, ...candidates.map(candidate => voteLabel(frame.votes?.[candidate])),
        frame.screenClock ?? '—', evidenceLink(url.href, `回放 ${offsetLabel(frame.offsetSeconds)} ↗`)]];
    });
    if (!rows.length) return;

    const block = node('div', undefined, 'live-replay-comparison');
    const caption = node('p', '每台列出第一張經人工核對的總統票數。影片時間各自起算，畫面發生的時點可能不同。');
    const comparison = node('div');
    renderTable(comparison, ['來源', ...candidates, '畫面鐘（OCR）', '回放位置'], rows);
    block.append(caption, comparison);
    const official = new URL(report.official.source);
    if (official.protocol === 'https:' && official.hostname === 'web.cec.gov.tw') {
      const note = node('p');
      note.append(evidenceLink(official.href, '中選會正式結果 ↗'));
      block.append(note);
    }
    if (archive) {
      const reference = archive.querySelector('#pts-reference');
      const fallbackBlock = fallback?.closest('p');
      if (reference) reference.before(block);
      else if (fallbackBlock?.parentElement === archive) fallbackBlock.before(block);
      else archive.append(block);
    } else fallback?.closest('p')?.before(block);
  } catch {
    // The existing download link remains usable if the rendered archive cannot load.
  }
}

function render() {
  if (!snapshot) return;
  const { sources, contests, latest, generatedAt } = snapshot;
  const stale = Date.now() - Date.parse(generatedAt) > 45_000;
  const title = get('live-monitor-title');
  title.textContent = snapshot.mode === 'replay' ? '2020 總統開票・回放演練' : '2026 即時報票';
  const upcoming = snapshot.scheduledStart && Date.parse(snapshot.scheduledStart) > Date.now();
  const deferred = snapshot.deferred ? `另有 ${count.format(snapshot.deferred)} 張留待離線辨識。` : '';
  status.textContent = upcoming
    ? `預定 ${taipei.format(new Date(snapshot.scheduledStart!))}（臺灣時間）開始擷取。`
    : `${stale ? '監測資料已逾 45 秒。' : ''}更新於 ${taipei.format(new Date(generatedAt))}（臺灣時間）。待辨識 ${count.format(snapshot.pending)} 張。${deferred}`;
  get('live-monitor-sources').hidden = false;
  renderTable(get('live-monitor-source-rows'), ['來源', '狀態', '最後擷取', '已辨識／截圖', '辨識錯誤'], sources.map(source => [
    source.name, [states[source.state], source.reason].filter(Boolean).join(' · '),
    source.lastCapture ? taipei.format(new Date(source.lastCapture)) : '—',
    `${source.analyzed}／${source.frames}`, String(source.errors),
  ]));

  const available = contests;
  get('live-monitor-controls').hidden = !available.length;
  get('live-monitor-note').hidden = !available.length;
  get('live-monitor-comparison').hidden = snapshot.mode === 'replay' || !available.length;
  options(raceInput, available.map(contest => [contest.id, contest.label]));
  const race = available.find(contest => contest.id === raceInput.value);
  if (!race) {
    voteBoardKey = undefined;
    get('live-monitor-votes').textContent = upcoming ? '' : '目前沒有辨識到票數。';
    return;
  }
  options(choiceInput, race.choices.map(choice => [choice, choice]));
  const candidate = choiceInput.value;
  const names = new Map(sources.map(source => [source.id, source.name]));
  const bySource = new Map(latest.filter(reading => reading.raceId === race.id).map(reading => [reading.source, reading]));
  const readings = sources.flatMap(({ id }) => {
    const reading = bySource.get(id);
    return reading ? [reading] : [];
  });
  renderVoteBoard(race.id, race.choices, readings, names);

  const compared = compareLiveSamples(snapshot.samples.filter(reading => reading.raceId === race.id), race.choices, candidate);
  drawTrend(compared, names);
  if (!compared.length) {
    get('live-monitor-trend').textContent = '目前沒有同時段的完整票數可比較。';
  } else {
    renderTable(get('live-monitor-trend'), ['時段起點', '來源', '總票數／平均', '得票比例', '報票總數居首'],
      compared.reverse().map(item => [taipei.format(new Date(item.at)), names.get(item.source) ?? item.source,
        decimals.format(item.ratio), `${decimals.format(item.share * 100)}%`, item.leads ? '是' : '—']));
  }
}

async function refresh() {
  try {
    const response = await fetch('./live-monitor.json', { cache: 'no-store', signal: AbortSignal.timeout(4500) });
    if (!response.ok) throw new Error(String(response.status));
    const result: LiveSnapshot = await response.json();
    if (result.mode !== 'replay' && result.mode !== 'live') throw new Error('Invalid monitor mode');
    snapshot = result;
    hasLocalEvidence = response.headers.get('X-Tally-Local-Evidence') === '1';
    render();
  } catch {
    if (snapshot) status.textContent = `連線暫停。畫面保留 ${taipei.format(new Date(snapshot.generatedAt))} 的資料。`;
    else status.textContent = '本頁尚無即時採集資料。';
  } finally {
    setTimeout(refresh, snapshot ? 5000 : 15000);
  }
}

raceInput.addEventListener('change', render);
choiceInput.addEventListener('change', render);
metricInput.addEventListener('change', render);
void refresh();
void renderReplayDrill();
