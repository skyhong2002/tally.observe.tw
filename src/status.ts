import { compareChannelStacks, channelBridges, channelStacks } from './channel-stacks.ts';
import type { StackPoint } from './channel-stacks.ts';
import { cadenceCoverage, cadenceEnd, cadenceStart, cadences, districtStatus, frameScreenshot, groupCadence, minuteLabel, minuteOf, nearestReading } from './cadence.ts';
import type { CadenceData, CadenceFrame } from './cadence.ts';
import { seconds, statusNames, targets, timestamp, validate } from './replay.ts';
import type { Observation, Replay, Source, SourceKind } from './replay.ts';
import {
  assembleEditions, availabilityNames, evidenceLink, fiveMinuteChanges, kinds, phases,
  officialReports, readEditions, reviewedTallySeries, sourceAvailability, sourceKind, sourceLink,
} from './research.ts';
import type { AuditFrame, District, Edition, Year } from './research.ts';
import { renderMonitor } from './monitor.ts';

function byId<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}

const districtSelect = byId<HTMLSelectElement>('district');
const candidateSelect = byId<HTMLSelectElement>('candidate');
const sourceSelect = byId<HTMLSelectElement>('source');
const cadenceStep = byId<HTMLSelectElement>('cadence-step');
const cadenceSlot = byId<HTMLSelectElement>('cadence-slot');
const stackMetric = byId<HTMLSelectElement>('stack-metric');
const metricSelect = byId<HTMLSelectElement>('metric');
const yearButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-year]'));
const format = new Intl.NumberFormat('zh-TW');
const signed = new Intl.NumberFormat('zh-TW', { signDisplay: 'exceptZero' });
const taiwanTime = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function svg(tag: string, attributes: Record<string, string | number> = {}, text?: string) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  if (text) node.textContent = text;
  return node;
}

function external(url: string, label: string) {
  const link = element('a', label);
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function offsetLabel(offset: number) {
  const minute = Math.floor(offset / 60);
  const secs = String(offset % 60).padStart(2, '0');
  return minute < 60 ? `${minute}:${secs}` : `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, '0')}:${secs}`;
}

function capturedLabel(value: string | undefined) {
  return value === undefined ? '未記錄' : taiwanTime.format(new Date(value));
}

function shortTime(value: string) {
  return value.endsWith(':00') ? value.slice(0, 5) : value;
}

function observationId(source: string, target: string) {
  return `frame-${source}-${target.replaceAll(':', '')}`;
}

function field(label: string, value: string) {
  const item = element('div');
  item.append(element('dt', label), element('dd', value));
  return item;
}

const channelLogoIds = new Set(['ttv', 'ctv', 'cec', 'tvbs', 'cts', 'setn', 'ctinews', 'ebc-news', 'global-news', 'era', 'nexttv']);
const channelColors: Record<string, string> = {
  ttv: '#f0a675', ctv: '#76dbc7', cec: '#b4b7ff',
  tvbs: '#eb83b3', cts: '#79baff', setn: '#f48d91', ctinews: '#c9d577',
  'ebc-news': '#eac157', 'global-news': '#69c9ec', era: '#a3d78c', nexttv: '#e0a0f1',
};
const additionalChannelColors = ['#d6b672', '#a2bcff', '#b5d79b', '#ed9bad', '#e3b3fc'];
const shareFormat = new Intl.NumberFormat('zh-TW', { style: 'percent', maximumFractionDigits: 1 });

type Reading = { second: number; clock: string; value: string; label: string; href: string; open?: () => void };
type Channel = { source: Source; color: string; dash?: string; readings: Reading[] };
type Pick = 'all' | 'compact' | Set<string>;

const narrow = matchMedia('(max-width: 40rem)');
// Rotation keeps the channels already on screen, so the phone default is decided once.
const startPick: Pick = narrow.matches ? 'compact' : 'all';
const compactLimit = 3;
const readingWindow = 5;
let picked: Pick | undefined;

function readPick(value: string | null): Pick | undefined {
  if (!value) return;
  if (value === 'all' || value === 'compact') return value;
  return new Set(value === 'none' ? [] : value.split(','));
}

function compactChannels(channels: Channel[]) {
  const ranked = [...channels].sort((a, b) => b.readings.length - a.readings.length);
  const first = ranked.find(({ source }) => sourceKind(source) === 'official') ?? ranked[0];
  return [first, ranked.find(channel => channel !== first)!].map(({ source }) => source.id);
}

function visibleChannels(channels: Channel[]) {
  const ids = channels.map(({ source }) => source.id);
  if (ids.length < 2) return new Set(ids);
  let choice = picked ?? startPick;
  if (choice instanceof Set) {
    const chosen = choice;
    const kept = ids.filter(id => chosen.has(id));
    if (kept.length || !chosen.size) return new Set(kept);
    choice = startPick;
  }
  return new Set(choice === 'all' || ids.length <= compactLimit ? ids : compactChannels(channels));
}

function follow(link: HTMLElement | SVGElement, reading: Reading) {
  link.setAttribute('href', reading.href);
  if (reading.href.startsWith('#')) {
    link.removeAttribute('target');
    link.removeAttribute('rel');
  } else {
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
  }
  link.onclick = reading.open ? event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    reading.open!();
  } : null;
}

const searchable = (value: string) => value.normalize('NFKC').toLowerCase().replaceAll(',', '').replaceAll('臺', '台');

/** Every space-separated term must match, so 「中視 17:05」 finds one channel at one time. */
function listSearch(list: HTMLElement, hint: string) {
  const input = element('input', undefined, 'list-search');
  input.type = 'search';
  input.placeholder = '例如 中視 17:05';
  input.setAttribute('aria-label', `${hint}，可用空格合併條件`);
  const count = element('span');
  count.setAttribute('role', 'status');
  const apply = () => {
    const terms = searchable(input.value).split(/\s+/).filter(Boolean);
    let matches = 0;
    for (const item of list.querySelectorAll<HTMLElement>(':scope > li')) {
      const text = searchable(item.textContent ?? '');
      item.hidden = !terms.every(term => text.includes(term));
      if (!item.hidden) matches++;
    }
    count.textContent = terms.length ? `符合 ${format.format(matches)} 筆` : '';
    list.scrollTop = 0;
  };
  input.addEventListener('input', apply);
  return { input, count, apply };
}

// Every sample at touch size, including overlapping points and channels left out of the overlay.
// Keyboard users reach the list in one tab stop.
function pointList(channels: Channel[]) {
  const readings = channels.flatMap(channel => channel.readings);
  const details = element('details', undefined, 'point-list');
  details.append(element('summary', `逐筆查閱・全部 ${format.format(readings.length)} 筆`));
  details.addEventListener('toggle', () => {
    if (!details.open || details.querySelector('ol')) return;
    const list = element('ol');
    for (const reading of readings) {
      const item = element('li');
      const link = element('a', reading.label);
      follow(link, reading);
      item.append(link);
      list.append(item);
    }
    const { input, count } = listSearch(list, '查找頻道、時間或票數');
    details.append(input, count, list);
  });
  return details;
}

function actionButton(label: string, act: (button: HTMLButtonElement) => void) {
  const button = element('button', label);
  button.type = 'button';
  button.addEventListener('click', () => act(button));
  return button;
}

