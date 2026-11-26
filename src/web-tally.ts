export const webSources = {
  'tvbs-web-2022': {
    brand: 'TVBS新聞網', year: 2022, kind: 'archive', format: 'json',
    pageUrl: 'https://news.tvbs.com.tw/events/taiwan_election/vote',
    dataUrl: 'https://news.tvbs.com.tw/events/taiwan_election/json/2022.json',
  },
  'newtalk-web-2026': {
    brand: 'Newtalk新聞', year: 2026, kind: 'counting', format: 'json',
    pageUrl: 'https://newtalk.tw/event/vote2026',
    dataUrl: 'https://backendapi.newtalk.tw/api/v1/elections/2026-local/mayors/results/all',
  },
  'ltn-web-2026': {
    brand: '自由時報', year: 2026, kind: 'monitor', format: 'html',
    pageUrl: 'https://election.ltn.com.tw/2026/', dataUrl: null,
  },
  'udn-web-2026': {
    brand: '聯合新聞網', year: 2026, kind: 'monitor', format: 'html',
    pageUrl: 'https://udn.com/vote2026/index', dataUrl: null,
  },
  'nextapple-web-2026': {
    brand: '壹蘋新聞網', year: 2026, kind: 'monitor', format: 'html',
    pageUrl: 'https://special.nextapple.com/taiwan-local-election-2026', dataUrl: null,
  },
  'cti-web-2026': {
    brand: '中天新聞網', year: 2026, kind: 'announced', format: null,
    pageUrl: 'https://ctinews.com/news/items/14a1wD1znk', dataUrl: null,
  },
} as const;

export type WebSourceId = keyof typeof webSources;
export type WebTallyStatus = 'observed' | 'archive-result' | 'not-started' | 'district-not-found' |
  'needs-review' | 'unavailable' | 'no-tally-url';
type Candidate = { name: string; ballotNumber: number; votes: number };
type Tally = {
  district: string;
  districtId: string;
  sourceUpdatedAt: string | null;
  sourceUpdatedAtRaw: string | number | null;
  sourceTimeScope: 'feed' | 'district';
  sourceSnapshotId?: string | number;
  candidates: Candidate[];
};
export type WebOutcome = (
  | ({ status: 'observed' | 'archive-result' } & Tally)
  | { status: Exclude<WebTallyStatus, 'observed' | 'archive-result'>; reason: string }
) & { recommendedPollSeconds?: number };

const opening2026 = Date.parse('2026-11-28T16:00:00+08:00');
const districtPattern = /^[\p{Script=Han}0-9]{1,40}$/u;

export function isWebSourceId(value: string): value is WebSourceId {
  return Object.hasOwn(webSources, value);
}

export function isDistrictLabel(value: string): boolean {
  return districtPattern.test(value);
}

export function webRequestUrl(id: WebSourceId): string | null {
  const source = webSources[id];
  return source.kind === 'announced' ? null : source.dataUrl ?? source.pageUrl;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid-object');
  return value as Record<string, unknown>;
}

function records(value: unknown, maximum: number): Record<string, unknown>[] {
  if (!Array.isArray(value) || value.length > maximum) throw new Error('invalid-array');
  return value.map(record);
}

function label(value: unknown): string {
  if (typeof value !== 'string' || !value || value !== value.trim() || value.length > 80 ||
    /[\p{C}<>]/u.test(value)) throw new Error('invalid-label');
  return value;
}

function nonnegativeInteger(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('invalid-integer');
  }
  return value;
}

function uniqueCandidates(candidates: Candidate[]): Candidate[] {
  if (!candidates.length || new Set(candidates.map(row => row.ballotNumber)).size !== candidates.length ||
    new Set(candidates.map(row => row.name)).size !== candidates.length ||
    candidates.some(row => row.ballotNumber === 0)) throw new Error('invalid-candidate-list');
  return candidates;
}

function findDistrict(
  districts: Record<string, unknown>[], key: string, requestedDistrict: string,
): Record<string, unknown> | undefined {
  const matches = districts.filter(row => {
    const district = row[key];
    if (typeof district !== 'string' || !isDistrictLabel(district)) throw new Error('invalid-district');
    return district === requestedDistrict;
  });
  if (!districts.length || matches.length > 1) throw new Error('invalid-district-list');
  return matches[0];
}

function parseTvbsArchive(payload: unknown, requestedDistrict: string): WebOutcome {
  const items = records(record(payload).voteCountingList, 10);
  const mayor = record(items[0]?.data);
  if (mayor.year !== '2022' || mayor.roleId !== '1' || mayor.roleName !== '縣市長' ||
    mayor.status !== 'FINISHED') throw new Error('unverified-tvbs-archive');
  const rawTime = nonnegativeInteger(mayor.updateDateTime);
  const date = new Date(rawTime);
  if (date.getUTCFullYear() !== 2022) throw new Error('invalid-source-time');

  const district = findDistrict(records(mayor.byDistrict, 22), 'districtName', requestedDistrict);
  if (!district) return { status: 'district-not-found', reason: 'exact-district-label-absent' };
  const candidates = uniqueCandidates(records(district.candidates, 100).map(candidate => {
    if (typeof candidate.no !== 'string' || !/^\d{1,3}$/.test(candidate.no)) {
      throw new Error('invalid-ballot-number');
    }
    return {
      name: label(candidate.profileName),
      ballotNumber: Number(candidate.no),
      votes: nonnegativeInteger(candidate.votes),
    };
  }));
  return {
    status: 'archive-result', district: requestedDistrict, districtId: label(district.districtId),
    sourceUpdatedAt: date.toISOString(), sourceUpdatedAtRaw: rawTime, sourceTimeScope: 'feed', candidates,
  };
}

