// Regenerate the numeric tables of the research report from the committed JSON (no hand-copied numbers).
// Usage: node scripts/research/report-tables.ts [--data data/research/2022] [--out docs/research-2022-tables.md]
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Frame, Population, ResearchSource } from '../../src/capture-research.ts';
import { argMap, readJson } from './tools.ts';

const { flags } = argMap(process.argv.slice(2));
const data = flags.get('data') ?? 'data/research/2022';
const out = flags.get('out') ?? 'docs/research-2022-tables.md';
const population = readJson<Population>(join(data, 'population.json'));
const catalog = readJson<{ generatedAt: string; tools: Record<string, string>; sources: (ResearchSource & { tier: string })[] }>(join(data, 'sources.json'));
const coverage = readJson<any>(join(data, 'coverage.json'));
const frames = readJson<{ frames: Frame[] }>(join(data, 'frames.json')).frames;
const reviews = existsSync(join(data, 'reviews.json')) ? readJson<{ reviews: { reviewer: string; action: string; frameId: string; raceId?: string; votes?: Record<string, number> }[] }>(join(data, 'reviews.json')).reviews : [];
const sensitivity = existsSync(join(data, 'sampling-sensitivity.json')) ? readJson<any>(join(data, 'sampling-sensitivity.json')) : null;
const poc = existsSync(join(data, 'poc-validation.json')) ? readJson<any>(join(data, 'poc-validation.json')) : null;
const accuracy = existsSync(join(data, 'review-accuracy.json')) ? readJson<any>(join(data, 'review-accuracy.json')) : null;

const raceName = new Map(population.races.map(r => [r.id, r.kind === 'mayor' ? `${r.city}長${r.voteDate !== '2022-11-26' ? `（${r.voteDate}）` : ''}` : `${r.city}${r.district}${r.legislatorDesc && r.legislatorDesc !== '區域' ? `（${r.legislatorDesc}）` : ''}`]));
const sourceName = new Map(catalog.sources.map(s => [s.id, s.name]));
const core = catalog.sources.filter(s => s.tier === 'core');
const lines: string[] = [];
const p = (s = '') => lines.push(s);
const pct = (a: number, b: number) => b ? `${(100 * a / b).toFixed(1)}%` : '—';
const taipei = (sec: number | null) => sec ? new Date((sec + 8 * 3600) * 1000).toISOString().slice(11, 16) : '—';