/** One chart, its readings at the shared minute, and the evidence panel both of them open. */
function readingBoard(ids: { chart: string; key: string; options: string; count: string; panel: string; proof: string }) {
  const chart = byId(ids.chart), key = byId(ids.key), summary = byId(ids.count), proof = byId(ids.proof);
  const options = byId<HTMLDetailsElement>(ids.options);
  const rows = new Map<string, { toggle: HTMLButtonElement; evidence: HTMLAnchorElement }>();
  let channels: Channel[] = [];
  let plot: ((visible: Set<string>) => SVGElement) | undefined;
  let opener: Element | null = null;

  const time = element('select');
  for (let minute = cadenceStart; minute < cadenceEnd; minute += 5) time.add(new Option(minuteLabel(minute), String(minute)));
  time.addEventListener('change', () => setMinute(Number(time.value), time));
  const label = element('label', '時刻');
  label.append(time);
  const shots = element('a', '此時段截圖 ↓');
  shots.href = '#cadence';
  const clock = element('div', undefined, 'reading-clock');
  clock.append(label, actionButton('前 5 分', button => setMinute(activeCadenceMinute - 5, button)),
    actionButton('後 5 分', button => setMinute(activeCadenceMinute + 5, button)), shots);

  const all = actionButton('全部', button => pick('all', button));
  const compact = actionButton('精簡 2 台', button => pick('compact', button));
  const presets = element('div', undefined, 'reading-presets');
  presets.setAttribute('role', 'group');
  presets.setAttribute('aria-label', '疊圖頻道');
  presets.append(element('span', '疊圖'), all, compact, actionButton('清空', button => pick(new Set(), button)));

  const caption = element('p', undefined, 'reading-caption');
  const list = element('ul', undefined, 'readings');
  list.setAttribute('aria-label', '各台讀值與疊圖');
  byId(ids.panel).append(clock, presets, caption, list);
  const empty = element('p', '目前沒有疊圖頻道。勾選下方頻道，或按「全部」恢復。', 'stack-empty');
  empty.setAttribute('role', 'status');

  function sync() {
    for (const link of document.querySelectorAll<HTMLElement>(`a[href="#${ids.options}"]`)) link.hidden = !channels.length;
    if (!channels.length) return;
    const visible = visibleChannels(channels);
    const at = minuteLabel(activeCadenceMinute);
    time.value = String(activeCadenceMinute);
    summary.textContent = `${at} 各台讀值・疊圖 ${visible.size} / ${channels.length} 台`;
    all.textContent = `全部 ${channels.length} 台`;
    presets.hidden = channels.length < 2;
    compact.hidden = channels.length <= compactLimit;
    shots.hidden = year !== 2022 || !cadenceData;
    key.replaceChildren();
    for (const { source, color, dash, readings } of channels) {
      const { toggle, evidence } = rows.get(source.id)!;
      toggle.setAttribute('aria-pressed', String(visible.has(source.id)));
      if (visible.has(source.id)) {
        const item = element('span');
        const swatch = svg('svg', { viewBox: '0 0 28 14', 'aria-hidden': 'true' });
        swatch.append(svg('line', { x1: 0, x2: 28, y1: 7, y2: 7, stroke: color, 'stroke-width': 3, ...(dash ? { 'stroke-dasharray': dash } : {}) }));
        item.append(swatch, source.name);
        key.append(item);
      }
      const reading = nearestReading(readings, activeCadenceMinute);
      const drift = Math.floor(reading.second / 60) - activeCadenceMinute;
      const near = Math.abs(drift) <= readingWindow;
      const gap = drift ? [`${drift < 0 ? '早' : '晚'} ${Math.abs(drift)} 分`] : [];
      const action = reading.open ? '查證' : reading.href.startsWith('#') ? '核對 ↓' : '原片 ↗';
      follow(evidence, reading);
      evidence.replaceChildren(element('strong', near ? reading.value : '—'),
        element('small', [near ? reading.clock : `最近 ${reading.clock}`, ...gap, action].join('・')));
      evidence.setAttribute('aria-label', (near ? '' : `${at} 前後五分鐘沒有讀值，最近一筆：`) + [reading.label, ...gap, action].join('・'));
    }
    empty.hidden = visible.size > 0;
    chart.querySelector(':scope > svg')?.replaceWith(plot!(visible));
  }

  function update(next: Channel[], text: (string | Node)[], draw: typeof plot) {
    channels = next;
    plot = draw;
    rows.clear();
    for (const root of [chart, key, list, proof]) root.replaceChildren();
    proof.hidden = true;
    options.hidden = !next.length;
    if (!next.length) return sync();
    caption.replaceChildren(...text, '取最接近所選時刻的原始取樣，不內插。前後五分鐘沒有讀值時標「—」。');
    for (const { source, color } of next) {
      const row = element('li', undefined, 'stack-channel');
      const toggle = actionButton('', button => {
        const visible = visibleChannels(channels);
        if (!visible.delete(source.id)) visible.add(source.id);
        // Keep picks that only the other chart can show.
        if (picked instanceof Set) for (const id of picked) if (!rows.has(id)) visible.add(id);
        pick(visible, button);
      });
      toggle.className = 'stack-toggle';
      toggle.dataset.source = source.id;
      toggle.disabled = next.length < 2;
      toggle.setAttribute('aria-label', `${source.name}疊圖`);
      if (channelLogoIds.has(source.id)) {
        const logo = element('img');
        logo.src = `./logos/${source.id}.png`;
        logo.alt = '';
        toggle.append(logo);
      }
      const stroke = element('span', undefined, 'stack-swatch');
      stroke.style.backgroundColor = color;
      toggle.append(stroke, element('span', source.name));
      const evidence = element('a', undefined, 'reading-value');
      row.append(toggle, evidence);
      const url = sourceLink(source);
      if (url) {
        const replay = external(url, '回放 ↗');
        replay.setAttribute('aria-label', `${source.name}回放 ↗`);
        row.append(replay);
      }
      rows.set(source.id, { toggle, evidence });
      list.append(row);
    }
    chart.append(svg('svg'), empty, pointList(next));
    sync();
  }

  /** Show one sample, then step to its neighbours or return to whatever opened it. */
  function show(source: Source, readings: Reading[], reading: Reading, head: Node[], rest: Node[]) {
    if (!proof.contains(document.activeElement)) opener = document.activeElement;
    const steps = element('div', undefined, 'proof-steps');
    for (const [direction, text] of [[-1, '前一筆'], [1, '後一筆']] as const) {
      let index = readings.indexOf(reading) + direction;
      while (readings[index] && !readings[index].open) index += direction;
      const target = readings[index];
      const button = actionButton(target ? `${text} ${target.clock}` : `沒有${text}`, () => {
        target.open!();
        proof.querySelector<HTMLButtonElement>(`[data-step="${direction}"]:enabled`)?.focus({ preventScroll: true });
      });
      button.dataset.step = String(direction);
      button.disabled = !target;
      steps.append(button);
    }
    steps.append(actionButton('收合證據，返回', () => {
      const visibleOpener = opener instanceof HTMLAnchorElement && opener.getClientRects().length ? opener : undefined;
      proof.hidden = true;
      if (!visibleOpener) options.open = true;
      const target = visibleOpener ?? rows.get(source.id)?.evidence;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'nearest' });
    }));
    proof.replaceChildren(...head, steps, ...rest);
    proof.dataset.source = source.id;
    proof.hidden = false;
    proof.focus({ preventScroll: true });
    proof.scrollIntoView({ block: 'nearest' });
  }

  return { sync, update, show, options };
}

const stackBoard = readingBoard({ chart: 'plate', key: 'stack-key', options: 'stack-options', count: 'stack-count', panel: 'stack-legend', proof: 'stack-proof' });
const curveBoard = readingBoard({ chart: 'chart', key: 'legend', options: 'curve-options', count: 'curve-count', panel: 'curve-readings', proof: 'chart-proof' });
curveBoard.options.open = !narrow.matches;

// Only redraw SVG geometry on rotation. Keep focus, open lists and players intact.
narrow.addEventListener('change', () => {
  for (const board of [stackBoard, curveBoard]) board.sync();
});

/** Safari has no scroll anchoring: keep the used control in place when content above it changes height. */
function keepPlace(control: Element, change: () => void) {
  const top = control.getBoundingClientRect().top;
  change();
  if (!CSS.supports('overflow-anchor', 'auto')) scrollBy(0, control.getBoundingClientRect().top - top);
}

function pick(next: Pick, control: Element) {
  picked = next;
  keepPlace(control, () => {
    for (const board of [stackBoard, curveBoard]) board.sync();
  });
  persistUrl();
}

/** Readings and screenshots share one minute, so a number and its frames never drift apart. */
function setMinute(minute: number, control: Element) {
  activeCadenceMinute = Math.min(cadenceEnd - 5, Math.max(cadenceStart, minute));
  keepPlace(control, () => {
    renderCadence(year, view.district, view.sources);
    for (const board of [stackBoard, curveBoard]) board.sync();
  });
  persistUrl();
}

function previewStack(point: StackPoint, source: Source, readings: Reading[], reading: Reading) {
  const clock = chartClock[point.clockBasis];
  const title = element('strong', `${source.name}・${point.clock}・${clock}`);
  const summary = element('p', `共同候選人小計 ${format.format(point.total)} 票・${chartReview[point.review]}`);
  const candidates = element('ul', undefined, 'stack-candidates');
  for (const { name, votes } of point.bands) {
    const percent = point.total ? `（${shareFormat.format(votes / point.total)}）` : '';
    candidates.append(element('li', `${name} ${format.format(votes)} 票${percent}`, name === activeCandidate ? 'current-candidate' : undefined));
  }
  const rest: Node[] = [];
  const screenshot = frameScreenshot(point.href, frameImages);
  if (screenshot) {
    const image = element('img');
    image.src = screenshot;
    image.alt = `${source.name} ${point.clock} 的票數畫面`;
    const anchor = external(screenshot, '');
    anchor.append(image);
    rest.push(anchor);
  }
  if (!screenshot) rest.push(element('p', '這筆取樣沒有存檔截圖，可回原影片核對。', 'caption'));
  rest.push(external(point.href, '回到原影片 ↗'));
  const link = new URL(point.href);
  const videoId = link.searchParams.get('v') ?? '';
  const time = link.searchParams.get('t')?.match(/^(\d+)s$/)?.[1];
  if (link.hostname === 'www.youtube.com' && /^[\w-]{11}$/.test(videoId) && time !== undefined) {
    rest.push(showPlayer({ ...source, videoId }, Number(time)));
  }
  stackBoard.show(source, readings, reading, [title, summary, candidates], rest);
}

