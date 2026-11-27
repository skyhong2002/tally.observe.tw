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
  const metric = metricInput.value as 'share' | 'votes' | 'total' | 'ratio';
  const share = metric === 'share';
  const values = compared.map(item => item[metric]);
  const max = share ? 1 : Math.max(1, Math.ceil(Math.max(...values)));
  const compact = new Intl.NumberFormat('zh-TW', { notation: 'compact' });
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
    context.fillText(share ? `${decimals.format(value * 100)}%` : metric === 'ratio' ? decimals.format(value) : compact.format(value), 8, y(value) + 5);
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
      const value = item[metric];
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

function renderVoteBoard(raceId: string, choices: string[], readings: LiveReading[], names: Map<string, string>, archiveUrl?: string) {
  const root = get('live-monitor-votes');
  const key = JSON.stringify([raceId, choices, hasLocalEvidence, readings, archiveUrl]);
  if (key === voteBoardKey) return;
  voteBoardKey = key;
  if (!readings.length) {
    root.textContent = archiveUrl ? '這個時段沒有新登錄的票數。' : '這個選區目前沒有畫面讀值。';
    return;
  }
  const focused = document.activeElement;
  const focusedHref = focused instanceof HTMLAnchorElement && root.contains(focused) ? focused.href : undefined;
  const headers = ['來源', ...choices, '報票總數', archiveUrl ? '登錄時間' : '擷取時間', '來源證據'];
  renderTable(root, headers, readings.map(reading => {
    const votes = choices.map(choice => {
      const value = Object.hasOwn(reading.votes, choice) ? reading.votes[choice] : undefined;
      const display = node('span', voteLabel(value));
      if (value !== undefined && reading.decreased?.includes(choice)) display.append(node('small', '較前次下降', 'vote-revision'));
      return display;
    });
    const complete = choices.every(choice => Object.hasOwn(reading.votes, choice));
    const total = complete ? choices.reduce((sum, choice) => sum + reading.votes[choice], 0) : undefined;
    const evidence = node('span');
    if (archiveUrl) evidence.append(evidenceLink(archiveUrl, '原始登錄 ↗'));
    else if (reading.videoId) {
      const url = new URL('https://www.youtube.com/watch');
      url.searchParams.set('v', reading.videoId);
      if (reading.offsetSeconds !== undefined) url.searchParams.set('t', `${reading.offsetSeconds}s`);
      evidence.append(evidenceLink(url.href, reading.offsetSeconds === undefined ? '影片 ↗' : `回放 ${offsetLabel(reading.offsetSeconds)} ↗`));
    }
    if (!archiveUrl && reading.framePath && hasLocalEvidence && isLiveFramePath(reading.framePath)) {
      if (evidence.hasChildNodes()) evidence.append(' · ');
      evidence.append(evidenceLink(`./live-frame/${reading.framePath}`, '截圖 ↗'));
    }
    if (reading.screenClock) evidence.append(node('small', `畫面鐘 ${reading.screenClock}`));
    if (!evidence.hasChildNodes()) evidence.textContent = '—';
    return [names.get(reading.source) ?? reading.source, ...votes, voteLabel(total),
      taipei.format(new Date(reading.capturedAt)), evidence];
  }));
  for (const row of root.querySelectorAll<HTMLTableRowElement>('tbody tr')) {
    [...row.cells].slice(1).forEach((cell, i) => { cell.dataset.label = headers[i + 1]; });
  }
  if (focusedHref) [...root.querySelectorAll('a')].find(link => link.href === focusedHref)?.focus({ preventScroll: true });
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

type HistoricalArchive = {
  electionDate: string;
  sources: { id: string; name: string }[];
  official: { url: string; votes: Record<string, number> };
  slots: { time: string; archiveUrl: string; readings: { sourceId: string; recordedAt: string; votes: Record<string, number> }[] }[];
};
const yearInput = get<HTMLSelectElement>('monitor-year');
const timeline = get<HTMLInputElement>('monitor-timeline');
const play = get<HTMLButtonElement>('monitor-play');
const params = new URL(location.href).searchParams;
const yearParam = params.get('year');
let yearLocked = yearParam === '2020' || yearParam === '2026';
yearInput.value = yearParam === '2026' ? '2026' : '2020';
let archive: HistoricalArchive | undefined;
let archiveError = false;
let playback: number | undefined;

async function loadArchive() {
  try {
    const response = await fetch('/research/2020/pts-reference.json', { signal: AbortSignal.timeout(7500) });
    if (!response.ok) throw new Error('Archive unavailable');
    archive = await response.json() as HistoricalArchive;
    timeline.max = String(archive.slots.length - 1);
    const requested = params.get('time') ?? '17:00';
    timeline.value = String(Math.max(0, archive.slots.findIndex(slot => slot.time === requested)));
  } catch {
    archiveError = true;
  }
  render();
}

function stopPlayback() {
  clearInterval(playback);
  playback = undefined;
  play.textContent = '播放';
}

function renderTrend(samples: LiveReading[], choices: string[], names: Map<string, string>) {
  const compared = compareLiveSamples(samples, choices, choiceInput.value);
  drawTrend(compared, names);
  if (!compared.length) {
    get('live-monitor-trend').textContent = '目前沒有同時段的完整票數可比較。';
    return;
  }
  renderTable(get('live-monitor-trend'), ['時段起點', '來源', '總票數／平均', '得票比例', '報票總數居首'],
    compared.reverse().map(item => [taipei.format(new Date(item.at)), names.get(item.source) ?? item.source,
      decimals.format(item.ratio), `${decimals.format(item.share * 100)}%`, item.leads ? '是' : '—']));
}

function renderArchive() {
  const controls = get('live-monitor-controls');
  const note = get('live-monitor-note');
  get('monitor-replay').hidden = !archive;
  get('live-monitor-comparison').hidden = !archive;
  controls.hidden = note.hidden = !archive;
  if (!archive) {
    status.textContent = archiveError ? '2020 回放資料暫時無法載入。' : '載入 2020 報票資料…';
    get('live-monitor-votes').replaceChildren();
    voteBoardKey = undefined;
    return;
  }

  const slot = archive.slots[Number(timeline.value)];
  get<HTMLOutputElement>('monitor-clock').value = slot.time;
  timeline.setAttribute('aria-valuetext', slot.time);
  status.textContent = '2020 年 1 月 11 日・歷史回放・臺灣時間';
  note.replaceChildren('各台登錄時間逐列顯示。 ', evidenceLink(archive.official.url, '中選會正式結果 ↗'));
  get('monitor-comparison-note').textContent = '以公視存檔的十分鐘時段比較各來源。中選會原始資料保留在上表。';
  const choices = Object.keys(archive.official.votes);
  const names = new Map(archive.sources.map(source => [source.id, source.name]));
  const raceId = '2020-president';
  options(raceInput, [[raceId, '總統・全臺']]);
  options(choiceInput, choices.map(choice => [choice, choice]));
  const date = archive.electionDate;
  const readings: LiveReading[] = slot.readings.map(row => ({
    source: row.sourceId, raceId, capturedAt: new Date(`${date}T${row.recordedAt}+08:00`).toISOString(), votes: row.votes,
  }));
  renderVoteBoard(raceId, choices, readings, names, slot.archiveUrl);
  const samples = archive.slots.slice(0, Number(timeline.value) + 1).flatMap(item => item.readings
    .filter(row => !row.sourceId.startsWith('cec-')).map(row => ({
      source: row.sourceId, raceId, capturedAt: new Date(`${date}T${item.time}:00+08:00`).toISOString(), votes: row.votes,
    })));
  renderTrend(samples, choices, names);
}

function renderLive() {
  get('monitor-replay').hidden = true;
  const note = get('live-monitor-note');
  note.textContent = '畫面 OCR 待複核。每個來源保留最近一次讀值，缺值留白。';
  const contests = snapshot?.contests ?? [];
  get('live-monitor-controls').hidden = note.hidden = !contests.length;
  get('live-monitor-comparison').hidden = !contests.length;
  get('monitor-comparison-note').textContent = '以擷取時間分組，比較同一時段完整顯示所有候選人或選項的來源。';
  status.textContent = '2026 年 11 月 28 日・即時報票';
  options(raceInput, contests.map(contest => [contest.id, contest.label]));
  const race = contests.find(contest => contest.id === raceInput.value);
  if (!race || !snapshot) {
    voteBoardKey = undefined;
    const link = node('a', '查看 2020 真實票數');
    link.href = '?year=2020#live-monitor';
    get('live-monitor-votes').replaceChildren(node('p', '2026 目前沒有已辨識的票數。'), link);
    return;
  }
  options(choiceInput, race.choices.map(choice => [choice, choice]));
  const names = new Map(snapshot.sources.map(source => [source.id, source.name]));
  const bySource = new Map(snapshot.latest.filter(reading => reading.raceId === race.id).map(reading => [reading.source, reading]));
  const readings = snapshot.sources.flatMap(({ id }) => bySource.get(id) ?? []);
  renderVoteBoard(race.id, race.choices, readings, names);
  renderTrend(snapshot.samples.filter(reading => reading.raceId === race.id), race.choices, names);
}

function render() {
  const liveStatus = get('monitor-live-status');
  if (snapshot) {
    const { sources, generatedAt, scheduledStart } = snapshot;
    const upcoming = scheduledStart && Date.parse(scheduledStart) > Date.now();
    liveStatus.textContent = upcoming
      ? `2026 即時採集預定 ${taipei.format(new Date(scheduledStart))} 開始（臺灣時間）。`
      : `2026 資料更新於 ${taipei.format(new Date(generatedAt))}（臺灣時間）。待辨識 ${count.format(snapshot.pending)} 張${snapshot.deferred ? `，另有 ${count.format(snapshot.deferred)} 張留待離線辨識` : ''}。`;
    const detail = get('live-monitor-sources');
    detail.hidden = false;
    const summary = detail.querySelector('summary');
    if (summary) summary.textContent = '2026 來源擷取狀態';
    renderTable(get('live-monitor-source-rows'), ['來源', '狀態', '最後擷取', '已辨識／截圖', '辨識錯誤'], sources.map(source => [
      source.name, [states[source.state], source.reason].filter(Boolean).join(' · '),
      source.lastCapture ? taipei.format(new Date(source.lastCapture)) : '—',
      `${source.analyzed}／${source.frames}`, String(source.errors),
    ]));
  }
  if (yearInput.value === '2026') renderLive();
  else renderArchive();
}

async function refresh() {
  try {
    const response = await fetch('./live-monitor.json', { cache: 'no-store', signal: AbortSignal.timeout(4500) });
    if (!response.ok) throw new Error(String(response.status));
    const result: LiveSnapshot = await response.json();
    if (result.mode !== 'replay' && result.mode !== 'live') throw new Error('Invalid monitor mode');
    snapshot = result;
    hasLocalEvidence = response.headers.get('X-Tally-Local-Evidence') === '1';
    if (!yearLocked && result.mode === 'live' && result.latest.length) yearInput.value = '2026';
    render();
  } catch {
    get('monitor-live-status').textContent = snapshot ? '2026 資料連線暫停，保留上次接收結果。' : '2026 採集狀態暫時無法載入。';
  } finally {
    setTimeout(refresh, snapshot ? 5000 : 15000);
  }
}

yearInput.addEventListener('change', () => {
  yearLocked = true;
  stopPlayback();
  render();
  const url = new URL(location.href);
  url.searchParams.set('year', yearInput.value);
  history.replaceState(null, '', url);
});
timeline.addEventListener('input', () => { yearLocked = true; stopPlayback(); render(); });
play.addEventListener('click', () => {
  yearLocked = true;
  if (playback !== undefined) { stopPlayback(); return; }
  if (timeline.value === timeline.max) { timeline.value = '0'; render(); }
  play.textContent = '暫停';
  playback = window.setInterval(() => {
    timeline.stepUp();
    render();
    if (timeline.value === timeline.max) stopPlayback();
  }, 1250);
});
raceInput.addEventListener('change', () => { yearLocked = true; render(); });
choiceInput.addEventListener('change', () => { yearLocked = true; render(); });
metricInput.addEventListener('change', () => { yearLocked = true; render(); });
render();
void refresh();
void loadArchive();
void renderReplayDrill();
