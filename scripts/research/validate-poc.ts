// Compare the automated pipeline with the hand-transcribed 2022 Taipei POC (data/replay.json) at the exact
// same video offsets. The POC is the ground truth here; OCR output is scored against it, never the reverse.
// Usage: node scripts/research/validate-poc.ts --frames scratch/research/2022-poc-data/frames.json --out data/research/2022/poc-validation.json
import { writeFileSync } from 'node:fs';
import type { Frame } from '../../src/capture-research.ts';
import type { Replay } from '../../src/replay.ts';
import { argMap, readJson } from './tools.ts';

const { flags } = argMap(process.argv.slice(2));
const replay = readJson<Replay>('data/replay.json');
const frames = readJson<{ frames: Frame[] }>(flags.get('frames') ?? 'scratch/research/2022-poc-data/frames.json').frames;
const TAIPEI = '2022-C1-63_000';
const rows = [];
for (const obs of replay.observations) {
  const source = replay.sources.find(s => s.id === obs.source)!;
  const frame = frames.find(f => f.videoId === source.videoId && f.offsetSeconds === obs.offsetSeconds);
  const taipei = frame?.races.find(r => r.raceId === TAIPEI);
  const votes = obs.votes ?? {};
  const compared = Object.entries(votes).map(([name, value]) => ({ name, human: value, ocr: taipei?.votes?.[name] ?? null, match: taipei?.votes?.[name] === value }));
  rows.push({
    source: obs.source, offsetSeconds: obs.offsetSeconds, humanStatus: obs.status, humanScreenTime: obs.screenTime, humanPanelLabel: obs.panelLabel,
    ocrScreenClock: frame?.screenClock ?? null, ocrTaipeiStatus: taipei?.status ?? 'none',
    clockAgrees: frame?.screenClock && obs.screenTime ? obs.screenTime.startsWith(frame.screenClock.slice(0, 5)) : null,
    otherRacesDetected: frame?.races.filter(r => r.status === 'panel-detected' && r.raceId !== TAIPEI).map(r => r.raceId) ?? [],
    votes: compared,
  });
}
const observed = rows.filter(r => r.humanStatus === 'observed');
const notTaipei = rows.filter(r => r.humanStatus !== 'observed');
const allVotes = observed.flatMap(r => r.votes);
const summary = {
  cells: rows.length,
  humanObserved: observed.length,
  taipeiPanelDetectedWhenHumanObserved: observed.filter(r => r.ocrTaipeiStatus === 'panel-detected').length,
  taipeiPanelDetectedWhenHumanSaidNotTaipei: notTaipei.filter(r => r.ocrTaipeiStatus === 'panel-detected').length,
  humanNotTaipeiCells: notTaipei.length,
  clockCompared: rows.filter(r => r.clockAgrees !== null).length,
  clockAgrees: rows.filter(r => r.clockAgrees === true).length,
  candidateVotesCompared: allVotes.length,
  candidateVotesOcrExact: allVotes.filter(v => v.match).length,
  candidateVotesOcrMissing: allVotes.filter(v => v.ocr === null).length,
  candidateVotesOcrWrong: allVotes.filter(v => v.ocr !== null && !v.match).length,
};
writeFileSync(flags.get('out') ?? 'data/research/2022/poc-validation.json', `${JSON.stringify({ schema: 'tally-poc-validation/1', generatedAt: new Date().toISOString(), groundTruth: 'data/replay.json (hand transcription)', summary, rows }, null, 1)}\n`);
console.log(JSON.stringify(summary, null, 1));
for (const r of rows) console.log(`${r.source}\t${r.offsetSeconds}\t${r.humanStatus}\t${r.humanScreenTime}/${r.ocrScreenClock}\t${r.ocrTaipeiStatus}\t${r.votes.map(v => `${v.name}:${v.human}/${v.ocr}`).join(' ')}`);
