type Readings = {
  sourceId: string;
  recordedAt: string;
  total: number;
  tsaiSharePercent: number | null;
  errorPoints: number | null;
  totalRatio: number | null;
};
type Slot = { time: string; archiveUrl: string; readings: Readings[] };
type Summary = {
  sourceId: string;
  samples: number;
  firstRecordedAt: string | null;
  lastRecordedAt: string | null;
  meanAbsoluteErrorPoints: number | null;
  meanAbsoluteError17To18Points: number | null;
  leadSlotsBefore19: number | null;
  declineCount: number;
  earliestObservedStableWithinOnePoint: string | null;
};
type Archive = {
  archiveUrl: string;
  official: { url: string; total: number; tsaiSharePercent: number };
  sources: { id: string; name: string; kind: string }[];
  slots: Slot[];
  summaries: Summary[];
};

const integer = new Intl.NumberFormat('zh-TW');
const decimals = new Intl.NumberFormat('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const format = (value: number | null | undefined, suffix = '') => value == null ? '—' : decimals.format(value) + suffix;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, value?: string) {
  const node = document.createElement(tag);
  if (value) node.textContent = value;
  return node;
}

function external(url: string, label: string) {
  const anchor = element('a', label);
  anchor.href = url;
  anchor.target = '_blank';
  anchor.rel = 'noopener';
  return anchor;
}

function table(headers: string[], rows: string[][]) {
  const region = element('div');
  region.className = 'table-scroll';
  region.tabIndex = 0;
  region.setAttribute('role', 'region');
  region.setAttribute('aria-label', '可左右滑動的報票比較表');
  const grid = element('table');
  const heading = grid.createTHead().insertRow();
  for (const header of headers) {
    const cell = element('th', header);
    cell.scope = 'col';
    heading.append(cell);
  }
  const body = grid.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    for (const value of values) row.insertCell().textContent = value;
  }
  region.append(grid);
  return region;
}

function render(archive: Archive, root: HTMLElement) {
  const sourcesById = new Map(archive.sources.map(source => [source.id, source]));
  const name = (id: string) => sourcesById.get(id)?.name ?? id;
  const sources = element('p');
  sources.append('比較使用公視原站保留的人工登錄及官方即時資料。時間採登錄時間（臺灣時間）。',
    external(archive.archiveUrl, '公視原始頁 ↗'));
  const official = element('p', `本屆中選會正式有效票 ${integer.format(archive.official.total)} 票，蔡英文得票率 ${format(archive.official.tsaiSharePercent, '%')}。`);
  official.append(external(archive.official.url, '中選會公告 ↗'));

  const best = [...archive.summaries].sort((a, b) => {
    const aIsMedia = sourcesById.get(a.sourceId)?.kind === 'media';
    const bIsMedia = sourcesById.get(b.sourceId)?.kind === 'media';
    return Number(bIsMedia) - Number(aIsMedia) ||
      (a.meanAbsoluteErrorPoints ?? Infinity) - (b.meanAbsoluteErrorPoints ?? Infinity);
  });
  const summary = table(['來源', '可用時段', '平均差距（百分點）', '17:00–18:00 平均差距（百分點）', '首次穩定進入 ±1 百分點', '19:00 前居首次數', '票數下降時段'],
    best.map(item => [
      name(item.sourceId),
      item.samples ? `${item.samples} 格｜${item.firstRecordedAt}–${item.lastRecordedAt}` : '—',
      format(item.meanAbsoluteErrorPoints), format(item.meanAbsoluteError17To18Points),
      item.earliestObservedStableWithinOnePoint ?? '—',
      sourcesById.get(item.sourceId)?.kind === 'media' ? String(item.leadSlotsBefore19 ?? '—') : '—',
      String(item.declineCount),
    ]));
  const method = element('p', '差距依蔡英文得票率計算。「居首」比較同一時段的媒體報票總數。來源缺漏會影響比較，請同時查看各台的時段數。進入 ±1 個百分點的時段只依後續現存樣本判定。');

  const selector = element('select');
  const label = element('label', '十分鐘時段 ');
  label.append(selector);
  for (const slot of archive.slots) selector.add(new Option(slot.time, slot.time));
  selector.value = archive.slots.find(slot => slot.time === '17:00')?.time ?? selector.value;
  const detail = element('div');
  function renderSlot() {
    const slot = archive.slots.find(item => item.time === selector.value);
    if (!slot) return;
    const rows = slot.readings.map(item => [
      name(item.sourceId), item.recordedAt, integer.format(item.total),
      format(item.tsaiSharePercent, '%'), format(item.errorPoints), format(item.totalRatio),
    ]);
    detail.replaceChildren(rows.length
      ? table(['來源', '登錄時間', '報票總數', '蔡英文得票率', '較正式結果（百分點）', '總票數／媒體平均'], rows)
      : element('p', '本時段沒有新登錄資料。'),
    external(slot.archiveUrl, '本時段原始資料 ↗'));
  }
  selector.addEventListener('change', renderSlot);
  renderSlot();
  root.replaceChildren(sources, official, method, summary, label, detail);
}

async function load() {
  const section = document.getElementById('pts-reference');
  const root = document.getElementById('pts-reference-content');
  if (!section || !root) return;
  try {
    const response = await fetch('./research/2020/pts-reference.json');
    if (!response.ok) return;
    const archive: Archive = await response.json();
    render(archive, root);
    section.hidden = false;
  } catch {
    // The replay is optional on deployments built without the public reference data.
  }
}

void load();