p('<!-- 由 scripts/research/report-tables.ts 產生，請勿手改；重跑：npm run research:report -->');
p(`# 2022 研究數據表（產生時間 ${new Date().toISOString()}）`);
p();
p('## A. 來源清冊與可用層級');
p();
p('| 來源 | 發行者（頻道） | 類型 | 影片 | 平台狀態 | 平台開始（臺北） | 長度 | 層級 | 畫面數 | 有畫面鐘 |');
p('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const source of catalog.sources) for (const video of source.videos) {
  const own = frames.filter(f => f.videoId === video.videoId);
  const sampled = own.some(f => !f.flags.includes('capture-failed'));
  p(`| ${source.name}${source.tier === 'extra' ? '（只清冊）' : ''} | ${video.channel} | ${source.kind} | [${video.videoId}](${video.url}) | ${video.liveStatus} | ${taipei(video.releaseTimestamp)} | ${(video.durationSeconds / 3600).toFixed(1)} h | ${sampled ? 'sampled' : video.tier} | ${own.length || '—'} | ${own.length ? pct(own.filter(f => f.timeBasis === 'screen-clock').length, own.length) : '—'} |`);
}
p();
p(`工具版本（${catalog.generatedAt}）：${Object.entries(catalog.tools).map(([k, v]) => `${k} ${v}`).join('；')}`);
p();
p('## B. 母體（中選會）');
p();
const mayors = population.races.filter(r => r.kind === 'mayor');
const council = population.races.filter(r => r.kind === 'council');
p(`- 首長：${mayors.length}（直轄市長 ${mayors.filter(r => r.subject === 'C1').length}、縣市長 ${mayors.filter(r => r.subject === 'C2').length}）；11/26 投票 ${mayors.filter(r => r.voteDate === '2022-11-26').length}；另有 ${mayors.filter(r => r.voteDate !== '2022-11-26').map(r => raceName.get(r.id)).join('、')}。`);
p(`- 議員選區：${council.length}（直轄市 ${council.filter(r => r.subject === 'T1').length}、縣市 ${council.filter(r => r.subject === 'T2').length}；區域 ${council.filter(r => r.legislatorDesc === '區域').length}、平地原住民 ${council.filter(r => r.legislatorDesc === '平地原住民').length}、山地原住民 ${council.filter(r => r.legislatorDesc === '山地原住民').length}），應選 ${council.reduce((s, r) => s + r.seats, 0)} 席，候選人 ${council.reduce((s, r) => s + r.candidates.length, 0)} 人。`);
p(`- 原始檔 ${population.rawFiles.length} 個（URL 與 SHA-256 在 population.json）；取得時間 ${population.retrievedAt}。`);
p();
p('## C. 每來源覆蓋（候補與目視複核）');
p();
const d = coverage.denominators;
p(`分母：首長 ${d.mayorRacesOnElectionDay}（11/26；嘉義市不在當晚）、議員選區 ${d.councilDistricts}、每來源 ${d.slotsPerSource} 個 5 分鐘格（${coverage.window.start}–${coverage.window.end}）。「偵測」含目前 OCR 候補及目視複核確認的票數欄。「確認」指有目視複核紀錄。`);
p();
p('| 來源 | 擷取畫面 | 讀到畫面鐘 | 有畫面的 5 分鐘格 | 首長偵測 | 首長確認 | 議員選區偵測 | 議員選區確認 |');
p('| --- | --- | --- | --- | --- | --- | --- | --- |');
for (const row of coverage.bySource) p(`| ${sourceName.get(row.source)} | ${row.framesCaptured} | ${row.framesWithClock} (${pct(row.framesWithClock, row.framesCaptured)}) | ${row.slotsWithFrames}/${d.slotsPerSource} | ${row.mayorRacesDetected}/${d.mayorRacesOnElectionDay} | ${row.mayorRacesConfirmed} | ${row.councilDistrictsDetected}/${d.councilDistricts} | ${row.councilDistrictsConfirmed} |`);
const t = coverage.totals;
p(`| **任一來源** | | | | **${t.mayorRacesDetectedAny}/${d.mayorRacesOnElectionDay}** | **${t.mayorRacesConfirmedAny}** | **${t.councilDistrictsDetectedAny}/${d.councilDistricts}** | **${t.councilDistrictsConfirmedAny}** |`);
p();
p('## D. 首長選舉 × 來源（有候補或複核確認的 5 分鐘格數）');
p();
p(`| 選舉 | ${core.map(s => s.name).join(' | ')} | 來源數 |`);
p(`| --- | ${core.map(() => '---').join(' | ')} | --- |`);
for (const race of mayors) {
  const cells = core.map(s => coverage.matrix.find((m: any) => m.raceId === race.id && m.source === s.id));
  p(`| ${raceName.get(race.id)} | ${cells.map(c => c ? `${c.slotsDetected}${c.slotsConfirmed ? `（✓${c.slotsConfirmed}）` : ''}` : '·').join(' | ')} | ${cells.filter(Boolean).length} |`);
}
p();
p('`·` = 這個來源在取樣畫面中沒有偵測到；不代表該台當晚完全沒播，也不代表零票。（✓n）= 其中 n 格有複核確認。');
p();
p('## E. 議員選區（依縣市）');
p();
p('| 縣市 | 選區數 | 任一來源偵測 | 偵測來源（選區數） |');
p('| --- | --- | --- | --- |');
for (const city of [...new Set(council.map(r => r.city))]) {
  const races = council.filter(r => r.city === city);
  const rows = coverage.byRace.filter((r: any) => races.some(x => x.id === r.raceId));
  const detected = rows.filter((r: any) => r.sourcesDetected.length);
  const bySrc = core.map(s => [s.name, rows.filter((r: any) => r.sourcesDetected.includes(s.id)).length] as const).filter(([, n]) => n);
  p(`| ${city} | ${races.length} | ${detected.length} | ${bySrc.map(([n, c]) => `${n} ${c}`).join('、') || '—'} |`);
}
p();
p('## F. 時間對齊：畫面鐘 − 平台推算（秒）');
p();
p('平台推算 = YouTube `release_timestamp` + 影片位置；只到分鐘的畫面鐘以整分鐘區間比較（落在區間內記為 0）。');
p();
p('| 來源 | 樣本 | 中位數 | 最小 | 最大 |');
p('| --- | --- | --- | --- | --- |');
for (const row of coverage.timing) p(`| ${sourceName.get(row.source)} | ${row.samples} | ${row.medianScreenMinusMetadataSeconds} | ${row.min} | ${row.max} |`);
const mismatched = core.map(s => [s.name, frames.filter(f => f.source === s.id && f.flags.includes('clock-mismatch')).length] as const).filter(([, n]) => n);
p();
p(`畫面鐘與推算差超過 15 分鐘（clock-mismatch，可能是插播舊片段、重播或誤讀）：${mismatched.map(([n, c]) => `${n} ${c}`).join('、') || '無'}。`);
if (poc) {
  p();
  p('## G. 對照人工轉錄（既有臺北 POC，39 格）');
  p();
  const s = poc.summary;
  p(`- 畫面鐘：${s.clockAgrees}/${s.clockCompared} 一致（到分鐘）。`);
  p(`- 臺北市長票數欄：人工判定有 ${s.humanObserved} 格，OCR 偵測到 ${s.taipeiPanelDetectedWhenHumanObserved} 格；人工判定非臺北的 ${s.humanNotTaipeiCells} 格中，OCR 誤判 ${s.taipeiPanelDetectedWhenHumanSaidNotTaipei} 格。`);
  p(`- 候選人票數：比對 ${s.candidateVotesCompared} 個值，OCR 完全相同 ${s.candidateVotesOcrExact}、讀錯 ${s.candidateVotesOcrWrong}、未讀到 ${s.candidateVotesOcrMissing}。`);
}
if (sensitivity) {
  p();
  p('## H. 取樣密度敏感度（10 秒連拍子抽樣）');
  p();
  p('| 連拍 | 畫面鐘 | 首長 10s | 首長 30s（最少–最多） | 首長 60s | 首長 300s | 議員 10s | 議員 60s | 議員 300s |');
  p('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  const r = (o: any) => `${o.min}–${o.max}`;
  for (const b of sensitivity.bursts) p(`| ${sourceName.get(b.burst.split('/')[0])} ${b.fromOffset}–${b.toOffset}s | ${b.fromClock ?? '?'}–${b.toClock ?? '?'} | ${b.mayorRaces10s} | ${r(b.mayorRaces30s)} | ${r(b.mayorRaces60s)} | ${r(b.mayorRaces300s)} | ${b.councilDistricts10s} | ${r(b.councilDistricts60s)} | ${r(b.councilDistricts300s)} |`);
}
p();
p('## I. 複核');
p();
const byReviewer = new Map<string, number>();
for (const r of reviews) byReviewer.set(r.reviewer, (byReviewer.get(r.reviewer) ?? 0) + 1);
p(`複核紀錄 ${reviews.length} 筆（${[...byReviewer].map(([k, v]) => `${k} ${v}`).join('、') || '無'}）；涵蓋畫面 ${new Set(reviews.map(r => r.frameId)).size} 張。`);
if (accuracy) {
  p();
  p('| 來源 | 複核的 OCR 候補（選舉×畫面） | 確認 | 否定 | 候補精確率 | 漏抓（複核新增） | 票數比對 | OCR 票數完全相同 |');
  p('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const row of accuracy.bySource) p(`| ${sourceName.get(row.source) ?? row.source} | ${row.proposals} | ${row.confirmed} | ${row.rejected} | ${pct(row.confirmed, row.proposals)} | ${row.missedAdded} | ${row.votesCompared} | ${row.votesExact} |`);
  const a = accuracy.total;
  p(`| **合計** | ${a.proposals} | ${a.confirmed} | ${a.rejected} | ${pct(a.confirmed, a.proposals)} | ${a.missedAdded} | ${a.votesCompared} | ${a.votesExact} |`);
}
writeFileSync(out, `${lines.join('\n')}\n`);
console.log(`wrote ${out}`);
