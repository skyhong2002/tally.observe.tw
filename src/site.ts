import { screenSeconds, seconds, segments, statusNames, targets, timestamp, validate } from './replay.ts';
import type { Replay } from './replay.ts';

const selectCandidate = document.querySelector<HTMLSelectElement>('#candidate')!;
const selectSource = document.querySelector<HTMLSelectElement>('#source')!;
const chart = document.querySelector('#chart')!;
const evidence = document.querySelector('#evidence')!;
const format = new Intl.NumberFormat('zh-TW');

function svg(tag: string, attributes: Record<string, string | number> = {}, text?: string) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  if (text) element.textContent = text;
  return element;
}

function draw(replay: Replay) {
  const candidate = selectCandidate.value;
  const series = replay.sources.map(source => ({ source, groups: segments(replay, source.id, candidate) }));
  const counts = series.flatMap(({ groups }) => groups.flat().map(entry => entry.votes![candidate]));
  chart.replaceChildren();
  if (!counts.length) {
    chart.textContent = '目前沒有這位候選人的可回查取樣。';
    return;
  }
  const board = svg('svg', { viewBox: '0 0 800 310', role: 'group', 'aria-label': `${candidate}畫面票數曲線` });
  const left = 76, right = 776, top = 24, bottom = 266;
  const grid = targets(replay);
  const start = Math.min(seconds(replay.start), ...series.flatMap(({ groups }) => groups.flat().map(entry => screenSeconds(entry.screenTime!))));
  const end = Math.max(start + 1, seconds(replay.end), ...series.flatMap(({ groups }) => groups.flat().map(entry => screenSeconds(entry.screenTime!))));
  const rawStep = Math.max(1, Math.max(...counts) / 4);
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const step = ([1, 2, 5, 10].find(value => value * magnitude >= rawStep) ?? 10) * magnitude;
  const max = Math.max(1, Math.ceil(Math.max(...counts) / step)) * step;
  const x = (time: number) => left + (time - start) / (end - start) * (right - left);
  const y = (votes: number) => bottom - votes / max * (bottom - top);
  for (let votes = 0; votes <= max; votes += step) {
    board.append(svg('line', { x1: left, x2: right, y1: y(votes), y2: y(votes), class: 'grid' }),
      svg('text', { x: left - 8, y: y(votes) + 4, 'text-anchor': 'end' }, format.format(votes)));
  }
  grid.filter((_, index) => index % Math.max(1, Math.ceil(grid.length / 7)) === 0 || index === grid.length - 1).forEach(time => {
    board.append(svg('text', { x: x(seconds(time)), y: bottom + 25, 'text-anchor': 'middle' }, time.slice(0, 5)));
  });
  for (const { source, groups } of series) for (const group of groups) {
    const points = group.map(entry => ({ entry, votes: entry.votes![candidate], x: x(screenSeconds(entry.screenTime!)), y: y(entry.votes![candidate]) }));
    if (points.length > 1) board.append(svg('polyline', { points: points.map(point => `${point.x},${point.y}`).join(' '), fill: 'none', stroke: source.color, 'stroke-width': 2, 'stroke-dasharray': source.dash }));
    for (const point of points) {
      const label = `${source.name} ${point.entry.screenTime}：${format.format(point.votes)} 票（回看影片）`;
      const link = svg('a', { href: timestamp(source, point.entry.voteOffsets?.[candidate] ?? point.entry.offsetSeconds), target: '_blank', rel: 'noopener noreferrer', 'aria-label': label });
      link.append(svg('title', {}, label), svg('circle', { cx: point.x, cy: point.y, r: 4.5, fill: source.color }));
      board.append(link);
    }
  }
  chart.append(board);
}

function listEvidence(replay: Replay) {
  const rows = new Map(replay.observations.map(entry => [`${entry.source}/${entry.target}`, entry]));
  evidence.replaceChildren();
  for (const target of targets(replay)) for (const source of replay.sources) {
    if (selectSource.value && selectSource.value !== source.id) continue;
    const entry = rows.get(`${source.id}/${target}`);
    const row = document.createElement('tr');
    const time = document.createElement('th');
    time.scope = 'row';
    time.textContent = target.slice(0, 5);
    row.append(time);
    const link = document.createElement('a');
    link.href = timestamp(source, entry?.offsetSeconds);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const offset = entry?.offsetSeconds;
    link.textContent = offset === undefined ? source.name : `${source.name} ${Math.floor(offset / 60)}:${String(offset % 60).padStart(2, '0')}`;
    row.insertCell().append(link);
    row.insertCell().textContent = entry?.screenTime ?? '—';
    row.insertCell().textContent = entry?.panelLabel ?? '—';
    const status = row.insertCell();
    status.textContent = statusNames[entry?.status ?? 'pending'];
    if (entry?.note) {
      const note = document.createElement('small');
      note.textContent = entry.note;
      status.append(note);
    }
    const votes = row.insertCell();
    if (!entry?.votes) votes.textContent = '—';
    else Object.entries(entry.votes).forEach(([name, count], index) => {
      if (index) votes.append('、');
      const label = `${name} ${format.format(count)}`;
      const candidateOffset = entry.voteOffsets?.[name];
      if (candidateOffset === undefined) votes.append(label);
      else {
        const alternate = link.cloneNode() as HTMLAnchorElement;
        alternate.href = timestamp(source, candidateOffset);
        alternate.textContent = label;
        votes.append(alternate);
      }
    });
    evidence.append(row);
  }
}

try {
  const response = await fetch('./replay.json');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const replay: Replay = await response.json();
  validate(replay);
  document.querySelector('#scope')!.textContent = `${replay.date}・${replay.district}・${replay.election}・${replay.start.slice(0, 5)}–${replay.end.slice(0, 5)}（${replay.timezone}）`;
  document.querySelector('#coverage')!.textContent = `${replay.observations.filter(entry => entry.status === 'observed').length} 筆票數畫面 ／ ${replay.observations.length} 個已記錄時段 ／ ${targets(replay).length * replay.sources.length} 個預定時段`;
  for (const candidate of replay.candidates) selectCandidate.add(new Option(candidate, candidate));
  selectCandidate.value = replay.candidates.find(candidate => replay.sources.some(source => segments(replay, source.id, candidate).length)) ?? replay.candidates[0];
  for (const source of replay.sources) {
    selectSource.add(new Option(source.name, source.id));
    const label = document.createElement('span');
    const swatch = svg('svg', { viewBox: '0 0 32 16', 'aria-hidden': 'true' });
    swatch.append(svg('line', { x1: 0, x2: 32, y1: 8, y2: 8, stroke: source.color, 'stroke-width': 3, 'stroke-dasharray': source.dash }));
    label.append(swatch, source.name);
    document.querySelector('#legend')!.append(label);
  }
  selectCandidate.addEventListener('change', () => draw(replay));
  selectSource.addEventListener('change', () => listEvidence(replay));
  draw(replay);
  listEvidence(replay);
} catch (error) {
  document.querySelector('#scope')!.textContent = '無法讀取回放資料。請重新整理後再試。';
  console.error(error);
}
