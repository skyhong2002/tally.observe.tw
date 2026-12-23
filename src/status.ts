import { compareChannelStacks, channelBridges, channelStacks } from './channel-stacks.ts';
import type { StackPoint } from './channel-stacks.ts';
import { cadenceCoverage, cadenceEnd, cadenceStart, cadences, districtStatus, frameScreenshot, groupCadence, minuteLabel, minuteOf } from './cadence.ts';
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

const hiddenStackSources = new Set<string>();
const channelLogoIds = new Set(['ttv', 'ctv', 'cec', 'tvbs', 'cts', 'setn', 'ctinews', 'ebc-news', 'global-news', 'era', 'nexttv']);
const channelColors: Record<string, string> = {
  ttv: '#f0a675', ctv: '#76dbc7', cec: '#b4b7ff',
  tvbs: '#eb83b3', cts: '#79baff', setn: '#f48d91', ctinews: '#c9d577',
  'ebc-news': '#eac157', 'global-news': '#69c9ec', era: '#a3d78c', nexttv: '#e0a0f1',
};
const additionalChannelColors = ['#d6b672', '#a2bcff', '#b5d79b', '#ed9bad', '#e3b3fc'];
const shareFormat = new Intl.NumberFormat('zh-TW', { style: 'percent', maximumFractionDigits: 1 });

function previewStack(point: StackPoint, source: Source) {
  const panel = byId('stack-proof');
  const clock = chartClock[point.clockBasis];
  const title = element('strong', `${source.name}・${point.clock}・${clock}`);
  const summary = element('p', `共同候選人小計 ${format.format(point.total)} 票・${chartReview[point.review]}`);
  const candidates = element('ul', undefined, 'stack-candidates');
  for (const { name, votes } of point.bands) {
    const percent = point.total ? `（${shareFormat.format(votes / point.total)}）` : '';
    candidates.append(element('li', `${name} ${format.format(votes)} 票${percent}`));
  }
  panel.replaceChildren(title, summary, candidates);
  panel.dataset.source = source.id;
  const screenshot = frameScreenshot(point.href, frameImages);
  if (screenshot) {
    const image = element('img');
    image.src = screenshot;
    image.alt = `${source.name} ${point.clock} 的票數畫面`;
    const anchor = external(screenshot, '');
    anchor.append(image);
    panel.append(anchor);
  }
  panel.append(external(point.href, '回到原影片 ↗'));
  const link = new URL(point.href);
  const videoId = link.searchParams.get('v') ?? '';
  const time = link.searchParams.get('t')?.match(/^(\d+)s$/)?.[1];
  if (link.hostname === 'www.youtube.com' && /^[\w-]{11}$/.test(videoId) && time !== undefined) {
    panel.append(showPlayer({ ...source, videoId }, Number(time)));
  }
  panel.hidden = false;
  panel.focus();
  panel.scrollIntoView({ block: 'nearest' });
}

const narrow = matchMedia('(max-width: 40rem)');
const stackOptions = byId<HTMLDetailsElement>('stack-options');
stackOptions.open = !narrow.matches;

// Only redraw SVG geometry on rotation. Keep focus, open lists and players intact.
const plots = new Map<HTMLElement, () => SVGElement>();
narrow.addEventListener('change', () => {
  for (const [chart, plot] of plots) chart.querySelector(':scope > svg')?.replaceWith(plot());
});

