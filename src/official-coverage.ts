import type { DistrictCategory, Office, OfficialDistrict, OfficialPopulation } from './official-types.ts';

const nonObservedStatuses = ['other-district', 'no-panel', 'unreadable', 'unaligned', 'unavailable', 'pending'] as const;
type NonObservedStatus = typeof nonObservedStatuses[number];

export type OfficialObservation = {
  source: string;
  date: string;
  status: 'observed' | NonObservedStatus;
  panelLabel?: string;
  panel?: {
    kind: 'candidate-tally';
    scope: 'district-total';
    office: Office;
    county: string;
    districtNumber?: number;
    category?: DistrictCategory;
  };
  votes?: Record<string, number>;
  votesByNumber?: Record<string, number>;
  note?: string;
};

type Match = { index: number; source: string; districtId: string; candidateNumbers: string[] };
type Review = {
  index: number;
  reason: 'invalid-observation' | 'unverified-panel' | 'unknown-district' | 'ambiguous-district' |
    'wrong-election-date' | 'invalid-votes' | 'unknown-candidate' | 'ambiguous-candidate';
  observation: unknown;
  detail?: string;
  possibleDistrictIds?: string[];
};

const normalizeText = (value: string) => value.normalize('NFKC').trim();
const normalizeCounty = (value: string) => normalizeText(value).replaceAll('台', '臺').replaceAll('巿', '市');
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function matchObservation(index: number, observation: unknown, districts: readonly OfficialDistrict[]):
  Match | Review | { index: number; status: NonObservedStatus } {
  const review = (reason: Review['reason'], detail?: string, possibleDistrictIds?: string[]): Review =>
    ({ index, reason, observation, detail, possibleDistrictIds });

  if (!isRecord(observation)) return review('invalid-observation');
  const { source, date, status, panelLabel, panel, votes, votesByNumber } = observation;
  if (typeof source !== 'string' || !source.trim() || typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return review('invalid-observation', '需要提供來源與 YYYY-MM-DD 投票日期');
  }
  if (status !== 'observed') {
    if (votes !== undefined || votesByNumber !== undefined) return review('invalid-votes', '此觀測狀態不應附票數');
    const nonObserved = nonObservedStatuses.find(value => value === status);
    return nonObserved ? { index, status: nonObserved } : review('invalid-observation', '無法辨識的觀測狀態');
  }
  if (!isRecord(panel) || panel.kind !== 'candidate-tally' || panel.scope !== 'district-total' ||
    typeof panelLabel !== 'string' || !panelLabel.trim()) return review('unverified-panel');
  const { office, county, districtNumber, category } = panel;
  if ((office !== 'mayor' && office !== 'council') || typeof county !== 'string' || !county.trim() ||
    (category !== undefined && category !== 'geographic' && category !== 'plains-indigenous' && category !== 'mountain-indigenous') ||
    (districtNumber !== undefined && (typeof districtNumber !== 'number' || !Number.isSafeInteger(districtNumber) || districtNumber < 1)) ||
    (office === 'mayor' && districtNumber !== undefined)) return review('invalid-observation', '票數欄的職位、縣市、類別或編號無效');

  const countyName = normalizeCounty(county);
  const candidates = districts.filter(district =>
    office === district.office && countyName === normalizeCounty(district.county) &&
    (districtNumber === undefined || districtNumber === district.number) &&
    (category === undefined || category === district.category));
  if (!candidates.length) return review('unknown-district');
  const dateMatches = candidates.filter(district => district.date === date);
  if (!dateMatches.length) return review('wrong-election-date', undefined, candidates.map(district => district.id));
  if (dateMatches.length !== 1) return review('ambiguous-district', undefined, dateMatches.map(district => district.id));
  if (office === 'council' && districtNumber === undefined && (category === undefined || category === 'geographic')) {
    return review('unverified-panel', '區域議員須提供票數欄所屬選區的正式編號', [dateMatches[0].id]);
  }

  const district = dateMatches[0];
  const counts = votes ?? votesByNumber;
  if ((votes !== undefined && votesByNumber !== undefined) || !isRecord(counts) || !Object.keys(counts).length) {
    return review('invalid-votes', '請擇一提供候選人姓名或正式號次所對應的實測票數');
  }
  const candidateNumbers = new Set<string>();
  for (const [label, count] of Object.entries(counts)) {
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) return review('invalid-votes', label);
    const matches = Object.entries(district.candidates).filter(([number, name]) =>
      votesByNumber !== undefined ? number === label : normalizeText(name) === normalizeText(label));
    if (!matches.length) return review('unknown-candidate', label, [district.id]);
    if (matches.length > 1 || candidateNumbers.has(matches[0][0])) return review('ambiguous-candidate', label, [district.id]);
    candidateNumbers.add(matches[0][0]);
  }
  return { index, source, districtId: district.id, candidateNumbers: [...candidateNumbers] };
}