function timeCursor(x: (second: number) => number, first: number, last: number, top: number, bottom: number) {
  const mark = svg('g', { 'aria-hidden': 'true' });
  const second = activeCadenceMinute * 60;
  if (second < first || second > last) return mark;
  const cx = x(second);
  mark.append(svg('line', { x1: cx, x2: cx, y1: top - 5, y2: bottom, class: 'time-cursor' }),
    svg('text', { x: cx, y: top - 8, class: 'time-label', 'text-anchor': cx - x(first) < 30 ? 'start' : x(last) - cx < 30 ? 'end' : 'middle' },
      minuteLabel(activeCadenceMinute)));
  return mark;
}

function timeTicks(first: number, last: number) {
  if (narrow.matches) {
    const middle = Math.round((first + last) / 120) * 60;
    return last === first ? [first] : [first, middle, last];
  }
  const tick = ([5, 10, 15, 20, 30, 60, 120, 240].find(minutes => minutes * 60 * 7 >= last - first) ?? 240) * 60;
  const ticks = [];
  for (let second = Math.ceil(first / tick) * tick; second <= last; second += tick) ticks.push(second);
  return ticks;
}

function drawStacks(district: District | undefined, sources: Source[], candidate: string) {
  const note = byId('stack-note');
  const metric = stackMetric.value === 'share' ? 'share' : 'votes';
  const date = district?.replay?.date ?? (district?.id.startsWith('2022-') ? district.id.slice(0, 10) : '');
  byId('plate-date').textContent = date;
  byId('stack-context').textContent = district ? `${district.name}・${district.election}・共同候選人堆疊，不隨候選人選項改變` : '';

  const replaySources = district?.replay?.sources ?? [];
  const original = replaySources.map(source => channelStacks(district, source, 'votes')).filter(groups => groups.length);
  const fixed = original.length ? compareChannelStacks(original, 'votes').candidates : undefined;
  const replayOrder = new Map(replaySources.map((source, index) => [source.id, index]));
  const ordered = [...sources].sort((a, b) => (replayOrder.get(a.id) ?? Infinity) - (replayOrder.get(b.id) ?? Infinity));
  const recorded = ordered.map(source => ({ source, groups: channelStacks(district, source, 'votes') }))
    .filter(({ groups }) => groups.length);
  const { matches, candidates } = compareChannelStacks(recorded.map(({ groups }) => groups), metric, fixed?.length ? fixed : undefined);
  const catalog = recorded.map(({ source }, index) => ({
    source, groups: matches[index],
    color: channelColors[source.id] ?? additionalChannelColors[index % additionalChannelColors.length],
  })).filter(({ groups }) => groups.length);
  const observed = matches.flat(2);
  const scope = candidates.length ? `共同候選人 ${candidates.join('、')}。` : '';
  note.textContent = `${scope}各頻道按自己的畫面鐘出點，圓點可回查截圖。` +
    (metric === 'share' ? ' 比例以共同候選人小計為分母。' : '');
  note.textContent += ' 虛線只跨越兩筆可比較的取樣。';

  const shown = candidates.includes(candidate) ? candidate : metric === 'share' ? candidates[0] : undefined;
  const unit = metric === 'share' ? '得票比例' : '票數';
  const valueOf = (point: StackPoint) => {
    const votes = point.bands.find(({ name }) => name === shown)?.votes;
    if (votes === undefined) return `${format.format(point.total)} 票`;
    return metric === 'votes' ? `${format.format(votes)} 票` : point.total ? shareFormat.format(votes / point.total) : '—';
  };
  const labelOf = (point: StackPoint, source: Source) => {
    const votes = point.bands.map(({ name, votes }) => `${name} ${format.format(votes)} 票`).join('、');
    return `${source.name}・${point.clock}・${chartClock[point.clockBasis]}・共同候選人小計 ${format.format(point.total)} 票・${votes}`;
  };
  const byPoint = new Map<StackPoint, Reading>();
  const channels = catalog.map(({ source, groups, color }): Channel => {
    const readings: Reading[] = [];
    for (const point of groups.flat()) {
      const reading: Reading = {
        second: point.second, clock: point.clock, value: valueOf(point), label: labelOf(point, source), href: point.href,
        open: () => previewStack(point, source, readings, reading),
      };
      readings.push(reading);
      byPoint.set(point, reading);
    }
    return { source, color, readings };
  });
  const caption: (string | Node)[] = [];
  if (candidate && shown === candidate) caption.push(`讀值列 ${candidate} 的${unit}。`);
  else {
    caption.push(`${candidate ? `${candidate}不在各台共同候選人之列，` : ''}讀值改列${shown ? `${shown}的${unit}` : '共同候選人小計'}。`);
    if (candidate) {
      const link = element('a', `查 ${candidate} 的各台讀值 ↓`);
      link.href = '#curve';
      link.addEventListener('click', () => { curveBoard.options.open = true; });
      caption.push(link, ' ');
    }
  }

  stackBoard.update(channels, caption, visible => {
    const series = catalog.filter(({ source }) => visible.has(source.id));
    const layers = new Map(series.map(({ source }) => [source.id, { lines: svg('g'), points: svg('g') }]));
    const board = svg('svg', { viewBox: narrow.matches ? '0 0 380 306' : '0 0 960 320', role: 'group', 'aria-label': '各頻道候選人堆疊折線圖' });
    const left = 81, right = narrow.matches ? 348 : 918, top = 20, bottom = 266;
    const times = observed.map(point => point.second);
    const first = Math.floor(Math.min(...times) / 300) * 300;
    const last = Math.max(first + 300, Math.ceil(Math.max(...times) / 300) * 300);
    const { upper, step } = metric === 'share' ? { upper: 1, step: .25 } : scaleFor(observed.map(point => point.total));
    const x = (t: number) => left + (t - first) / (last - first) * (right - left);
    const y = (n: number) => bottom - n / upper * (bottom - top);
    for (let value = 0; value <= upper; value += step) {
      board.append(svg('line', { x1: left, x2: right, y1: y(value), y2: y(value), class: 'stack-grid' }),
        svg('text', { x: left - 12, y: y(value) + 4, 'text-anchor': 'end' }, (metric === 'share' ? shareFormat : format).format(value)));
    }
    for (const second of timeTicks(first, last)) {
      board.append(svg('text', { x: x(second), y: bottom + 23, 'text-anchor': 'middle' }, minuteLabel(second / 60)));
    }
    board.append(timeCursor(x, first, last, top, bottom));
    for (const { source, groups, color } of series) for (const bridge of channelBridges(groups, metric).filter(item => !item.common)) {
      const line = svg('line', {
        x1: x(bridge.from.second), y1: y(bridge.start), x2: x(bridge.to.second), y2: y(bridge.end),
        stroke: color, 'stroke-width': bridge.edge ? 2.3 : 1.1,
        'stroke-dasharray': bridge.common ? '2 5' : '6 4', 'stroke-opacity': bridge.edge ? .82 : .42,
        class: 'stack-bridge', 'data-source': source.id,
      });
      line.append(svg('title', {}, `${source.name}・${bridge.from.clock}–${bridge.to.clock}・${bridge.common ? '共同候選人小計' : '兩筆取樣之間的連線'}`));
      layers.get(source.id)!.lines.append(line);
    }
    for (const { source, groups, color } of series) for (const group of groups) {
      const { lines, points } = layers.get(source.id)!;
      if (group.length > 1) for (const [index] of group[0].bands.entries()) {
        const high = group.map(point => `${x(point.second)},${y(point.bands[index].upper)}`);
        const low = group.map(point => `${x(point.second)},${y(point.bands[index].lower)}`).reverse();
        const edge = index === group[0].bands.length - 1;
        lines.append(svg('polygon', { points: [...high, ...low].join(' '), fill: color, opacity: 0.045 + (index % 3) * 0.03 }),
          svg('polyline', { points: high.join(' '), fill: 'none', stroke: color,
            'stroke-width': edge ? 2.8 : 1.3, 'stroke-opacity': edge ? 1 : 0.65 }));
      }
      for (const point of group) {
        const reading = byPoint.get(point)!;
        const item = svg('a', { tabindex: -1, 'aria-label': reading.label });
        follow(item, reading);
        const cx = x(point.second);
        const topY = y(point.bands.at(-1)!.upper);
        item.append(svg('title', {}, reading.label));
        for (const [index, band] of point.bands.entries()) {
          const edge = index === point.bands.length - 1;
          const marker = svg('circle', { cx, cy: y(band.upper), r: edge ? 4.3 : 2.1,
            fill: edge && point.clockBasis === 'ocr' ? '#171d29' : color, stroke: color, 'stroke-width': 1.5 });
          marker.append(svg('title', {}, `${source.name}・${point.clock}・${band.name} ${format.format(band.votes)} 票${point.total ? `（${shareFormat.format(band.votes / point.total)}）` : ''}`));
          item.append(marker);
        }
        if (group.length === 1) {
          item.prepend(svg('line', { x1: cx, x2: cx, y1: bottom, y2: topY, stroke: color, 'stroke-opacity': 0.42, 'stroke-width': 2 }));
        }
        points.append(item);
      }
    }
    for (const { lines } of layers.values()) board.append(lines);
    for (const { points } of layers.values()) board.append(points);
    return board;
  });
  if (!catalog.length) {
    const empty = element('p', !recorded.length ? '此選區與來源尚無已複核的開票票數。'
      : metric === 'share' && candidates.length ? '共同候選人尚無可計算比例的票數。'
        : '所選頻道尚無可比較的共同候選人畫面。', 'stack-empty');
    empty.setAttribute('role', 'status');
    byId('plate').append(empty);
  }
}

