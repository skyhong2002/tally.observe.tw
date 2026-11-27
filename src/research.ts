import { isInstant, publicUrl, screenSeconds, segments, statusNames, timestamp, validate } from './replay.ts';
import type { Availability, Observation, Replay, Source, SourceKind } from './replay.ts';

export type Year = 2022 | 2026;
type Phase = 'preparation' | 'collecting' | 'archive';

export type AuditFrame = {
  source: string;
  basis: 'human' | 'model' | 'ocr-proposal';
  url: string;
  slot?: string;
  offsetSeconds?: number;
  screenClock?: string;
  screenClockBasis?: 'ocr' | 'reviewed';
  estimatedTime?: string;
  capturedAt: string;
  panel?: string;
  votes?: Record<string, number>;
};

export type District = {
  id: string; name: string; election: string; candidates?: string[]; replay?: Replay;
  officialResult?: { url: string; votes: Record<string, number> };
  audit?: { sourceCount: number; reviewedSourceCount: number; frames: AuditFrame[] };
};

export type Edition = {
  year: Year; phase?: Phase; note?: string; updatedAt?: string;
  sources?: Source[]; districts?: District[];
};

export const phases: Record<Phase, string> = {
  preparation: '採集準備中', collecting: '採集中', archive: '已封存',
};

export const kinds: Record<SourceKind, string> = {
  'media-web': '媒體網頁', 'tv-live': '新聞台直播', official: '官方資料',
};

export const availabilityNames: Record<Availability, string> = {
  available: '已確認可用', 'replay-only': '已存回放連結', preparation: '準備中',
  unverified: '尚未確認', unavailable: '目前無法取用', interrupted: '採集中斷',
};

const legacySources: Record<string, { videoId: string; kind: SourceKind }> = {
  ttv: { videoId: 'rXkRzKwTW5A', kind: 'tv-live' },
  ctv: { videoId: 'yqafxxoylIg', kind: 'tv-live' },
  cec: { videoId: 'mBxCcwCju1M', kind: 'official' },
};

function archivedSource(source: Source) {
  if (!Object.hasOwn(legacySources, source.id)) return;
  const archived = legacySources[source.id];
  if (archived.videoId === source.videoId) return archived;
}

export function sourceKind(source: Source) {
  return source.kind ?? archivedSource(source)?.kind;
}

export function sourceAvailability(source: Source): Availability {
  return source.availability ?? (archivedSource(source) ? 'replay-only' : 'unverified');
}

export function sourceLink(source: Source) {
  return source.url ?? (source.videoId ? timestamp(source) : undefined);
}

export function evidenceLink(source: Source, entry: Observation, candidate?: string) {
  const candidateOffset = candidate === undefined ? undefined : entry.voteOffsets?.[candidate];
  if (candidateOffset !== undefined) return timestamp(source, candidateOffset);
  return entry.evidenceUrl ?? (entry.offsetSeconds === undefined ? undefined : timestamp(source, entry.offsetSeconds));
}

export function fiveMinuteChanges(replay: Replay, sourceId: string, candidate: string) {
  if (replay.intervalSeconds !== 300) return [];
  return segments(replay, sourceId, candidate).flatMap(group => group.slice(1).map((entry, index) => {
    const previous = group[index];
    return { entry, previous, change: entry.votes![candidate] - previous.votes![candidate] };
  }));
}

export type TallyPoint = {
  clock: string;
  second: number;
  count: number;
  href: string;
  clockBasis: 'screen' | 'ocr' | 'capture';
  review: 'transcript' | 'human' | 'model';
};