// Provide the same destinations at touch size, including overlapping data points.
function appendPlot(chart: HTMLElement, plot: () => SVGElement) {
  plots.set(chart, plot);
  const board = plot();
  const points = board.querySelectorAll<SVGAElement>('a[aria-label]');
  // Keyboard users reach the equivalent list in one tab stop.
  const details = element('details', undefined, 'point-list');
  details.append(element('summary', `逐筆查閱・${format.format(points.length)} 筆`));
  details.addEventListener('toggle', () => {
    if (!details.open || details.querySelector('ol')) return;
    const list = element('ol');
    for (const point of points) {
      const item = element('li');
      const link = element('a', point.getAttribute('aria-label')!);
      link.href = point.getAttribute('href')!;
      if (point.hasAttribute('target')) {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
      link.onclick = point.onclick;
      item.append(link);
      list.append(item);
    }
    const search = element('input');
    search.type = 'search';
    search.placeholder = '查找頻道、時間或票數';
    search.setAttribute('aria-label', search.placeholder);
    const count = element('span');
    count.setAttribute('role', 'status');
    const normalize = (value: string) => value.trim().toLowerCase().replaceAll(',', '');
    search.addEventListener('input', () => {
      const query = normalize(search.value);
      let matches = 0;
      for (const item of list.querySelectorAll('li')) {
        item.hidden = !normalize(item.textContent).includes(query);
        if (!item.hidden) matches++;
      }
      count.textContent = query ? `符合 ${matches} 筆` : '';
      list.scrollTop = 0;
    });
    details.append(search, count, list);
  });
  chart.append(board, details);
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

function drawStacks(district: District | undefined, sources: Source[]) {
  const chart = byId('plate');
  const legend = byId('stack-legend');
  const note = byId('stack-note');
  const proof = byId('stack-proof');
  const metric = stackMetric.value === 'share' ? 'share' : 'votes';
  const date = district?.replay?.date ?? (district?.id.startsWith('2022-') ? district.id.slice(0, 10) : '');
  byId('plate-date').textContent = date;
  byId('stack-context').textContent = district ? `${district.name}・${district.election}・共同候選人堆疊` : '';
  plots.delete(chart);
  chart.replaceChildren();
  legend.replaceChildren();
  proof.replaceChildren();
  proof.hidden = true;
  note.textContent = '';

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
  const series = catalog.filter(({ source }) => !hiddenStackSources.has(source.id));
  stackOptions.hidden = !catalog.length;
  byId('stack-count').textContent = `顯示頻道與回放・已選 ${series.length} / ${catalog.length}`;
  const observed = matches.flat(2);
  const empty = element('p', undefined, 'stack-empty');
  empty.setAttribute('role', 'status');
  const scope = candidates.length ? `共同候選人 ${candidates.join('、')}。` : '';
  note.textContent = `${scope}各頻道按自己的畫面鐘出點，圓點可回查截圖。` +
    (metric === 'share' ? ' 比例以共同候選人小計為分母。' : '');
  note.textContent += ' 虛線只跨越兩筆可比較的取樣。';
  for (const { source, color } of catalog) {
    const item = element('div', undefined, 'stack-channel');
    const button = element('button', undefined, 'stack-toggle');
    button.type = 'button';
    button.dataset.source = source.id;
    if (channelLogoIds.has(source.id)) {
      const logo = element('img');
      logo.src = `./logos/${source.id}.png`;
      logo.alt = '';
      button.append(logo);
    }
    const stroke = element('span', undefined, 'stack-swatch');
    stroke.style.backgroundColor = color;
    button.append(stroke, element('span', source.name));
    button.setAttribute('aria-pressed', String(!hiddenStackSources.has(source.id)));
    button.addEventListener('click', () => {
      if (!hiddenStackSources.delete(source.id)) hiddenStackSources.add(source.id);
      drawStacks(district, sources);
      legend.querySelector<HTMLButtonElement>(`[data-source="${source.id}"]`)?.focus();
    });
    item.append(button);
    const url = sourceLink(source);
    if (url) item.append(external(url, '回放 ↗'));
    legend.append(item);
  }

  if (!series.length) {
    empty.textContent = !recorded.length ? '此選區與來源尚無已複核的開票票數。'
      : catalog.length ? '目前所有頻道都已隱藏。點選圖例可重新顯示。'
        : metric === 'share' && candidates.length ? '共同候選人尚無可計算比例的票數。'
          : '所選頻道尚無可比較的共同候選人畫面。';
    chart.append(empty);
    return;
  }

  appendPlot(chart, () => {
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
        const votes = point.bands.map(({ name, votes }) => `${name} ${format.format(votes)} 票`).join('、');
        const label = `${source.name}・${point.clock}・${chartClock[point.clockBasis]}・共同候選人小計 ${format.format(point.total)} 票・${votes}`;
        const item = svg('a', { tabindex: -1, href: point.href, 'aria-label': label, target: '_blank', rel: 'noopener noreferrer' });
        item.onclick = event => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          previewStack(point, source);
        };
        const cx = x(point.second);
        const topY = y(point.bands.at(-1)!.upper);
        item.append(svg('title', {}, label));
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
  if (links.childElementCount) card.append(links);
  if (source.videoId && frame?.offsetSeconds !== undefined) card.append(showPlayer(source, frame.offsetSeconds));
  return card;
}

function listSources(
  sources: Source[], replay: Replay | undefined, candidate: string, filtered: boolean, audit?: District['audit'],
) {
  const groups = byId('source-groups');
  groups.replaceChildren();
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
        cards.append(sourceCard(source, replay, candidate, latest));
      }
      section.append(cards);
    }
    groups.append(section);
  }
}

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