function newtalkSourceTime(value: unknown): { sourceUpdatedAt: string | null; sourceUpdatedAtRaw: string | null } {
  if (value === null) return { sourceUpdatedAt: null, sourceUpdatedAtRaw: null };
  if (typeof value !== 'string') throw new Error('invalid-source-time');
  const parts = /^(2026-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,7})?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  const millis = Date.parse(value);
  if (!parts || !Number.isFinite(millis) ||
    new Date(`${parts[1]}T00:00:00Z`).toISOString().slice(0, 10) !== parts[1] || millis < opening2026) {
    throw new Error('invalid-source-time');
  }
  return { sourceUpdatedAt: new Date(millis).toISOString(), sourceUpdatedAtRaw: value };
}

function parseNewtalk(payload: unknown, requestedDistrict: string, capturedAt: string | null): WebOutcome {
  const envelope = record(payload);
  if (envelope.status === false) return { status: 'unavailable', reason: 'publisher-api-failure' };
  const result = record(envelope.result);
  const meta = record(result.meta);
  if (envelope.status !== true || meta.eventCode !== '2026-local' ||
    !['default', 'running', 'final'].some(status => status === meta.eventStatus)) {
    throw new Error('unverified-newtalk-event');
  }
  const district = findDistrict(records(result.cities, 22), 'areaName', requestedDistrict);
  if (!district) return { status: 'district-not-found', reason: 'exact-district-label-absent' };
  const districtId = label(district.areaCode);
  if (!/^\d{5}$/.test(districtId) || district.contestCode !== `mayor-${districtId}` ||
    typeof district.isStale !== 'boolean' || typeof district.contestStatus !== 'string') {
    throw new Error('unverified-newtalk-contest');
  }
  if (district.isStale) return { status: 'unavailable', reason: 'publisher-marked-stale' };

  const poll = meta.recommendedPollSeconds;
  const recommendedPollSeconds = typeof poll === 'number' && Number.isSafeInteger(poll) && poll > 0
    ? Math.max(5, poll) : undefined;
  const options = records(district.options, 100);
  const snapshotId = district.snapshotId;
  if (district.contestStatus === 'default' && snapshotId === null && district.sourceUpdatedAt === null &&
    district.health === 'healthy' &&
    options.length > 0 && options.every(option => option.votes === null)) {
    return { status: 'not-started', reason: 'publisher-has-no-district-snapshot', recommendedPollSeconds };
  }
  const validSnapshot = typeof snapshotId === 'string' ? /^[-\w]{1,100}$/.test(snapshotId) :
    typeof snapshotId === 'number' && Number.isSafeInteger(snapshotId) && snapshotId > 0;
  if (meta.eventStatus === 'default' || district.contestStatus === 'default' || district.health !== 'healthy' ||
    (capturedAt !== null && Date.parse(capturedAt) < opening2026) ||
    !validSnapshot) {
    throw new Error('unverified-newtalk-snapshot');
  }

  const summary = record(district.summary);
  if (summary.candidateCount !== options.length) throw new Error('incomplete-candidate-list');
  const candidates = uniqueCandidates(options.map(option => {
    if (option.optionType !== 'candidate') throw new Error('invalid-candidate-option');
    return {
      name: label(option.candidateName), ballotNumber: nonnegativeInteger(option.ballotNumber),
      votes: nonnegativeInteger(option.votes),
    };
  }));
  // The site shows dashes until this contest is final, precinct reporting advances, or votes appear.
  const rate = summary.reportingRate;
  if (!(rate === null || (typeof rate === 'number' && Number.isFinite(rate) && rate >= 0 && rate <= 100))) {
    throw new Error('invalid-reporting-rate');
  }
  if (district.contestStatus !== 'final' && !(typeof rate === 'number' && rate > 0) &&
    !candidates.some(row => row.votes > 0)) throw new Error('votes-not-visible-on-page');
  return {
    status: 'observed', district: requestedDistrict, districtId, candidates, recommendedPollSeconds,
    sourceTimeScope: 'district', sourceSnapshotId: snapshotId as string | number,
    ...newtalkSourceTime(district.sourceUpdatedAt),
  };
}

const preElectionMarkers = {
  'ltn-web-2026': /<li class="before1128">\s*<a aria-disabled="true">開票實況<\/a>\s*<\/li>/,
  'udn-web-2026': /<div class="wrapper_sidebar_countdown_title">距離2026選舉還有<\/div>/,
  'nextapple-web-2026': /<section id="preview" class="pv" aria-label="開票預告">/,
};

export function parseWebTally(
  sourceId: WebSourceId, requestedDistrict: string, body: string, capturedAt: string | null,
): WebOutcome {
  try {
    switch (sourceId) {
      case 'tvbs-web-2022':
        return parseTvbsArchive(JSON.parse(body), requestedDistrict);
      case 'newtalk-web-2026':
        return parseNewtalk(JSON.parse(body), requestedDistrict, capturedAt);
      case 'cti-web-2026':
        return { status: 'no-tally-url', reason: 'announcement-only' };
      default:
        if ((capturedAt === null || Date.parse(capturedAt) < opening2026) && preElectionMarkers[sourceId].test(body)) {
          return { status: 'not-started', reason: 'publisher-pre-election-page' };
        }
        return { status: 'needs-review', reason: 'unverified-html-layout' };
    }
  } catch (error) {
    const reason = error instanceof SyntaxError ? 'invalid-json' : error instanceof Error ? error.message : 'parse-failed';
    return { status: 'needs-review', reason };
  }
}