function showPlayer(source: Source, offset: number) {
  const details = element('details', undefined, 'player');
  details.append(element('summary', '在此播放這一格'));
  details.addEventListener('toggle', () => {
    if (!details.open || details.querySelector('iframe')) return;
    const frame = element('iframe');
    const url = new URL(`https://www.youtube-nocookie.com/embed/${source.videoId}`);
    url.searchParams.set('start', String(offset));
    frame.src = url.href;
    frame.title = `${source.name}回放 ${offsetLabel(offset)}`;
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    frame.allowFullscreen = true;
    details.append(frame, element('p', '若播放受限，可用上方連結開啟原始回放。', 'caption'));
  });
  return details;
}

function auditLabel(frame: AuditFrame) {
  return frame.basis === 'human' ? '人工目視複核' : frame.basis === 'model' ? '模型目視複核' : 'OCR 候補・待複核';
}

function auditClock(frame: AuditFrame) {
  if (frame.screenClock) return `畫面鐘 ${frame.screenClock}（${frame.screenClockBasis === 'reviewed' ? '已複核' : 'OCR'}）`;
  return frame.estimatedTime ? `平台推算 ${frame.estimatedTime}` : '畫面時間未定位';
}

function sourceCard(source: Source, replay: Replay | undefined, candidate: string, auditFrame?: AuditFrame) {
  const card = element('article', undefined, 'source-card');
  card.id = `origin-${source.id}`;
  card.tabIndex = -1;
  const title = element('div', undefined, 'source-title');
  const availability = sourceAvailability(source);
  title.append(element('h4', source.name), element('span', availabilityNames[availability], `source-state ${availability}`));
  card.append(title);
  if (source.checkedAt) card.append(element('p', `可用狀態確認於 ${capturedLabel(source.checkedAt)}`, 'checked'));
  if (source.note) card.append(element('p', source.note, 'source-note'));
  const entries = replay?.observations.filter(entry => entry.source === source.id)
    .sort((a, b) => b.target.localeCompare(a.target)) ?? [];
  const checked = entries[0];
  const readable = entries.find(entry => entry.status === 'observed' && (!candidate || Object.hasOwn(entry.votes!, candidate))) ??
    entries.find(entry => entry.status === 'observed');
  const frame = readable ?? entries.find(entry => evidenceLink(source, entry));
  const panel = element('div', undefined, 'source-frame');
  if (frame) {
    const clocks = element('dl', undefined, 'frame-clocks');
    clocks.append(field('畫面時間', frame.screenTime ?? '未顯示'),
      field('回放定位', frame.offsetSeconds === undefined ? '—' : offsetLabel(frame.offsetSeconds)),
      field('我方觀測', capturedLabel(frame.capturedAt)));
    panel.append(element('p', readable ? '最近可讀的畫面' : '最近可回查的畫面', 'frame-label'), clocks);
    if (frame.votes) {
      const votes = element('ul', undefined, 'frame-votes');
      for (const [name, count] of Object.entries(frame.votes)) {
        const item = element('li');
        if (name === candidate) item.className = 'current-candidate';
        const label = `${name} ${format.format(count)}`;
        item.append(external(evidenceLink(source, frame, name)!, label));
        votes.append(item);
      }
      panel.append(votes);
    }
    if (checked && checked !== frame) {
      const update = element('p', `最新取樣紀錄 ${shortTime(checked.target)}・${statusNames[checked.status]} `, 'frame-update');
      const link = evidenceLink(source, checked);
      if (link) update.append(external(link, '回查 ↗'));
      panel.append(update);
    }
  } else if (auditFrame) {
    panel.append(element('p', auditLabel(auditFrame), 'frame-label'),
      element('p', auditClock(auditFrame)),
      external(auditFrame.url, '查看研究取樣畫面 ↗'));
  } else {
    panel.append(element('p', checked ? `${shortTime(checked.target)}・${statusNames[checked.status]}` : '所選選區尚無可回查的畫面。', 'frame-label'));
    if (checked?.screenTime || checked?.capturedAt) {
      const clocks = element('dl', undefined, 'frame-clocks');
      clocks.append(field('畫面時間', checked.screenTime ?? '未顯示'), field('我方觀測', capturedLabel(checked.capturedAt)));
      panel.append(clocks);
    }
    if (checked?.note) panel.append(element('p', checked.note));
  }
  card.append(panel);
  const links = element('div', undefined, 'source-links');
  const original = sourceLink(source);
  if (original) links.append(external(original, '來源原頁 ↗'));
  const proof = frame && evidenceLink(source, frame);
  if (proof) links.append(external(proof, frame.evidenceUrl ? '查看當次證據 ↗' : '跳至回放畫面 ↗'));
  if (document.getElementById(`shot-${source.id}`)) links.append(jumpLink('所選時段截圖 ↑', `shot-${source.id}`));
  if (!byId('source-jump').hidden) links.append(jumpLink('來源清單 ↑', 'source-jump'));
  if (links.childElementCount) card.append(links);
  card.dataset.frame = frame || auditFrame ? '有可回查畫面' : '無可回查畫面';
  if (source.videoId && frame?.offsetSeconds !== undefined) card.append(showPlayer(source, frame.offsetSeconds));
  return card;
}

function listSources(
  sources: Source[], replay: Replay | undefined, candidate: string, filtered: boolean, audit?: District['audit'],
) {
  const groups = byId('source-groups');
  groups.replaceChildren();
  const jumps: Parameters<typeof listJumps>[1] = [];
  byId('source-jump').hidden = sources.length < 2;
  const categories: (SourceKind | undefined)[] = ['media-web', 'tv-live', 'official'];
  if (sources.some(source => sourceKind(source) === undefined)) categories.push(undefined);
  for (const category of categories) {
    const matching = sources.filter(source => sourceKind(source) === category);
    if (filtered && !matching.length) continue;
    const section = element('div', undefined, 'source-group');
    section.append(element('h3', category === undefined ? '來源類型待確認' : kinds[category]));
    if (!matching.length) {
      section.append(element('p', '這個年度尚無公開來源。', 'group-empty'));
    } else {
      const cards = element('div', undefined, 'source-cards');
      for (const source of matching) {
        const frames = audit?.frames.filter(frame => frame.source === source.id) ?? [];
        const latest = frames.filter(frame => frame.basis !== 'ocr-proposal').at(-1) ?? frames[0];
        const card = sourceCard(source, replay, candidate, latest);
        jumps.push({ id: card.id, name: source.name, state: card.dataset.frame! });
        cards.append(card);
      }
      section.append(cards);
    }
    groups.append(section);
  }
  listJumps(byId('source-jump'), jumps);
}

const auditSearch = listSearch(byId('audit-frames'), '查找來源、時間或票數欄');
byId('audit-frames').before(auditSearch.input, auditSearch.count);