export function reviewedTallySeries(district: District | undefined, source: Source, candidate: string) {
  const points = new Map<string, TallyPoint>();
  const add = (clock: string | undefined, count: number | undefined, href: string | undefined,
    clockBasis: TallyPoint['clockBasis'], review: TallyPoint['review']) => {
    if (!clock || !/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(clock) || count === undefined || !href) return;
    if (!points.has(href)) points.set(href, { clock, second: screenSeconds(clock), count, href, clockBasis, review });
  };

  const replay = district?.replay;
  const replaySource = replay?.sources.find(item => item.id === source.id);
  if (replay && replaySource) for (const entry of replay.observations) {
    if (entry.source !== source.id || entry.status !== 'observed' || !Object.hasOwn(entry.votes ?? {}, candidate)) continue;
    const captureClock = entry.capturedAt && new Date(Date.parse(entry.capturedAt) + 8 * 3600_000).toISOString().slice(11, 19);
    add(entry.screenTime ?? captureClock, entry.votes![candidate], evidenceLink(replaySource, entry, candidate),
      entry.screenTime ? 'screen' : 'capture', 'transcript');
  }
  for (const review of ['human', 'model'] as const) for (const frame of district?.audit?.frames ?? []) {
    if (frame.source !== source.id || frame.basis !== review || !Object.hasOwn(frame.votes ?? {}, candidate)) continue;
    add(frame.screenClock, frame.votes![candidate], frame.url, frame.screenClockBasis === 'reviewed' ? 'screen' : 'ocr', review);
  }

  const ordered = [...points.values()].sort((a, b) => a.second - b.second);
  const groups: TallyPoint[][] = [];
  let group: TallyPoint[] = [];
  for (let i = 0; i < ordered.length; i++) {
    const point = ordered[i];
    const previous = ordered[i - 1];
    const tiedClock = point.second === ordered[i + 1]?.second;
    if (!previous || point.second - previous.second > 300 || point.second === previous.second ||
      tiedClock || previous.second === ordered[i - 2]?.second || previous.clockBasis !== point.clockBasis) {
      group = [];
      groups.push(group);
    }
    group.push(point);
  }
  return groups;
}

export function officialReports(
  district: District | undefined, sources: Source[], candidate: string,
) {
  const rows: {
    source: string; time?: string; timeBasis: 'screen' | 'ocr' | 'estimated' | 'target' | 'unknown';
    order: string; url?: string; votes?: number; status: string; panel?: string;
  }[] = [];
  const official = new Map(sources.filter(source => sourceKind(source) === 'official').map(source => [source.id, source]));
  for (const entry of district?.replay?.observations ?? []) {
    const source = official.get(entry.source);
    if (!source) continue;
    const votes = entry.status === 'observed' && Object.hasOwn(entry.votes ?? {}, candidate)
      ? entry.votes?.[candidate] : undefined;
    rows.push({
      source: source.name, time: entry.screenTime ?? entry.target,
      timeBasis: entry.screenTime ? 'screen' : 'target',
      order: entry.screenTime ?? entry.target, url: evidenceLink(source, entry, candidate), votes,
      status: entry.status === 'observed'
        ? votes === undefined ? '此頁未讀到所選候選人票數' : '既有回放轉錄'
        : statusNames[entry.status],
      panel: entry.panelLabel,
    });
  }
  for (const frame of district?.audit?.frames ?? []) {
    const source = official.get(frame.source);
    if (!source) continue;
    const votes = frame.basis !== 'ocr-proposal' && Object.hasOwn(frame.votes ?? {}, candidate)
      ? frame.votes?.[candidate] : undefined;
    const status = frame.basis === 'ocr-proposal' ? 'OCR 候補・待複核'
      : votes === undefined ? '此頁未讀到所選候選人票數'
        : frame.basis === 'human' ? '人工目視複核' : '模型目視複核';
    rows.push({
      source: source.name, time: frame.screenClock ?? frame.estimatedTime,
      timeBasis: frame.screenClock ? frame.screenClockBasis === 'reviewed' ? 'screen' : 'ocr'
        : frame.estimatedTime ? 'estimated' : 'unknown',
      order: frame.screenClock ?? frame.estimatedTime ?? frame.slot ?? '99:99',
      url: frame.url, votes, status, panel: frame.panel,
    });
  }
  return rows.sort((a, b) => a.order.localeCompare(b.order));
}

function uniqueIds(items: { id: string }[]) {
  return new Set(items.map(item => item.id)).size === items.length;
}

function validText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function optionalText(value: unknown) {
  return value === undefined || validText(value);
}

function validateSources(sources: Source[]) {
  if (!Array.isArray(sources) || !uniqueIds(sources) || sources.some(source =>
    typeof source.id !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/i.test(source.id) || !validText(source.name) ||
    typeof source.color !== 'string' || !/^#[\da-f]{6}$/i.test(source.color) ||
    typeof source.dash !== 'string' || !/^(?:\d+(?: \d+)*)?$/.test(source.dash) ||
    (source.kind !== undefined && !Object.hasOwn(kinds, source.kind)) ||
    (source.availability !== undefined && !Object.hasOwn(availabilityNames, source.availability)) ||
    (source.checkedAt !== undefined && !isInstant(source.checkedAt)) ||
    (source.url !== undefined && !publicUrl(source.url)) || !optionalText(source.note) ||
    (source.videoId !== undefined && (typeof source.videoId !== 'string' || !/^[\w-]{11}$/.test(source.videoId))))) {
    throw new Error('Invalid source catalogue');
  }
}