function summarize(districts: readonly OfficialDistrict[], matches: readonly Match[]) {
  const candidatesByDistrict = new Map<string, Set<string>>();
  for (const match of matches) {
    const seen = candidatesByDistrict.get(match.districtId) ?? new Set<string>();
    for (const number of match.candidateNumbers) seen.add(number);
    candidatesByDistrict.set(match.districtId, seen);
  }
  const covered = districts.filter(district => candidatesByDistrict.has(district.id));
  const candidateCount = districts.reduce((total, district) => total + Object.keys(district.candidates).length, 0);
  const coveredCandidateCount = covered.reduce((total, district) => total + (candidatesByDistrict.get(district.id)?.size ?? 0), 0);
  return {
    districts: { covered: covered.length, total: districts.length },
    candidates: { covered: coveredCandidateCount, total: candidateCount },
  };
}

export function calculateOfficialCoverage(population: OfficialPopulation, observations: readonly unknown[]) {
  const districts = population.districts;
  const matched: Match[] = [];
  const review: Review[] = [];
  const skipped: { index: number; status: NonObservedStatus }[] = [];
  const sources = new Set<string>();
  for (const [index, observation] of observations.entries()) {
    if (isRecord(observation) && typeof observation.source === 'string' && observation.source.trim()) sources.add(observation.source);
    const result = matchObservation(index, observation, districts);
    if ('reason' in result) review.push(result);
    else if ('status' in result) skipped.push(result);
    else matched.push(result);
  }
  const offices: Office[] = ['mayor', 'council'];
  const categories: DistrictCategory[] = ['geographic', 'plains-indigenous', 'mountain-indigenous'];
  const counties = [...new Map(districts.map(district => [district.countyCode, district.county])).entries()];
  const dates = [...new Set(districts.map(district => district.date))];
  const covered = new Set(matched.map(match => match.districtId));
  const byOffice = (rows: Match[]) => Object.fromEntries(offices.map(office =>
    [office, summarize(districts.filter(district => district.office === office), rows)]));
  const byDate = (rows: Match[]) => Object.fromEntries(dates.map(date =>
    [date, summarize(districts.filter(district => district.date === date), rows)]));
  return {
    overall: summarize(districts, matched),
    byOffice: byOffice(matched),
    byCouncilCategory: Object.fromEntries(categories.map(category =>
      [category, summarize(districts.filter(district => district.office === 'council' && district.category === category), matched)])),
    byDate: byDate(matched),
    byCounty: Object.fromEntries(counties.map(([code, name]) =>
      [code, { name, ...summarize(districts.filter(district => district.countyCode === code), matched) }])),
    bySource: Object.fromEntries([...sources].map(source => {
      const rows = matched.filter(match => match.source === source);
      return [source, { ...summarize(districts, rows), byOffice: byOffice(rows), byDate: byDate(rows) }];
    })),
    coveredDistrictIds: districts.filter(district => covered.has(district.id)).map(district => district.id),
    uncoveredDistrictIds: districts.filter(district => !covered.has(district.id)).map(district => district.id),
    matched,
    skipped,
    review,
  };
}
