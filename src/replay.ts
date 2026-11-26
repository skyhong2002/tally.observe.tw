export type Status = 'observed' | 'other-district' | 'no-panel' | 'unreadable' | 'unaligned' | 'unavailable';
export type SourceKind = 'media-web' | 'tv-live' | 'official';
export type Availability = 'available' | 'replay-only' | 'preparation' | 'unverified' | 'unavailable' | 'interrupted';
export type Source = {
  id: string; name: string; color: string; dash: string;
  videoId?: string; url?: string; kind?: SourceKind; availability?: Availability;
  checkedAt?: string; note?: string;
};
export type Observation = {
  source: string;
  target: string;
  status: Status;
  screenTime?: string;
  capturedAt?: string;
  offsetSeconds?: number;
  evidenceUrl?: string;
  panelLabel?: string;
  note?: string;
  votes?: Record<string, number>;
  voteOffsets?: Record<string, number>;
};
export type Replay = {
  date: string; timezone: string; utcOffset: string; election: string; district: string;
  panelLabels: string[]; start: string; end: string; intervalSeconds: number;
  candidates: string[]; sources: Source[]; observations: Observation[];
};

export const statusNames: Record<Status | 'pending', string> = {
  observed: '已辨讀', 'other-district': '其他選區', unreadable: '數字不可辨讀',
  'no-panel': '未顯示候選人票數欄', unaligned: '時間未對齊', unavailable: '未能取樣', pending: '尚未記錄',
};

export function seconds(clock: string): number {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(clock)) throw new Error(`Invalid clock: ${clock}`);
  const [hours, minutes, secs] = clock.split(':').map(Number);
  return hours * 3600 + minutes * 60 + secs;
}

export function screenSeconds(clock: string): number {
  return seconds(clock.length === 5 ? `${clock}:00` : clock);
}

export function targets(replay: Replay): string[] {
  const start = seconds(replay.start);
  const end = seconds(replay.end);
  if (!Number.isSafeInteger(replay.intervalSeconds) || replay.intervalSeconds <= 0 || end < start ||
    (end - start) % replay.intervalSeconds !== 0) throw new Error('Invalid sampling grid');
  return Array.from({ length: (end - start) / replay.intervalSeconds + 1 }, (_, index) =>
    new Date((start + index * replay.intervalSeconds) * 1000).toISOString().slice(11, 19));
}

export function timestamp(source: Source, offset?: number): string {
  if (!source.videoId) {
    if (offset !== undefined || !publicUrl(source.url)) throw new Error('Source has no replay location');
    return source.url!;
  }
  const url = new URL('https://www.youtube.com/watch');
  url.searchParams.set('v', source.videoId);
  if (offset !== undefined) url.searchParams.set('t', `${offset}s`);
  return url.href;
}

export function publicUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function isInstant(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value));
}

export function validate(replay: Replay): void {
  const grid = new Set(targets(replay));
  const sources = new Map(replay.sources.map(source => [source.id, source]));
  const seen = new Set<string>();
  if (sources.size !== replay.sources.length || replay.sources.some(source =>
    (source.videoId !== undefined && (typeof source.videoId !== 'string' || !/^[\w-]{11}$/.test(source.videoId))) ||
    (source.url !== undefined && !publicUrl(source.url)) || (!source.videoId && !source.url))) {
    throw new Error('Invalid replay sources');
  }
  for (const entry of replay.observations) {
    const key = `${entry.source}/${entry.target}`;
    const source = sources.get(entry.source);
    if (!source || !grid.has(entry.target) || seen.has(key)) throw new Error(`Invalid or duplicate slot: ${key}`);
    seen.add(key);
    if (!Object.hasOwn(statusNames, entry.status) || String(entry.status) === 'pending') throw new Error(`Invalid status: ${key}`);
    if (entry.offsetSeconds !== undefined && (!source.videoId || !Number.isSafeInteger(entry.offsetSeconds) || entry.offsetSeconds < 0)) throw new Error(`Invalid offset: ${key}`);
    if (entry.evidenceUrl !== undefined && !publicUrl(entry.evidenceUrl)) throw new Error(`Invalid evidence URL: ${key}`);
    if (entry.capturedAt !== undefined && !isInstant(entry.capturedAt)) throw new Error(`Invalid capture time: ${key}`);
    if (entry.screenTime !== undefined) {
      const delta = screenSeconds(entry.screenTime) - seconds(entry.target);
      const uncertainty = entry.screenTime.length === 5 ? 59 : 0;
      if (delta < -replay.intervalSeconds / 2 || delta + uncertainty >= replay.intervalSeconds / 2) throw new Error(`Screen clock outside slot: ${key}`);
    }
    const hasEvidence = entry.evidenceUrl !== undefined || entry.offsetSeconds !== undefined;
    const hasTime = entry.screenTime !== undefined || (entry.evidenceUrl !== undefined && entry.capturedAt !== undefined);
    if (['observed', 'other-district', 'no-panel', 'unreadable'].includes(entry.status) &&
      (!hasEvidence || !hasTime || !entry.panelLabel?.trim())) {
      throw new Error(`Missing frame provenance: ${key}`);
    }
    if (entry.status !== 'observed') {
      if (entry.votes !== undefined || entry.voteOffsets !== undefined || !entry.note?.trim()) throw new Error(`Missing reason or unexpected votes: ${key}`);
      continue;
    }
    if (!replay.panelLabels.includes(entry.panelLabel ?? '')) throw new Error(`Wrong tally panel: ${key}`);
    const votes = Object.entries(entry.votes ?? {});
    if (!votes.length || votes.some(([name, count]) => !replay.candidates.includes(name) || !Number.isSafeInteger(count) || count < 0)) {
      throw new Error(`Invalid candidate votes: ${key}`);
    }
    if (Object.entries(entry.voteOffsets ?? {}).some(([name, offset]) =>
      !source.videoId || !Object.hasOwn(entry.votes ?? {}, name) || !Number.isSafeInteger(offset) || offset < 0)) throw new Error(`Invalid candidate evidence: ${key}`);
  }
}

export function segments(replay: Replay, sourceId: string, candidate: string): Observation[][] {
  const rows = new Map(replay.observations.filter(entry => entry.source === sourceId).map(entry => [entry.target, entry]));
  const groups: Observation[][] = [];
  let run: Observation[] = [];
  for (const target of targets(replay)) {
    const entry = rows.get(target);
    if (entry?.status === 'observed' && Object.hasOwn(entry.votes ?? {}, candidate)) {
      if (!run.length) groups.push(run);
      run.push(entry);
    } else run = [];
  }
  return groups;
}