function listAudit(audit: District['audit'], sources: Source[], candidate: string, sourceId: string) {
  byId('audit-link').hidden = byId('audit').hidden = audit === undefined;
  if (!audit) return;
  const names = new Map(sources.map(source => [source.id, source.name]));
  const frames = audit.frames.filter(frame => !sourceId || frame.source === sourceId);
  const summary = byId('audit-summary');
  summary.textContent = sourceId
    ? frames.length ? `所選來源有 ${frames.length} 筆可回查畫面。` : '所選來源尚無可回查畫面。'
    : audit.sourceCount
      ? `${audit.reviewedSourceCount} 個來源有目視複核，${audit.sourceCount} 個來源出現候補或已複核的票數欄。`
      : '這個選區尚未在研究樣本中辨識到票數欄。';
  byId('audit-detail').hidden = frames.length === 0;
  byId('audit-count').textContent = `畫面與複核依據・${format.format(frames.length)} 筆`;
  const list = byId('audit-frames');
  list.replaceChildren();
  for (const frame of frames) {
    const row = element('li');
    const label = element('strong', `${names.get(frame.source) ?? frame.source}・${auditLabel(frame)}`);
    const position = frame.offsetSeconds === undefined ? '跳至回放畫面' : `回放 ${offsetLabel(frame.offsetSeconds)}`;
    row.append(label, external(frame.url, position + ' ↗'));
    const screenshot = frameScreenshot(frame.url, frameImages);
    if (screenshot) row.append(external(screenshot, '截圖 ↗'));
    const panel = frame.panel ? `｜票數欄 ${frame.panel}` : '';
    row.append(element('p', `${auditClock(frame)}｜我方擷取 ${capturedLabel(frame.capturedAt)}${panel}`, 'caption'));
    const votes = candidate && frame.votes ? frame.votes[candidate] : undefined;
    if (votes !== undefined) row.append(element('p', `${candidate} ${format.format(votes)} 票`));
    list.append(row);
  }
  auditSearch.apply();
}

const cadenceClock = { 'reviewed-clock': '畫面鐘', 'ocr-clock': '畫面鐘（OCR）', estimated: '平台推算', undetermined: '畫面時間待定位' };

function frameCaption(frame: CadenceFrame, district: string) {
  const match = districtStatus(frame, district);
  const state = match === 2 ? '所選選區已複核'
    : match === 1 ? '所選選區候補・待複核' : '這張畫面未確認所選選區';
  return `${frame.time ? frame.time + '・' : ''}${cadenceClock[frame.basis]}・回放 ${offsetLabel(frame.offset)}・${state}`;
}

function cadenceMedia(frame: CadenceFrame, source: Source, district: string) {
  const url = timestamp({ ...source, videoId: frame.video }, frame.offset);
  const screenshot = frameScreenshot(url, frameImages);
  const figure = element('figure', undefined, 'cadence-frame');
  const description = frameCaption(frame, district);
  if (screenshot) {
    const link = external(screenshot, '');
    const image = element('img');
    image.src = screenshot;
    image.alt = `${source.name} ${description}`;
    image.loading = 'lazy';
    image.addEventListener('error', () => link.replaceWith(element('p', '截圖無法載入，可回到原影片。', 'caption')), { once: true });
    link.append(image);
    figure.append(link);
  } else {
    figure.append(element('p', '此截圖未附在這份建置，可回到原影片。', 'caption'));
  }
  const caption = element('figcaption', description);
  caption.append(external(url, '回到影片 ↗'));
  figure.append(caption);
  return figure;
}

function listCadenceFrames(frames: CadenceFrame[], source: Source, district: string, label: string) {
  const details = element('details');
  const list = element('ul');
  for (const frame of frames) {
    const item = element('li');
    const video = timestamp({ ...source, videoId: frame.video }, frame.offset);
    const screenshot = frameScreenshot(video, frameImages);
    item.append(external(video, frameCaption(frame, district) + ' ↗'));
    if (screenshot) item.append(external(screenshot, '截圖 ↗'));
    list.append(item);
  }
  details.append(element('summary', label), list);
  return details;
}

function slotState(frames: CadenceFrame[], district: string) {
  if (frames.some(frame => frame.basis !== 'estimated' && districtStatus(frame, district) === 2)) return { state: 'verified', label: '所選選區已複核', short: '已複核' };
  if (frames.some(frame => districtStatus(frame, district) > 0)) return { state: 'proposed', label: '所選選區候補', short: '候補' };
  return frames.length ? { state: 'available', label: '有其他或尚未辨識的畫面', short: '其他畫面' }
    : { state: 'missing', label: '未取得可定位畫面', short: '無畫面' };
}

function listJumps(nav: HTMLElement, jumps: { id: string; name: string; state: string }[]) {
  nav.hidden = jumps.length < 2;
  nav.replaceChildren(...jumps.map(({ id, name, state }) => {
    const link = element('a', name);
    link.href = `#${id}`;
    link.append(element('small', state));
    return link;
  }));
}

function jumpLink(label: string, target: string) {
  const link = element('a', label);
  link.href = `#${target}`;
  return link;
}

function cadenceNavigation(slots: number[], items: Map<number, CadenceFrame[]>, district: string, current: number) {
  const details = element('details', undefined, 'cadence-navigation');
  details.append(element('summary', '瀏覽全晚時間格'));
  details.addEventListener('toggle', () => {
    if (!details.open || details.querySelector('ul')) return;
    const grid = element('ul', undefined, 'cadence-grid');
    for (const time of slots) {
      const { state, label, short } = slotState(items.get(time) ?? [], district);
      const button = element('button', minuteLabel(time), state);
      button.type = 'button';
      button.title = label;
      button.append(element('small', short));
      button.setAttribute('aria-label', `${minuteLabel(time)}・${label}`);
      if (time === current) button.setAttribute('aria-current', 'time');
      button.addEventListener('click', () => {
        setMinute(time, cadenceSlot);
        cadenceSlot.focus();
      });
      const row = element('li');
      row.append(button);
      grid.append(row);
    }
    details.append(grid);
  });
  return details;
}

function renderCadence(year: Year, district: District | undefined, sources: Source[]) {
  const root = byId('cadence-sources');
  const status = byId('cadence-status');
  const nav = byId('cadence-jump');
  root.replaceChildren();
  listJumps(nav, []);
  const archive = year === 2022 && cadenceData !== undefined;
  cadenceStep.disabled = cadenceSlot.disabled = !archive;
  if (!archive) {
    cadenceSlot.replaceChildren(new Option('無可用時段', ''));
    status.textContent = year === 2026 ? '本頁尚未收錄 2026 開票截圖。' : '截圖索引暫不可用。';
    return;
  }
  const step = cadences.find(n => n === Number(cadenceStep.value)) ?? 5;
  const slots = Array.from({ length: (cadenceEnd - cadenceStart) / step }, (_, i) => cadenceStart + i * step);
  const current = Math.floor(activeCadenceMinute / step) * step;
  setOptions(cadenceSlot, slots.map(time =>
    [String(time), `${minuteLabel(time)}–${minuteLabel(time + step)}`]), String(current), '無時段');
  const bySource = groupCadence(cadenceData.frames, district?.id ?? '', step);
  const otherFrames = new Map<string, CadenceFrame[]>();
  for (const frame of cadenceData.frames) {
    const minute = minuteOf(frame.time);
    if (minute >= cadenceStart && minute < cadenceEnd) continue;
    const items = otherFrames.get(frame.source) ?? [];
    items.push(frame);
    otherFrames.set(frame.source, items);
  }
  status.textContent = '截圖按畫面時間或平台推算分格。每一來源的全晚涵蓋率以 16:00–24:00 的時段為分母。時段與各台讀值同步，不隨候選人選項改變。';
  status.append(' ', jumpLink('各台讀值 ↑', 'stack-options'));
  const jumps: Parameters<typeof listJumps>[1] = [];
  for (const source of sources) {
    const districtId = district?.id ?? '';
    const byTime = bySource.get(source.id);
    const slot = byTime?.get(current) ?? [];
    const article = element('article', undefined, 'source-card');
    article.id = `shot-${source.id}`;
    article.tabIndex = -1;
    const title = element('div', undefined, 'source-title');
    title.append(element('h3', source.name));
    if (sources.length > 1) title.append(jumpLink('來源清單 ↑', nav.id));
    article.append(title);
    jumps.push({ id: article.id, name: source.name, state: slotState(slot, districtId).short });
    const counts = cadenceCoverage(byTime, districtId);
    if (counts.captured) {
      const text = `有畫面 ${counts.captured}／${slots.length} 格・所選選區有候補或已複核 ${counts.candidates} 格・複核 ${counts.reviewed} 格。`;
      const gap = counts.reviewed ? `最長複核缺口 ${counts.largestGap} 分鐘${counts.largestGap > 30 ? '，超過 30 分鐘' : ''}。` : '全晚沒有可定位的選區複核畫面。';
      article.append(element('p', text + gap, 'caption'));
      if (byTime) article.append(cadenceNavigation(slots, byTime, districtId, current));
    }
    if (slot.length) {
      article.append(cadenceMedia(slot[0], source, districtId));
      if (slot.length > 1) article.append(listCadenceFrames(slot.slice(1), source, districtId, `同格另有 ${slot.length - 1} 張`));
    } else {
      const url = sourceLink(source);
      article.append(element('p', counts.captured ? '這個時段沒有可定位截圖。' : '目前沒有可定位到開票當晚的截圖。', 'empty'));
      if (url) article.append(external(url, '來源原頁 ↗'));
    }
    const other = otherFrames.get(source.id);
    if (other?.length) article.append(listCadenceFrames(other, source, districtId, `未定位或不在觀測時段的畫面 ${other.length} 張`));
    root.append(article);
  }
  listJumps(nav, jumps);
}

