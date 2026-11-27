import { MapView } from './map-view.ts';
import type { Box, MapArea } from './map-view.ts';

type Votes = Record<string, number>;
type Candidate = { no: number; name: string; deputy: string; party: string; votes: number };
type Nominee = { no: number; name: string; party: string; votes: number; share: number; elected: boolean };
type Party = { name: string; votes: number; share: number; seats: number };
type Official = { candidates: Candidate[]; counties: Record<string, Votes>; districts: { name: string; candidates: Nominee[] }[]; parties: Party[] };
type Reading = { sourceId: string; recordedAt: string; votes: Votes; total: number };
type Slot = { time: string; archiveUrl: string; readings: Reading[] };
type Archive = { sources: { id: string; name: string }[]; slots: Slot[] };

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const number = new Intl.NumberFormat('zh-TW');
const percent = new Intl.NumberFormat('zh-TW', { style: 'percent', maximumFractionDigits: 2 });
const colors = ['#9d4d26', '#2857a0', '#187756'];
type CandidateResult = Pick<Candidate, 'no' | 'name' | 'votes'>;
const total = (votes: Votes) => Object.values(votes).reduce((sum, value) => sum + value, 0);
const titleUrl = new URL(location.href);
const selectedMetric = (group: string) => document.querySelector<HTMLInputElement>(`input[name="${group}"]:checked`)!.value;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

async function read<T>(url: string): Promise<T> {
  const result = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!result.ok) throw new Error(`${url} returned ${result.status}`);
  return result.json();
}

function meter(values: CandidateResult[], max: number) {
  const track = el('div', undefined, 'meter');
  track.setAttribute('aria-hidden', 'true');
  for (const value of values) {
    const fill = el('span');
    fill.style.backgroundColor = colors[value.no - 1];
    fill.style.width = max ? `${value.votes / max * 100}%` : '0';
    track.append(fill);
  }
  return track;
}

function showPresident(candidates: Candidate[]) {
  const sum = candidates.reduce((sum, item) => sum + item.votes, 0);
  const winner = Math.max(...candidates.map(item => item.votes));
  get('president-cards').replaceChildren(...candidates.map(candidate => {
    const card = el('article', undefined, 'candidate');
    card.style.setProperty('--candidate', colors[candidate.no - 1]);
    const ballot = el('span', String(candidate.no), 'ballot');
    const heading = el('h3', candidate.name);
    const team = el('div', undefined, 'team');
    team.append(ballot, heading);
    if (candidate.votes === winner) team.append(el('span', '當選', 'elected'));
    const count = el('p', undefined, 'candidate-count');
    count.append(el('strong', number.format(candidate.votes)), ' 票');
    card.append(el('p', candidate.party, 'party-name'), team, el('p', `副總統 ${candidate.deputy}`, 'deputy'), count,
      meter([candidate], sum), el('p', percent.format(candidate.votes / sum), 'candidate-share'));
    return card;
  }));
}

function showCounties(official: Official, areas: MapArea[]) {
  const select = get<HTMLSelectElement>('county');
  for (const area of areas) select.add(new Option(area.name, area.id));
  const combined = areas.flatMap(area => area.box ? [area.box] : []);
  const bounds: Box = [Math.min(...combined.map(box => box[0])), Math.min(...combined.map(box => box[1])),
    Math.max(...combined.map(box => box[2])), Math.max(...combined.map(box => box[3]))];
  const map = new MapView(get<HTMLCanvasElement>('county-map'), region => {
    select.value = select.value === region.id ? '' : region.id;
    render(false);
  });
  function render(refit: boolean) {
    const area = areas.find(item => item.id === select.value);
    const counts = area ? official.counties[area.name] : Object.fromEntries(official.candidates.map(item => [item.name, item.votes]));
    get('county-title').textContent = area?.name ?? '全臺';
    const denominator = total(counts);
    get('county-results').replaceChildren(...official.candidates.map(candidate => {
      const votes = counts[candidate.name];
      const row = el('div', undefined, 'county-row');
      const label = el('div', undefined, 'value-row');
      label.append(el('span', candidate.name), el('strong', number.format(votes)), el('span', percent.format(votes / denominator)));
      row.append(label, meter([{ ...candidate, votes }], denominator));
      return row;
    }));
    map.setRegions(areas, area => {
      const values = official.counties[area.name];
      const winner = official.candidates.reduce((a, b) => values[b.name] > values[a.name] ? b : a);
      return colors[winner.no - 1];
    }, bounds, area?.id ?? '', refit);
  }
  select.addEventListener('change', () => render(false));
  render(true);
}