function validTextList(values: unknown): values is string[] {
  return Array.isArray(values) && values.every(validText) && new Set(values).size === values.length;
}

export function readEditions(payload: unknown): Edition[] {
  const manifest = payload as { version: unknown; editions: Edition[] };
  if (manifest?.version !== 1 || !Array.isArray(manifest.editions) ||
    new Set(manifest.editions.map(edition => edition.year)).size !== manifest.editions.length) {
    throw new Error('Invalid research manifest');
  }
  for (const edition of manifest.editions) {
    if (![2022, 2026].includes(edition.year) || (edition.phase !== undefined && !Object.hasOwn(phases, edition.phase)) ||
      (edition.updatedAt !== undefined && !isInstant(edition.updatedAt)) || !optionalText(edition.note)) {
      throw new Error('Invalid election edition');
    }
    if (edition.sources !== undefined) validateSources(edition.sources);
    if (edition.districts === undefined) continue;
    if (!Array.isArray(edition.districts) || !uniqueIds(edition.districts)) throw new Error('Invalid district catalogue');
    for (const district of edition.districts) {
      if (typeof district.id !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/i.test(district.id) ||
        !validText(district.name) || !validText(district.election) ||
        (district.candidates !== undefined && !validTextList(district.candidates))) {
        throw new Error('Invalid district listing');
      }
      const result = district.officialResult;
      if (result !== undefined && (!publicUrl(result.url) || !district.candidates?.length ||
        Object.keys(result.votes).length !== district.candidates.length ||
        district.candidates.some(name => !Object.hasOwn(result.votes, name) ||
          !Number.isSafeInteger(result.votes[name]) || result.votes[name] < 0))) {
        throw new Error('Invalid official result');
      }
      const audit = district.audit;
      if (audit !== undefined && (!Number.isSafeInteger(audit.sourceCount) || !Number.isSafeInteger(audit.reviewedSourceCount) ||
        audit.reviewedSourceCount < 0 || audit.sourceCount < audit.reviewedSourceCount || !Array.isArray(audit.frames) ||
        audit.frames.some(frame => !edition.sources?.some(source => source.id === frame.source) ||
          !['human', 'model', 'ocr-proposal'].includes(frame.basis) || !publicUrl(frame.url) || !isInstant(frame.capturedAt) ||
          (frame.offsetSeconds !== undefined && (!Number.isSafeInteger(frame.offsetSeconds) || frame.offsetSeconds < 0)) ||
          (frame.votes !== undefined && (frame.basis === 'ocr-proposal' ||
            Object.entries(frame.votes).some(([name, votes]) => !district.candidates?.includes(name) ||
              !Number.isSafeInteger(votes) || votes < 0)))))) {
        throw new Error('Invalid audit evidence');
      }
      if (district.replay === undefined) continue;
      const replay = district.replay;
      if (replay.district !== district.name || typeof replay.date !== 'string' ||
        !new RegExp(`^${edition.year}-\\d{2}-\\d{2}$`).test(replay.date) || replay.timezone !== 'Asia/Taipei' ||
        replay.utcOffset !== '+08:00' || !validText(replay.election) || !validTextList(replay.candidates) ||
        !validTextList(replay.panelLabels) || !Array.isArray(replay.observations) ||
        replay.observations.some(entry => !optionalText(entry.panelLabel) || !optionalText(entry.note))) {
        throw new Error('Invalid district replay');
      }
      validateSources(replay.sources);
      validate(replay);
    }
  }
  return manifest.editions;
}

export function assembleEditions(legacy: Replay | undefined, editions: Edition[]): Edition[] {
  return ([2022, 2026] as const).map(year => {
    const edition: Edition = editions.find(item => item.year === year) ?? { year };
    const districts = [...(edition.districts ?? [])];
    if (year === 2022 && legacy) {
      const index = districts.findIndex(district => district.id === 'taipei-mayor' ||
        (district.name === legacy.district && district.election === legacy.election));
      if (index === -1) {
        districts.unshift({ id: 'taipei-mayor', name: legacy.district, election: legacy.election, replay: legacy });
      } else if (!districts[index].replay) {
        districts[index] = { ...districts[index], replay: legacy };
      }
    }
    return { ...edition, phase: edition.phase ?? (year === 2022 ? 'archive' : 'preparation'), districts };
  });
}