function labelResearchRow(row: HTMLTableRowElement) {
  const headings = row.closest('table')!.tHead!.rows[0].cells;
  row.setAttribute('role', 'row');
  for (const cell of row.cells) {
    cell.setAttribute('role', cell.tagName === 'TH' ? 'rowheader' : 'cell');
    cell.dataset.label = headings[cell.cellIndex].textContent ?? '';
  }
}

function renderOfficial(edition: Edition, district: District | undefined, sources: Source[], candidate: string) {
  const links = byId('official-links');
  const status = byId('official-status');
  const detail = byId<HTMLDetailsElement>('official-detail');
  const finalLink = byId<HTMLAnchorElement>('official-final-link');
  const rows = byId('official-votes');
  const reports = byId('official-reports');
  links.replaceChildren();
  rows.replaceChildren();
  reports.replaceChildren();
  if (edition.year === 2026) {
    links.append(
      external('https://www.cec.gov.tw/', '即時開票查詢 ↗'),
      external('https://www.youtube.com/channel/UCXOgb4WKV1mBQ9AyV9rQ_oA/streams', '中選會直播 ↗'),
    );
  } else {
    const officialStreams = sources.filter(source => sourceKind(source) === 'official');
    for (const source of officialStreams) {
      const url = sourceLink(source);
      if (!url) continue;
      links.append(external(url, source.id === 'cec' ? '中選會首長回放 ↗' : `${source.name.replace(/^中選會・/, '')}回放 ↗`));
    }
  }

  const timeline = officialReports(district, sources, candidate);
  const readable = timeline.filter(report => report.votes !== undefined).length;
  byId('official-timeline').hidden = !timeline.length;
  byId('official-candidate').textContent = `${district?.name ?? ''} ${candidate}・中選會開票報票`;
  status.textContent = timeline.length
    ? `${candidate}・${readable} 筆有票數。輪播換頁或待複核的時點保留畫面連結。`
    : edition.year === 2026 ? '本頁尚無本屆報票快照。可由中選會的查詢或直播入口查看。'
      : '本站尚無所選選區的中選會報票取樣。';
  const clockLabels = { screen: '畫面鐘', ocr: '畫面鐘（OCR）', estimated: '平台推算', target: '取樣目標', unknown: '未定位' };
  const firstReading = timeline.find(report => report.votes !== undefined);
  if (firstReading) {
    const jump = element('a', '跳至首筆票數 ↓');
    jump.href = '#first-reading';
    status.append(' ', jump);
  }
  for (const item of timeline) {
    const row = element('tr');
    if (item === firstReading) {
      row.id = 'first-reading';
      row.tabIndex = -1;
    }
    const time = element('th', item.time ?? '—');
    time.scope = 'row';
    time.append(element('small', clockLabels[item.timeBasis]));
    row.append(time);
    const source = row.insertCell();
    source.append(element('span', item.source));
    if (item.url) source.append(external(item.url, '回看這一格 ↗'));
    const screenshot = frameScreenshot(item.url, frameImages);
    if (screenshot) source.append(external(screenshot, '截圖 ↗'));
    const votes = row.insertCell();
    votes.textContent = item.votes === undefined ? '—' : format.format(item.votes);
    const state = row.insertCell();
    state.textContent = item.status;
    if (item.panel) state.append(element('small', item.panel));
    reports.append(row);
    labelResearchRow(row);
  }

  const result = district?.officialResult;
  detail.hidden = !result;
  if (!result) return;
  finalLink.href = result.url;
  finalLink.target = '_blank';
  finalLink.rel = 'noopener noreferrer';
  for (const name of district?.candidates ?? []) {
    const row = element('tr');
    const label = element('th', name);
    label.scope = 'row';
    row.append(label, element('td', format.format(result.votes[name])));
    rows.append(row);
  }
}

function scaleFor(values: number[]) {
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const raw = Math.max(1, (max - min) / 5);
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 5, 10].find(value => value * magnitude >= raw) ?? 10) * magnitude;
  return { step, lower: Math.floor(min / step) * step, upper: Math.max(max === min ? step : 0, Math.ceil(max / step) * step) };
}

const chartColors = [
  '#5144a7', '#a33e27', '#08736a', '#805917', '#285c9c', '#a23472', '#3f6624', '#644685',
  '#934716', '#166178', '#9c2d43', '#4e5924', '#7a342d', '#006658', '#634d33', '#3e4f8a',
  '#7d4800', '#922c4f', '#036b91', '#516c32',
];
const chartClock = { screen: '畫面鐘', ocr: '畫面鐘（OCR）', capture: '我方觀測時間' };
const chartReview = { transcript: '回放轉錄', human: '人工目視複核', model: '模型目視複核' };