function showLegislature(official: Official) {
  const select = get<HTMLSelectElement>('leg-district');
  official.districts.forEach((district, i) => select.add(new Option(district.name, String(i))));
  function showDistrict() {
    const district = official.districts[Number(select.value)];
    const body = get('leg-results');
    body.replaceChildren();
    for (const candidate of district.candidates) {
      const row = document.createElement('tr');
      const name = row.insertCell();
      name.append(el('strong', `${candidate.no} ${candidate.name}`), el('small', candidate.party));
      if (candidate.elected) name.append(el('span', '當選', 'elected'));
      row.insertCell().textContent = number.format(candidate.votes);
      row.insertCell().textContent = percent.format(candidate.share / 100);
      body.append(row);
    }
  }
  select.addEventListener('change', showDistrict);
  showDistrict();
  function showParties() {
    const seats = selectedMetric('party-metric') === 'seats';
    const max = Math.max(...official.parties.map(party => seats ? party.seats : party.votes));
    get('party-results').replaceChildren(...official.parties.map(party => {
      const row = el('div', undefined, 'party-row');
      const label = el('div', undefined, 'value-row');
      const value = seats ? party.seats : party.votes;
      label.append(el('span', party.name), el('strong', number.format(value) + (seats ? ' 席' : ' 票')),
        el('span', percent.format(party.share / 100)));
      row.append(label, meter([{ no: 3, name: party.name, votes: value }], max));
      return row;
    }));
  }
  document.querySelectorAll('[name="party-metric"]').forEach(item => item.addEventListener('change', showParties));
  showParties();
}

function showReplay(archive: Archive, candidates: Candidate[]) {
  const slider = get<HTMLInputElement>('replay-time');
  const play = get<HTMLButtonElement>('play');
  const board = get('replay-board');
  const clock = get<HTMLOutputElement>('replay-clock');
  const link = get<HTMLAnchorElement>('archive-slot');
  slider.max = String(archive.slots.length - 1);
  const requested = archive.slots.findIndex(slot => slot.time === titleUrl.searchParams.get('time'));
  const initial = archive.slots.findIndex(slot => slot.time === '17:00');
  slider.value = String(requested >= 0 ? requested : Math.max(0, initial));
  let timer: number | undefined;
  function render() {
    const slot = archive.slots[Number(slider.value)];
    const share = selectedMetric('replay-metric') === 'share';
    clock.value = slot.time;
    slider.setAttribute('aria-valuetext', slot.time);
    link.href = slot.archiveUrl;
    if (!slot.readings.length) {
      board.replaceChildren(el('p', '本時段沒有新登錄的票數。', 'notice'));
      return;
    }

    const max = Math.max(...slot.readings.map(reading => reading.total));
    const readings = new Map(slot.readings.map(reading => [reading.sourceId, reading]));
    board.replaceChildren(...archive.sources.map(source => {
      const reading = readings.get(source.id);
      const row = el('article', undefined, 'station');
      const label = el('div', undefined, 'station-name');
      label.append(el('h3', source.name));
      if (!reading) {
        row.append(label, el('p', '這一格沒有新登錄', 'station-gap'));
        return row;
      }
      label.append(el('time', reading.recordedAt));
      const votes = candidates.map(candidate => ({ ...candidate, votes: reading.votes[candidate.name] }));
      const labels = el('div', undefined, 'vote-labels');
      for (const entry of votes) {
        const item = el('div', undefined, 'vote-cell');
        item.style.setProperty('--candidate', colors[entry.no - 1]);
        item.append(el('span', entry.name), el('strong', share
          ? reading.total ? percent.format(entry.votes / reading.total) : '—'
          : number.format(entry.votes)));
        labels.append(item);
      }
      const details = el('div', undefined, 'station-details');
      details.append(meter(votes, share ? reading.total : max), labels);
      row.append(label, details);
      return row;
    }));
  }
  function pause() {
    window.clearInterval(timer);
    timer = undefined;
    play.textContent = '播放回放';
  }
  play.addEventListener('click', () => {
    if (timer !== undefined) { pause(); return; }
    if (slider.value === slider.max) { slider.value = '0'; render(); }
    play.textContent = '暫停回放';
    timer = window.setInterval(() => {
      slider.stepUp();
      render();
      if (slider.value === slider.max) pause();
    }, 1250);
  });
  slider.addEventListener('input', () => { pause(); render(); });
  document.querySelectorAll('[name="replay-metric"]').forEach(item => item.addEventListener('change', render));
  render();
}

async function start() {
  const [official, archive, geography] = await Promise.all([
    read<Official>('/research/2020/official-results.json'),
    read<Archive>('/research/2020/pts-reference.json'),
    read<{ counties: MapArea[] }>('/map/taiwan.json'),
  ]);
  showPresident(official.candidates);
  showCounties(official, geography.counties.filter(area => Object.hasOwn(official.counties, area.name)));
  showLegislature(official);
  showReplay(archive, official.candidates);
}

void start().catch(() => { get('load-error').hidden = false; });