function cadenceNavigation(slots: number[], items: Map<number, CadenceFrame[]>, district: string, current: number) {
  const details = element('details', undefined, 'cadence-navigation');
  details.append(element('summary', '瀏覽全晚時間格'));
  details.addEventListener('toggle', () => {
    if (!details.open || details.querySelector('ul')) return;
    const grid = element('ul', undefined, 'cadence-grid');
    for (const time of slots) {
      const frames = items.get(time) ?? [];
      const reviewed = frames.some(frame => frame.basis !== 'estimated' && districtStatus(frame, district) === 2);
      const proposed = frames.some(frame => districtStatus(frame, district) > 0);
      const state = reviewed ? 'verified' : proposed ? 'proposed' : frames.length ? 'available' : 'missing';
      const label = reviewed ? '所選選區已複核' : proposed ? '所選選區候補' : frames.length ? '有其他或尚未辨識的畫面' : '未取得可定位畫面';
      const button = element('button', minuteLabel(time), state);
      button.type = 'button';
      button.title = label;
      button.append(element('small', reviewed ? '已複核' : proposed ? '候補' : frames.length ? '其他畫面' : '無畫面'));
      button.setAttribute('aria-label', `${minuteLabel(time)}・${label}`);
      if (time === current) button.setAttribute('aria-current', 'time');
      button.addEventListener('click', () => {
        activeCadenceMinute = time;
        render();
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
  root.replaceChildren();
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
  activeCadenceMinute = current;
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
  status.textContent = '截圖按畫面時間或平台推算分格。每一來源的全晚涵蓋率以 16:00–24:00 的時段為分母。';
  for (const source of sources) {
    const districtId = district?.id ?? '';
    const byTime = bySource.get(source.id);
    const slot = byTime?.get(current) ?? [];
    const article = element('article', undefined, 'source-card');
    article.append(element('h3', source.name));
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
  const proof = byId('chart-proof');
  const legend = byId('legend');
  const replay = district?.replay;
  chart.className = '';
  chart.removeAttribute('tabindex');
  chart.removeAttribute('aria-label');
  chart.removeAttribute('role');
  plots.delete(chart);
  chart.replaceChildren();
  proof.replaceChildren();
  proof.hidden = true;
  legend.replaceChildren();
  byId('curve-title').textContent = changes ? '每五分鐘票數淨變化' : '各來源顯示的累計票數';
  byId('chart-context').textContent = candidate ? `${candidate}・${changes ? '原回放五分鐘取樣' : '開票畫面報票時間（臺灣）'}` : '';
  byId('chart-caption').textContent = '';

  const series = sources.map(source => {
    const groups = changes
      ? (replay ? fiveMinuteChanges(replay, source.id, candidate) : []).map(({ entry, change }) => [{
        second: seconds(entry.target), count: change, href: `#${observationId(source.id, entry.target)}`,
        description: `目標 ${shortTime(entry.target)}・${signed.format(change)} 票・核對前後兩格`, hollow: false,
      }])
      : reviewedTallySeries(district, source, candidate).map(group => group.map(point => ({
        second: point.second, count: point.count, href: point.href,
        description: `${point.clock}・${chartClock[point.clockBasis]}・${format.format(point.count)} 票・${chartReview[point.review]}`,
        hollow: point.clockBasis === 'ocr',
      })));
    const index = allSources.indexOf(source);
    return { source, groups, color: changes ? source.color : chartColors[index % chartColors.length] ?? source.color };
  }).filter(({ groups }) => groups.length);
  const points = series.flatMap(({ groups }) => groups.flat());
  if (!points.length) {
    chart.append(element('p', changes ? '所選候選人與來源沒有連續兩筆可比較的五分鐘取樣。'
      : '所選候選人與來源尚無可定位時間的已複核票數。', 'empty'));
    return;
  }
  for (const { source, color } of series) {
    const item = element('span');
    const swatch = svg('svg', { viewBox: '0 0 28 14', 'aria-hidden': 'true' });
    swatch.append(svg('line', { x1: 0, x2: 28, y1: 7, y2: 7, stroke: color, 'stroke-width': 3, 'stroke-dasharray': source.dash }));
    item.append(swatch, source.name);
    legend.append(item);
  }

  chart.className = 'plot-scroll';
  chart.setAttribute('role', 'region');
  chart.setAttribute('aria-label', '取樣圖表');
  chart.tabIndex = 0;
  appendPlot(chart, () => {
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
    for (const { source, groups, color } of series) for (const group of groups) {
      const stroke = { stroke: color, 'stroke-width': 2, 'stroke-dasharray': source.dash };
      if (group.length > 1) board.append(svg('polyline', {
        points: group.map(point => `${x(point.second)},${y(point.count)}`).join(' '), fill: 'none', ...stroke,
      }));
      for (const point of group) {
        const cx = x(point.second), cy = y(point.count);
        if (changes) board.append(svg('line', { x1: cx, x2: cx, y1: y(0), y2: cy, ...stroke, opacity: 0.55 }));
        const label = `${source.name}・${point.description}`;
        const link = svg('a', { tabindex: -1, href: point.href, 'aria-label': label });
        if (!changes) {
          link.setAttribute('target', '_blank');
          link.setAttribute('rel', 'noopener noreferrer');
          const screenshot = frameScreenshot(point.href, frameImages);
          if (screenshot) link.onclick = event => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            const image = element('img');
            image.src = screenshot;
            image.alt = label;
            const still = external(screenshot, '');
            still.append(image);
            proof.replaceChildren(element('p', label), still, external(point.href, '回到原始影片 ↗'));
            proof.hidden = false;
            proof.focus();
            proof.scrollIntoView({ block: 'nearest' });
          };
        }
        link.append(svg('title', {}, label), svg('circle', {
          cx, cy, r: 5.2, fill: point.hollow ? 'var(--paper)' : color, stroke: color, 'stroke-width': 2,
        }));
        board.append(link);
      }
    }
    return board;
  });
  const latest = points.reduce((last, point) => point.second > last.second ? point : last);
  const latestSource = series.find(item => item.groups.some(group => group.includes(latest)))!;
  chart.prepend(element('p', `末筆・${latestSource.source.name}・${latest.description}`, 'latest-reading'));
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
  ? requestedMinute : 18 * 60;
cadenceStep.value = String(cadences.find(n => n === Number(params.get('cadence'))) ?? 5);
let year: Year = params.get('year') === '2026' && live2026 ? 2026 : 2022;
let activeDistrict = params.get('district') ?? '';
let activeCandidate = params.get('candidate') ?? '';
let activeSource = params.get('source') ?? '';
metricSelect.value = params.get('metric') === 'change' ? 'change' : 'total';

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
  drawStacks(district, sources);
  draw(district, sources, allSources, activeCandidate, metricSelect.value === 'change');
  listEvidence(replay, sources, activeCandidate);
  if (persist) {
    const url = new URL(location.href);
    for (const [key, value] of Object.entries({ year, district: activeDistrict, candidate: activeCandidate, source: activeSource, metric: metricSelect.value, stack: stackMetric.value === 'share' ? 'share' : '' })) {
      if (value) url.searchParams.set(key, String(value));
      else url.searchParams.delete(key);
    }
    url.searchParams.delete('align');
    if (year === 2022) {
      url.searchParams.set('cadence', cadenceStep.value);
      url.searchParams.set('slot', String(activeCadenceMinute));
    } else {
      url.searchParams.delete('cadence');
      url.searchParams.delete('slot');
    }
    if (url.hash.startsWith('#frame-') && !document.getElementById(url.hash.slice(1))) url.hash = '';
    history.replaceState(null, '', url);
  }
}

for (const button of yearButtons) button.addEventListener('click', () => {
  if (String(year) === button.dataset.year) return;
  year = button.dataset.year === '2026' ? 2026 : 2022;
  activeDistrict = activeCandidate = activeSource = '';
  render();
});
districtSelect.addEventListener('change', () => {
  activeDistrict = districtSelect.value;
  activeCandidate = activeSource = '';
  render();
});
candidateSelect.addEventListener('change', () => { activeCandidate = candidateSelect.value; render(); });
sourceSelect.addEventListener('change', () => { activeSource = sourceSelect.value; render(); });
metricSelect.addEventListener('change', () => render());
stackMetric.addEventListener('change', () => render());
cadenceStep.addEventListener('change', () => render());
cadenceSlot.addEventListener('change', () => { activeCadenceMinute = Number(cadenceSlot.value); render(); });
render(false);
if (location.hash.startsWith('#frame-')) document.getElementById(location.hash.slice(1))?.scrollIntoView();