function draw(district: District | undefined, sources: Source[], allSources: Source[], candidate: string, changes: boolean) {
  const chart = byId('chart');
  const replay = district?.replay;
  chart.className = '';
  chart.removeAttribute('tabindex');
  chart.removeAttribute('aria-label');
  chart.removeAttribute('role');
  byId('curve-title').textContent = changes ? '每五分鐘票數淨變化' : '各來源顯示的累計票數';
  byId('chart-context').textContent = candidate ? `${candidate}・${changes ? '原回放五分鐘取樣' : '開票畫面報票時間（臺灣）'}` : '';
  byId('chart-caption').textContent = '';

  const series = sources.map(source => {
    const groups = changes
      ? (replay ? fiveMinuteChanges(replay, source.id, candidate) : []).map(({ entry, change }) => [{
        second: seconds(entry.target), count: change, clock: shortTime(entry.target), href: `#${observationId(source.id, entry.target)}`,
        description: `目標 ${shortTime(entry.target)}・${signed.format(change)} 票・核對前後兩格`, hollow: false,
      }])
      : reviewedTallySeries(district, source, candidate).map(group => group.map(point => ({
        second: point.second, count: point.count, clock: point.clock, href: point.href,
        description: `${point.clock}・${chartClock[point.clockBasis]}・${format.format(point.count)} 票・${chartReview[point.review]}`,
        hollow: point.clockBasis === 'ocr',
      })));
    const index = allSources.indexOf(source);
    return { source, groups, color: changes ? source.color : chartColors[index % chartColors.length] ?? source.color };
  }).filter(({ groups }) => groups.length);
  const points = series.flatMap(({ groups }) => groups.flat());
  if (!points.length) {
    curveBoard.update([], [], undefined);
    chart.append(element('p', changes ? '所選候選人與來源沒有連續兩筆可比較的五分鐘取樣。'
      : '所選候選人與來源尚無可定位時間的已複核票數。', 'empty'));
    return;
  }
  type Point = typeof points[number];
  const byPoint = new Map<Point, Reading>();
  const channels = series.map(({ source, groups, color }): Channel => {
    const readings: Reading[] = [];
    for (const point of groups.flat()) {
      const reading: Reading = {
        second: point.second, clock: point.clock, value: `${(changes ? signed : format).format(point.count)} 票`,
        label: `${source.name}・${point.description}`, href: point.href,
      };
      const screenshot = changes ? undefined : frameScreenshot(point.href, frameImages);
      if (screenshot) reading.open = () => {
        const image = element('img');
        image.src = screenshot;
        image.alt = reading.label;
        const still = external(screenshot, '');
        still.append(image);
        curveBoard.show(source, readings, reading, [element('p', reading.label)], [still, external(point.href, '回到原始影片 ↗')]);
      };
      readings.push(reading);
      byPoint.set(point, reading);
    }
    return { source, color, dash: source.dash, readings };
  });

  chart.className = 'plot-scroll';
  chart.setAttribute('role', 'region');
  chart.setAttribute('aria-label', '取樣圖表');
  chart.tabIndex = 0;
  curveBoard.update(channels, [`讀值列 ${candidate} 的${changes ? '五分鐘淨變化' : '累計顯示票數'}。`], visible => {
    const board = svg('svg', { viewBox: narrow.matches ? '0 0 380 322' : '0 0 960 322', role: 'group', 'aria-label': `${candidate}・${byId('curve-title').textContent}` });
    const left = 92, right = narrow.matches ? 348 : 908, top = 23, bottom = 270;
    const times = points.map(point => point.second);
    const first = changes ? seconds(replay!.start) : Math.floor(Math.min(...times) / 300) * 300;
    const last = changes ? seconds(replay!.end) : Math.max(first + 300, Math.ceil(Math.max(...times) / 300) * 300);
    const { step, lower, upper } = scaleFor(points.map(point => point.count));
    const x = (second: number) => last === first ? (left + right) / 2 : left + (second - first) / (last - first) * (right - left);
    const y = (votes: number) => bottom - (votes - lower) / (upper - lower) * (bottom - top);
    for (let votes = lower; votes <= upper; votes += step) {
      board.append(svg('line', { x1: left, x2: right, y1: y(votes), y2: y(votes), class: votes === 0 ? 'zero' : 'grid' }),
        svg('text', { x: left - 12, y: y(votes) + 5, 'text-anchor': 'end' }, (changes ? signed : format).format(votes)));
    }
    for (const second of timeTicks(first, last)) {
      board.append(svg('text', { x: x(second), y: bottom + 29, 'text-anchor': 'middle' }, minuteLabel(second / 60)));
    }
    board.append(timeCursor(x, first, last, top, bottom));
    for (const { source, groups, color } of series.filter(({ source }) => visible.has(source.id))) for (const group of groups) {
      const stroke = { stroke: color, 'stroke-width': 2, 'stroke-dasharray': source.dash };
      if (group.length > 1) board.append(svg('polyline', {
        points: group.map(point => `${x(point.second)},${y(point.count)}`).join(' '), fill: 'none', ...stroke,
      }));
      for (const point of group) {
        const cx = x(point.second), cy = y(point.count);
        if (changes) board.append(svg('line', { x1: cx, x2: cx, y1: y(0), y2: cy, ...stroke, opacity: 0.55 }));
        const reading = byPoint.get(point)!;
        const link = svg('a', { tabindex: -1, 'aria-label': reading.label });
        follow(link, reading);
        link.append(svg('title', {}, reading.label), svg('circle', {
          cx, cy, r: 5.2, fill: point.hollow ? 'var(--paper)' : color, stroke: color, 'stroke-width': 2,
        }));
        board.append(link);
      }
    }
    return board;
  });
  const latest = points.reduce((last, point) => point.second > last.second ? point : last);
  const latestSource = series.find(item => item.groups.some(group => group.includes(latest)))!;
  chart.prepend(element('p', `全部來源末筆・${latestSource.source.name}・${latest.description}`, 'latest-reading'));
  byId('chart-caption').textContent = changes
    ? '相鄰的兩次五分鐘取樣相減，保留負值。點資料點可核對前後兩格。'
    : '點選可核對截圖與原片。空心點的畫面鐘由 OCR 讀取。相隔超過五分鐘的點斷線。';
}

function listEvidence(replay: Replay | undefined, sources: Source[], candidate: string) {
  const body = byId('evidence');
  const empty = byId('evidence-empty');
  const wrap = byId('table-wrap');
  body.replaceChildren();
  const available = sources.filter(source => replay?.sources.some(item => item.id === source.id));
  wrap.hidden = !replay || !available.length;
  empty.hidden = !wrap.hidden;
  if (!replay || !available.length) {
    empty.textContent = '所選選區與來源尚無公開取樣紀錄。';
    return;
  }

  const rows = new Map(replay.observations.map(entry => [observationId(entry.source, entry.target), entry]));
  const deltas = new Map(available.flatMap(source => fiveMinuteChanges(replay, source.id, candidate)
    .map(delta => [observationId(source.id, delta.entry.target), delta] as const)));
  byId('change-column').hidden = replay.intervalSeconds !== 300 || !candidate;

  for (const target of targets(replay)) for (const source of available) {
    const id = observationId(source.id, target);
    const entry = rows.get(id);
    const row = element('tr');
    row.id = id;
    row.tabIndex = -1;
    const time = element('th', shortTime(target));
    time.scope = 'row';
    row.append(time);
    const ref = row.insertCell();
    ref.append(element('strong', source.name));
    const link = entry && evidenceLink(source, entry);
    if (link) {
      ref.append(external(link, entry.evidenceUrl ? '取樣證據 ↗' : `回放 ${offsetLabel(entry.offsetSeconds!)} ↗`));
    }
    const screenshot = frameScreenshot(link, frameImages);
    if (screenshot) ref.append(external(screenshot, '截圖 ↗'));

    row.insertCell().textContent = entry?.screenTime ?? '—';
    row.insertCell().textContent = entry?.capturedAt === undefined ? '—' : capturedLabel(entry.capturedAt);
    const status = row.insertCell();
    status.append(element('strong', statusNames[entry?.status ?? 'pending']));
    if (entry?.panelLabel) status.append(element('small', entry.panelLabel));
    if (entry?.note) status.append(element('small', entry.note));
    const votes = row.insertCell();
    if (!entry?.votes) votes.textContent = '—';
    else for (const [name, count] of Object.entries(entry.votes)) {
      const item = external(evidenceLink(source, entry, name)!, `${name} ${format.format(count)}`);
      if (name === candidate) item.className = 'current-candidate';
      votes.append(item);
    }
    const deltaCell = row.insertCell();
    deltaCell.hidden = byId('change-column').hidden;
    const delta = deltas.get(id);
    if (!delta) deltaCell.textContent = '—';
    else {
      deltaCell.append(element('strong', signed.format(delta.change), delta.change < 0 ? 'negative' : undefined),
        external(evidenceLink(source, delta.previous, candidate)!, '前一格 ↗'),
        external(evidenceLink(source, delta.entry, candidate)!, '這一格 ↗'));
    }
    body.append(row);
    labelResearchRow(row);
  }
}

function setOptions(select: HTMLSelectElement, options: [string, string][], selected: string, placeholder: string) {
  select.replaceChildren(...options.map(([value, name]) => new Option(name, value)));
  select.disabled = options.length === 0;
  if (!options.length) select.add(new Option(placeholder, ''));
  if (options.some(([value]) => value === selected)) select.value = selected;
}

function sourcesFor(edition: Edition, replay: Replay | undefined) {
  const catalog = new Map((edition.sources ?? []).map(source => [source.id, source]));
  for (const source of replay?.sources ?? []) catalog.set(source.id, { ...catalog.get(source.id), ...source });
  return [...catalog.values()];
}

function scope(edition: Edition, district?: District) {
  const replay = district?.replay;
  byId('scope-title').textContent = district?.name ?? (edition.year === 2022 ? '歷史回放' : '採集進度');
  byId('scope-time').textContent = replay
    ? `${replay.date}・${shortTime(replay.start)}–${shortTime(replay.end)}（臺灣時間）`
    : edition.year === 2026 ? '2026-11-28・地方選舉' : '';
  const note = byId('edition-note');
  const fallback = edition.year === 2026 && !edition.updatedAt && !edition.sources?.length && edition.phase === 'preparation'
    ? '目前沒有公開的採集進度紀錄。已確認的來源、選區與證據會在這裡列出。' : '';
  note.textContent = [edition.note ?? fallback, edition.updatedAt ? `進度更新於 ${capturedLabel(edition.updatedAt)}（臺灣時間）` : '']
    .filter(Boolean).join(' ');
  note.hidden = !note.textContent;
}

async function loadLegacy(): Promise<Replay> {
  const response = await fetch('./replay.json');
  if (!response.ok) throw new Error(`Replay HTTP ${response.status}`);
  const replay: Replay = await response.json();
  validate(replay);
  return replay;
}

async function loadResearch() {
  const response = await fetch('./research.json');
  if (response.status === 404) return;
  if (!response.ok) throw new Error(`Research HTTP ${response.status}`);
  return readEditions(await response.json());
}

