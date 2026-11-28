import { readingKey, type Reading } from './tally.ts';
import { alignFrames } from './aggregation.ts';

export type ObservationFrame = {
  id: string;
  source: string;
  capturedAt: string;
  imagePath: string;
  reading: Reading | null;
  confidence?: number;
};

export type FindingKind = 'decrease' | 'surge' | 'disagreement' | 'stale' | 'invalid';
export type Finding = {
  id: string;
  frameId: string;
  kind: FindingKind;
  severity: 'info' | 'warning' | 'critical';
  message: string;
  relatedFrameIds: string[];
  createdAt: string;
  status: 'open' | 'resolved' | 'dismissed';
};

export type Correction = {
  id: string;
  frameId: string;
  before: Reading | null;
  after: Reading | null;
  reason: string;
  actor: 'agent' | 'reviewer';
  evidenceFrameIds: string[];
  createdAt: string;
};

export type CorrectionLog = { frames: ObservationFrame[]; findings: Finding[]; corrections: Correction[] };

const iso = () => new Date().toISOString();
const clone = <T>(value: T): T => structuredClone(value);

export function detectFindings(frames: ObservationFrame[], now = iso()): Finding[] {
  const findings: Finding[] = [];
  for (const frame of frames) if (!frame.reading) findings.push({ id: `${frame.id}:invalid`, frameId: frame.id, kind: 'invalid', severity: 'warning',
    message: '截圖未能辨識出可驗證的票數資料', relatedFrameIds: [], createdAt: now, status: 'open' });
  const bySource = new Map<string, ObservationFrame[]>();
  for (const frame of frames) bySource.set(frame.source, [...(bySource.get(frame.source) ?? []), frame]);
  for (const sourceFrames of bySource.values()) {
    const ordered = [...sourceFrames].sort((left, right) => left.capturedAt.localeCompare(right.capturedAt));
    for (let index = 1; index < ordered.length; index += 1) {
      const previous = ordered[index - 1];
      const current = ordered[index];
      if (!previous.reading || !current.reading || previous.reading.contest !== current.reading.contest) continue;
      const decreases = Object.entries(current.reading.votes).filter(([id, votes]) => votes < (previous.reading?.votes[id] ?? 0));
      const surges = Object.entries(current.reading.votes).filter(([id, votes]) => {
        const prior = previous.reading?.votes[id];
        return prior !== undefined && votes - prior > Math.max(500, prior * 0.3);
      });
      if (decreases.length) findings.push({ id: `${current.id}:decrease`, frameId: current.id, kind: 'decrease', severity: 'critical',
        message: `票數下降：${decreases.map(([id]) => id).join('、')}`, relatedFrameIds: [previous.id], createdAt: now, status: 'open' });
      if (surges.length) findings.push({ id: `${current.id}:surge`, frameId: current.id, kind: 'surge', severity: 'warning',
        message: `票數跳增：${surges.map(([id]) => id).join('、')}`, relatedFrameIds: [previous.id], createdAt: now, status: 'open' });
      if (readingKey(previous.reading) === readingKey(current.reading)) findings.push({ id: `${current.id}:stale`, frameId: current.id, kind: 'stale', severity: 'info',
        message: '連續畫面讀值相同，可能是畫面未更新', relatedFrameIds: [previous.id], createdAt: now, status: 'open' });
    }
  }
  for (const group of alignFrames(frames, 90)) {
    const sameTime = group.frames;
    const readings = sameTime.filter(frame => frame.reading).map(frame => readingKey(frame.reading!));
    if (sameTime.length > 1 && new Set(readings).size > 1) {
      const first = sameTime[0];
      findings.push({ id: `${group.id}:disagreement`, frameId: first.id, kind: 'disagreement', severity: 'warning',
        message: '同一時間不同來源的讀值不一致，需回看原始畫面', relatedFrameIds: sameTime.slice(1).map(frame => frame.id), createdAt: now, status: 'open' });
    }
  }
  return findings;
}

export class CorrectionStore {
  private log: CorrectionLog;
  constructor(log: CorrectionLog = { frames: [], findings: [], corrections: [] }) { this.log = clone(log); }
  snapshot(): CorrectionLog { return clone(this.log); }
  addFrame(frame: ObservationFrame) {
    if (this.log.frames.some(candidate => candidate.id === frame.id)) throw new Error(`Duplicate frame: ${frame.id}`);
    this.log.frames.push(clone(frame));
    return this.refreshFindings();
  }
  refreshFindings() {
    const existing = new Map(this.log.findings.map(finding => [finding.id, finding]));
    for (const finding of detectFindings(this.log.frames)) if (!existing.has(finding.id)) this.log.findings.push(finding);
    return this.log.findings.filter(finding => finding.status === 'open').map(clone);
  }
  correct(frameId: string, after: Reading | null, reason: string, actor: Correction['actor'], evidenceFrameIds: string[] = []) {
    const frame = this.log.frames.find(candidate => candidate.id === frameId);
    if (!frame) throw new Error(`Unknown frame: ${frameId}`);
    if (!reason.trim()) throw new Error('Correction reason is required');
    if (!evidenceFrameIds.every(id => this.log.frames.some(candidate => candidate.id === id))) throw new Error('Unknown evidence frame');
    const correction: Correction = { id: `${frameId}:r${this.log.corrections.length + 1}`, frameId, before: clone(frame.reading), after: clone(after),
      reason: reason.trim(), actor, evidenceFrameIds: [...evidenceFrameIds], createdAt: iso() };
    this.log.corrections.push(correction);
    frame.reading = clone(after);
    for (const finding of this.log.findings.filter(candidate => candidate.status === 'open' &&
      (candidate.frameId === frameId || candidate.relatedFrameIds.includes(frameId)))) finding.status = 'resolved';
    return clone(correction);
  }
  dismiss(findingId: string) {
    const finding = this.log.findings.find(candidate => candidate.id === findingId);
    if (!finding) throw new Error(`Unknown finding: ${findingId}`);
    finding.status = 'dismissed';
  }
}
