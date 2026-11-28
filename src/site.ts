import { assembleEditions, phases, readEditions } from './research.ts';
import type { Edition } from './research.ts';
import type { AggregationSnapshot } from './aggregation.ts';

function byId<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}

const format = new Intl.NumberFormat('zh-TW');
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

function capturedLabel(value: string | undefined) {
  return value === undefined ? '未記錄' : taiwanTime.format(new Date(value));
}

const samplingNote: Record<AggregationSnapshot['sampling']['reason'], string> = {
  'insufficient-evidence': '證據不足，維持高頻',
  moving: '領先或得票率仍在變動',
  inconsistent: '來源數字分歧，維持高頻',
  converged: '收斂後自動降頻',
};

function metricCard(label: string, value: string, note: string) {
  const card = element('div', undefined, 'aggregation-metric');
  card.append(element('dt', label), element('dd', value), element('small', note));
  return card;
}

function renderAggregation(snapshot: AggregationSnapshot | undefined) {
  const section = byId('aggregation');
  section.hidden = false;
  const summary = byId('aggregation-summary');
  if (!snapshot) {
    summary.textContent = '聚合資料暫時無法載入。';
    return;
  }
  const status = byId('aggregation-status');
  const metrics = byId('aggregation-metrics');
  const candidates = byId('aggregation-candidates');
  const sources = byId('aggregation-sources');
  const method = byId('aggregation-method');
  status.textContent = snapshot.status === 'collecting' ? '即時聚合進行中' : snapshot.status === 'archive' ? '聚合已封存' : '開票前準備';
  summary.textContent = snapshot.note ?? `${snapshot.sourceCount} 個來源・${snapshot.frameCount} 張已保存畫面・${snapshot.aggregates.length} 組已對齊票數`;
  metrics.replaceChildren(
    metricCard('來源', format.format(snapshot.sourceCount), '已收到畫面的來源'),
    metricCard('畫面', format.format(snapshot.frameCount), '保留原始證據的張數'),
    metricCard('對齊組', format.format(snapshot.aggregates.length), '通過時間與選區對齊'),
    metricCard('待複核', format.format(snapshot.openFindingCount), '仍開啟的異常'),
    metricCard('下次取樣', `${snapshot.sampling.intervalSeconds} 秒`, samplingNote[snapshot.sampling.reason]),
  );
  candidates.replaceChildren();
  sources.replaceChildren();
  const latest = [...snapshot.aggregates].sort((left, right) => right.at.localeCompare(left.at))[0];
  if (latest) {
    candidates.append(element('h3', `最近對齊：${latest.contest}`),
      element('p', `${latest.sourceCount} 個來源・${latest.at}・${snapshot.openFindingCount} 筆待複核`));
    for (const finding of latest.consistency?.findings ?? []) candidates.append(element('p', finding.message, `aggregation-finding ${finding.severity}`));
    const list = element('ol', undefined, 'aggregation-candidates');
    for (const candidate of latest.candidates) {
      const row = element('li');
      row.append(element('strong', candidate.id), element('span', `${format.format(Math.round(candidate.votes))} 票`));
      const range = candidate.sources > 1 && candidate.min !== undefined && candidate.max !== undefined
        ? `${format.format(candidate.min)}–${format.format(candidate.max)} 票` : `分歧 ${format.format(Math.round(candidate.spread))} 票`;
      row.append(element('small', `勝率 ${Math.round(candidate.probability * 100)}%・${candidate.sources} 個來源・各台 ${range}`));
      list.append(row);
    }
    candidates.append(list);
  } else {
    candidates.append(element('p', '尚無可公開的對齊票數；未辨識或未對齊的畫面不會被當成零票。'));
  }
  const sourceRows = snapshot.sources ?? [];
  if (sourceRows.length) {
    sources.append(element('h3', '來源狀態'));
    const list = element('ul', undefined, 'aggregation-source-list');
    for (const source of sourceRows) {
      const state = source.readingCount ? '已有讀值' : '尚未讀到票數';
      const item = element('li');
      item.append(element('strong', source.label), element('span', `${state}・${source.readingCount}/${source.frameCount} 張`));
      if (source.latestCapturedAt) item.append(element('small', `最近擷取 ${capturedLabel(source.latestCapturedAt)}`));
      list.append(item);
    }
    sources.append(list);
  }
  method.textContent = `取樣間隔 ${snapshot.sampling.intervalSeconds} 秒・${snapshot.sampling.converged ? `已收斂（連續 ${snapshot.sampling.stableRuns} 次）` : samplingNote[snapshot.sampling.reason]}・${snapshot.correctionCount} 筆可回溯修正`;
}

function renderEdition(edition: Edition) {
  byId('state-2026').textContent = phases[edition.phase ?? 'preparation'];
  byId('scope-kicker').textContent = `2026 地方選舉・${phases[edition.phase ?? 'preparation']}`;
  const note = byId('edition-note');
  note.textContent = [edition.note, edition.updatedAt ? `進度更新於 ${capturedLabel(edition.updatedAt)}（臺灣時間）` : '']
    .filter(Boolean).join(' ');
  note.hidden = !note.textContent;
}

async function loadResearch() {
  const response = await fetch('./research.json');
  if (response.status === 404) return;
  if (!response.ok) throw new Error(`Research HTTP ${response.status}`);
  return readEditions(await response.json());
}

async function loadAggregation(): Promise<AggregationSnapshot | undefined> {
  const response = await fetch('./aggregation-2026.json');
  if (!response.ok) return;
  const data = await response.json() as AggregationSnapshot;
  if (data?.version === 1 && Array.isArray(data.aggregates) && data.sampling) return data;
}

const [researchResult, aggregationResult] = await Promise.allSettled([loadResearch(), loadAggregation()]);
const research = researchResult.status === 'fulfilled' ? researchResult.value : undefined;
if (researchResult.status === 'rejected') {
  const alert = byId('load-status');
  alert.textContent = '採集進度資料暫時無法載入。';
  alert.hidden = false;
}
renderEdition(assembleEditions(undefined, research ?? []).find(edition => edition.year === 2026)!);
renderAggregation(aggregationResult.status === 'fulfilled' ? aggregationResult.value : undefined);