/** Election-night replay built from the live recognition log (scripts/build-replay-2026.ts); replaces the pre-election 2026 catalogue. */
async function loadLive2026() {
  const response = await fetch('./replay-2026.json', { cache: 'no-store' });
  if (!response.ok) return;
  return readEditions(await response.json()).find(edition => edition.year === 2026);
}

async function loadCadence(): Promise<CadenceData | undefined> {
  const response = await fetch('./cadence.json');
  if (!response.ok) return;
  const data = await response.json() as CadenceData;
  if (data?.version === 1 && Array.isArray(data.frames) && Array.isArray(data.images)) return data;
}

renderMonitor(byId('monitor'));
const [legacyResult, researchResult, cadenceResult, liveResult] = await Promise.allSettled([loadLegacy(), loadResearch(), loadCadence(), loadLive2026()]);
const cadenceData = cadenceResult.status === 'fulfilled' ? cadenceResult.value : undefined;
const frameImages = new Set(cadenceData?.images);
const messages: string[] = [];
if (legacyResult.status === 'rejected') messages.push('2022 原始回放暫時無法載入。');
if (researchResult.status === 'rejected') messages.push('擴充研究資料暫時無法載入。');
const initialUrl = new URL(location.href);
const missingRequestedYear = initialUrl.searchParams.get('year') === '2026' &&
  (liveResult.status === 'rejected' || !liveResult.value);
if (missingRequestedYear) {
  messages.push('無法取得 2026 回放，以下改列 2022 年資料。');
}
const alert = byId('load-status');
alert.textContent = messages.join(' ');
alert.hidden = !messages.length;
if (messages.length) {
  const retry = element('button', missingRequestedYear ? '重試 2026 原查詢' : '重新載入');
  retry.type = 'button';
  retry.addEventListener('click', () => {
    if (missingRequestedYear) history.replaceState(null, '', initialUrl);
    location.reload();
  });
  alert.append(' ', retry);
}
const legacy = legacyResult.status === 'fulfilled' ? legacyResult.value : undefined;
const research = researchResult.status === 'fulfilled' ? researchResult.value : undefined;
byId('research-download').hidden = !research;

const live2026 = liveResult.status === 'fulfilled' ? liveResult.value : undefined;
const editions = assembleEditions(legacy, [...(research ?? []).filter(edition => !live2026 || edition.year !== 2026), ...(live2026 ? [live2026] : [])]);
const params = new URL(location.href).searchParams;
stackMetric.value = params.get('stack') === 'share' ? 'share' : 'votes';
const requestedMinute = Number(params.get('slot'));
let activeCadenceMinute = Number.isInteger(requestedMinute) && requestedMinute >= cadenceStart && requestedMinute < cadenceEnd
  ? Math.floor(requestedMinute / 5) * 5 : 18 * 60;
picked = readPick(params.get('channels'));
cadenceStep.value = String(cadences.find(n => n === Number(params.get('cadence'))) ?? 5);
let year: Year = params.get('year') === '2026' && live2026 ? 2026 : 2022;
let activeDistrict = params.get('district') ?? '';
let activeCandidate = params.get('candidate') ?? '';
let activeSource = params.get('source') ?? '';
metricSelect.value = params.get('metric') === 'change' ? 'change' : 'total';

let view: { district?: District; sources: Source[] } = { sources: [] };

function persistUrl() {
  const url = new URL(location.href);
  const channels = picked instanceof Set ? [...picked].join(',') || 'none' : picked;
  for (const [key, value] of Object.entries({ year, district: activeDistrict, candidate: activeCandidate, source: activeSource, metric: metricSelect.value, stack: stackMetric.value === 'share' ? 'share' : '', channels, slot: activeCadenceMinute })) {
    if (value) url.searchParams.set(key, String(value));
    else url.searchParams.delete(key);
  }
  url.searchParams.delete('align');
  if (year === 2022) url.searchParams.set('cadence', cadenceStep.value);
  else url.searchParams.delete('cadence');
  if (/^#(?:frame|shot|origin)-/.test(url.hash) && !document.getElementById(url.hash.slice(1))) url.hash = '';
  history.replaceState(null, '', url);
}

function render(persist = true) {
  const edition = editions.find(item => item.year === year)!;
  const districts = edition.districts ?? [];
  for (const button of yearButtons) {
    button.disabled = false;
    button.hidden = button.dataset.year === '2026' && !live2026;
    button.setAttribute('aria-pressed', String(button.dataset.year === String(year)));
    const item = editions.find(current => String(current.year) === button.dataset.year)!;
    byId(`state-${item.year}`).textContent = item.year === 2022 && item.phase === 'archive' ? '歷史回放' : phases[item.phase!];
  }
  const defaultDistrict = districts.find(district => district.replay?.observations.some(entry => entry.status === 'observed'));
  const preferredDistrict = districts.some(district => district.id === activeDistrict) ? activeDistrict : defaultDistrict?.id ?? '';
  setOptions(districtSelect, districts.map(district => [district.id, `${district.name}・${district.election}`]), preferredDistrict, '尚無公開選區');
  const mismatch = byId('query-warning');
  if (!persist && activeDistrict && activeDistrict !== districtSelect.value) {
    const selected = districtSelect.selectedOptions[0]?.text;
    mismatch.textContent = selected && districtSelect.value
      ? `未取得連結指定的選區，以下改列「${selected}」。請確認選區後再比對。` : '未取得連結指定的選區，目前沒有可用的選區資料。';
    mismatch.hidden = false;
  }
  activeDistrict = districtSelect.value;
  const district = districts.find(item => item.id === activeDistrict);
  const replay = district?.replay;
  const allSources = sourcesFor(edition, replay);
  const candidates = [...new Set([...(district?.candidates ?? []), ...(replay?.candidates ?? [])])];
  const firstReadable = replay?.candidates.find(candidate => replay.observations.some(entry => Object.hasOwn(entry.votes ?? {}, candidate)));
  setOptions(candidateSelect, candidates.map(candidate => [candidate, candidate]), activeCandidate || firstReadable || '', '尚無候選人資料');
  activeCandidate = candidateSelect.value;
  setOptions(sourceSelect, allSources.length ? [['', '所有來源'], ...allSources.map(source => [source.id, source.name] as [string, string])] : [],
    activeSource, '尚無公開來源');
  activeSource = sourceSelect.value;
  const sources = activeSource ? allSources.filter(source => source.id === activeSource) : allSources;
  view = { district, sources };
  scope(edition, district);
  renderCadence(year, district, sources);
  renderOfficial(edition, district, allSources, activeCandidate);

  const coverage = byId('coverage');
  const selectedReplaySources = new Set(replay?.sources.filter(source => !activeSource || source.id === activeSource).map(source => source.id));
  if (replay && selectedReplaySources.size) {
    const slots = targets(replay).length * selectedReplaySources.size;
    const records = replay.observations.filter(entry => selectedReplaySources.has(entry.source));
    const read = records.filter(entry => entry.status === 'observed').length;
    coverage.textContent = `${read} 筆讀到選區票數 ／ ${records.length} 筆有紀錄 ／ ${slots} 個預定時段`;
  } else {
    coverage.textContent = district ? '此選區所選來源尚無公開回放取樣。' : '此年度尚無公開的選區取樣。';
  }
  listSources(sources, replay, activeCandidate, Boolean(activeSource), district?.audit);
  listAudit(district?.audit, sources, activeCandidate, activeSource);
  drawStacks(district, sources, activeCandidate);
  draw(district, sources, allSources, activeCandidate, metricSelect.value === 'change');
  listEvidence(replay, sources, activeCandidate);
  if (persist) persistUrl();
}

for (const button of yearButtons) button.addEventListener('click', () => {
  if (String(year) === button.dataset.year) return;
  byId('query-warning').hidden = true;
  year = button.dataset.year === '2026' ? 2026 : 2022;
  activeDistrict = activeCandidate = activeSource = '';
  render();
});
districtSelect.addEventListener('change', () => {
  byId('query-warning').hidden = true;
  activeDistrict = districtSelect.value;
  activeCandidate = activeSource = '';
  render();
});
candidateSelect.addEventListener('change', () => { activeCandidate = candidateSelect.value; render(); });
sourceSelect.addEventListener('change', () => { activeSource = sourceSelect.value; render(); });
metricSelect.addEventListener('change', () => render());
stackMetric.addEventListener('change', () => render());
cadenceStep.addEventListener('change', () => { renderCadence(year, view.district, view.sources); persistUrl(); });
cadenceSlot.addEventListener('change', () => setMinute(Number(cadenceSlot.value), cadenceSlot));
render(false);
if (/^#(?:frame|shot|origin)-/.test(location.hash)) document.getElementById(location.hash.slice(1))?.scrollIntoView();
