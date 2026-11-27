import { existsSync, readFileSync } from 'node:fs';
import type { Coverage, Population, Race, ResearchSource } from '../src/capture-research.ts';
import type { OfficialDistrict, OfficialPopulation } from '../src/official-types.ts';
import type { Replay, Source, SourceKind } from '../src/replay.ts';
import { timestamp } from '../src/replay.ts';
import { readEditions } from '../src/research.ts';
import type { AuditFrame, District, Edition } from '../src/research.ts';
import { webSources } from '../src/web-tally.ts';
import type { Plan } from './live2026-ops.ts';
import { readFrameCorpus } from './research/frame-corpus.ts';
import type { LiveConfig } from './research/live.ts';

function read<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

const population = read<OfficialPopulation>('data/official-2022.json');
const archive = read<Population>('data/research/2022/population.json');
const officialTotals = read<{ results: Record<string, NonNullable<District['officialResult']>> }>(
  'data/research/2022/official-results.json',
).results;
const current = read<Population>('data/research/2026/population.json');
const catalog = read<Pick<Plan, 'sources'>>('data/live2026.json');
const captureConfig = read<LiveConfig>('config/live-2026.json');
const researchSources = read<{ sources: ResearchSource[] }>('data/research/2022/sources.json').sources;
const coverage = read<Coverage>('data/research/2022/coverage.json');
const extraSourceFiles = ['expansion.json', 'additional-feeds.json'].map(name => `data/research/2022/${name}`);
const extraSources = extraSourceFiles.filter(existsSync).flatMap(path => read<{ sources: ResearchSource[] }>(path).sources);
const { frames: allFrames, expansionIds, denseCount, sequenceCount } = readFrameCorpus();
const successfulFrames = [...allFrames.values()].filter(frame => !frame.flags.includes('capture-failed'));
const sourceCounts = new Map<string, number>();
for (const frame of successfulFrames) sourceCounts.set(frame.source, (sourceCounts.get(frame.source) ?? 0) + 1);
const categoryNames = { geographic: '區域', 'plains-indigenous': '平地原住民', 'mountain-indigenous': '山地原住民' };
const sourceColors: Record<SourceKind, string> = { official: '#5144a7', 'media-web': '#08736a', 'tv-live': '#a33e27' };
const countyCodes = new Map(population.districts.map(district => [district.county, district.countyCode]));

function archiveKey(race: Race): string {
  return [race.voteDate, race.kind, race.cityCode.replace('_', ''), race.areaCode].join('/');
}

function listDistrict(district: OfficialDistrict): District {
  const mayor = district.office === 'mayor';
  const taipeiMayor = mayor && district.county === '臺北市';
  const office = mayor
    ? district.countyCode.startsWith('6') ? '直轄市長' : district.county.endsWith('縣') ? '縣長' : '市長'
    : `議員・${categoryNames[district.category]}`;
  const election = district.date === '2022-12-18' ? `${office}（12/18 重行投票）` : office;
  return {
    id: taipeiMayor ? 'taipei-mayor' : district.id.replaceAll('/', '-'),
    name: mayor ? district.county : `${district.county}第 ${district.number} 選區`,
    election,
    candidates: Object.values(district.candidates),
  };
}

function listCurrentDistrict(race: Race): District {
  const city = race.city.replaceAll('台', '臺');
  const mayor = race.kind === 'mayor';
  const countyCode = countyCodes.get(city);
  if (!countyCode) throw new Error(`Unknown county: ${city}`);
  return {
    id: mayor && city === '臺北市' ? 'taipei-mayor' : `2026-${race.kind}-${countyCode}-${race.areaCode}`,
    name: mayor ? city : `${city}${race.district ?? `第 ${Number(race.areaCode)} 選區`}`,
    election: mayor ? race.subject === 'C1' ? '直轄市長' : city.endsWith('縣') ? '縣長' : '市長' : '議員',
    candidates: [...new Set(race.candidates.map(candidate => candidate.name))],
  };
}

function liveSources(): Source[] {
  const sources: Source[] = catalog.sources.map(source => {
    const kind: SourceKind = source.id.startsWith('cec-') ? 'official'
      : source.kind === 'broadcast' ? 'tv-live' : 'media-web';
    return {
      id: source.id, name: source.name, kind, color: sourceColors[kind], dash: '',
      availability: source.status === 'candidate' ? 'unverified'
        : source.id === 'cec-archive' || source.id === 'rti-web' ? 'available' : 'preparation',
      url: source.url ?? source.reference,
      note: source.note,
    };
  });
  for (const source of captureConfig.sources) {
    const lookup = source.resolve?.[0];
    const url = source.url ?? (lookup?.type === 'video'
      ? `https://www.youtube.com/watch?v=${lookup.videoId}`
      : lookup ? `https://www.youtube.com/channel/${lookup.channelId}/streams` : undefined);
    if (source.id !== 'cec' && !source.id.endsWith('-council') && sources.some(existing => existing.url === url)) continue;
    const kind = source.id.startsWith('cec') ? 'official' : 'tv-live';
    sources.push({
      id: 'capture-' + source.id, name: source.name, kind, url, dash: '', color: sourceColors[kind],
      availability: lookup?.type === 'video' ? 'preparation' : 'unverified',
      note: source.note ?? (lookup?.type === 'video' ? '已定位預告場次，開票畫面待核對。' : '選前定位頻道，開播與票數欄待核對。'),
    });
  }
  return sources;
}

function archiveSources(replay: Replay): Source[] {
  const catalogById = new Map(researchSources.map(source => [source.id, source]));
  for (const source of extraSources) {
    if (source.id !== 'cec' && sourceCounts.has(source.id)) catalogById.set(source.id, source);
  }
  const existing = new Map(replay.sources.map(source => [source.id, source]));
  const sources = [...catalogById.values()].filter(source => sourceCounts.has(source.id)).map(source => {
    const kind: SourceKind = source.kind === 'official-stream' ? 'official' : 'tv-live';
    return {
      ...existing.get(source.id), id: source.id, name: source.name, kind, color: existing.get(source.id)?.color ?? sourceColors[kind],
      dash: existing.get(source.id)?.dash ?? '', availability: 'replay-only' as const, url: source.videos[0].url,
      note: `研究取樣 ${sourceCounts.get(source.id)} 張。${source.limitations.join(' ')}`,
    };
  });
  const web = webSources['tvbs-web-2022'];
  return [...sources, {
    id: 'tvbs-web-2022', name: web.brand, kind: 'media-web', color: sourceColors['media-web'], dash: '',
    availability: 'available', url: web.pageUrl,
    note: '可讀的選後結果，供核對事後票數。此頁未保留可驗證的開票過程。',
  }];
}

function archiveDistricts(): District[] {
  const keys = new Map(archive.races.map(race => [archiveKey(race), race]));
  const evidence = new Map<string, AuditFrame[]>();
  const candidatesSeen = new Set<string>();
  const official = new Set([...researchSources, ...extraSources]
    .filter(source => source.kind === 'official-stream').map(source => source.id));
  for (const frame of allFrames.values()) {
    for (const race of frame.races) {
      const confirmed = race.status === 'confirmed-panel';
      const hasVerifiedOfficialClock = official.has(frame.source) && frame.screenClock && frame.screenClockBasis === 'reviewed';
      if (!frame.slot && !(confirmed && hasVerifiedOfficialClock)) continue;
      if (!confirmed && race.status !== 'panel-detected') continue;
      const key = `${race.raceId}/${frame.source}`;
      if (!confirmed && !expansionIds.has(frame.id)) {
        if (candidatesSeen.has(key)) continue;
        candidatesSeen.add(key);
      }
      const items = evidence.get(race.raceId) ?? [];
      const reviewed = 'reviewer' in race && typeof race.reviewer === 'string' ? race.reviewer : undefined;
      const panel = 'panelLabel' in race && typeof race.panelLabel === 'string' ? race.panelLabel : undefined;
      items.push({
        source: frame.source,
        basis: confirmed ? reviewed?.startsWith('human:') ? 'human' : 'model' : 'ocr-proposal',
        url: timestamp({ id: frame.source, name: '', videoId: frame.videoId, color: '#000000', dash: '' }, frame.offsetSeconds),
        slot: frame.slot,
        offsetSeconds: frame.offsetSeconds,
        screenClock: frame.screenClock,
        screenClockBasis: frame.screenClockBasis,
        estimatedTime: frame.estimatedTime,
        capturedAt: frame.capturedAt,
        panel,
        votes: confirmed && race.votesBasis === 'reviewed' ? race.votes : undefined,
      });
      evidence.set(race.raceId, items);
    }
  }
  return population.districts.map(official => {
    const race = keys.get(official.id);
    if (!race) throw new Error(`Research and official district catalogues disagree: ${official.id}`);
    const auditFrames = evidence.get(race.id) ?? [];
    const listing = listDistrict(official);
    const result = officialTotals[race.id];
    if (!result) throw new Error(`Missing official final results: ${race.id}`);
    return {
      ...listing,
      officialResult: { url: result.url, votes: result.votes },
      candidates: [...new Set(race.candidates.map(candidate => candidate.name))],
      audit: {
        sourceCount: new Set(auditFrames.map(item => item.source)).size,
        reviewedSourceCount: new Set(auditFrames.filter(item => item.basis !== 'ocr-proposal').map(item => item.source)).size,
        frames: auditFrames.sort((a, b) =>
          Number(a.basis === 'ocr-proposal') - Number(b.basis === 'ocr-proposal') ||
          (a.screenClock ?? a.slot ?? '').localeCompare(b.screenClock ?? b.slot ?? '')),
      },
    };
  });
}

export function buildResearch(replay: Replay) {
  const { denominators } = coverage;
  const archivalDistricts = archiveDistricts();
  const councilIds = new Set(population.districts.filter(d => d.office === 'council').map(d => d.id.replaceAll('/', '-')));
  const council = archivalDistricts.filter(d => councilIds.has(d.id));
  const confirmedCouncils = council.filter(d => d.audit?.reviewedSourceCount).length;
  const candidateCouncils = council.filter(d => d.audit?.sourceCount).length;
  const districts = current.races.map(listCurrentDistrict);
  districts.sort((a, b) => Number(b.id === 'taipei-mayor') - Number(a.id === 'taipei-mayor'));
  const editions: Edition[] = [
    {
      year: 2022,
      phase: 'archive',
      note: `11 月 26 日共取樣 ${sourceCounts.size} 路直播、${successfulFrames.length.toLocaleString('zh-TW')} 張。加密取樣涵蓋三路中選會回放。${sequenceCount ? '各回放片段另有約半小時的五秒取樣。' : denseCount ? '另對各路回放實測五秒擷取。' : ''}議員曾出現候補或複核的畫面 ${candidateCouncils}／${denominators.councilDistricts} 區，其中 ${confirmedCouncils} 區有目視複核。嘉義市長 12 月 18 日重行投票，另列於選區清單。`,
      sources: archiveSources(replay),
      districts: archivalDistricts,
    },
    {
      year: 2026,
      phase: 'preparation',
      note: '選前名冊涵蓋 22 個首長、221 個議員選區。已試存 Newtalk 臺北市長開票頁、實測兩個常態直播。實際選舉畫面的首筆票數待核對。',
      sources: liveSources(),
      districts,
    },
  ];
  const manifest = { version: 1, editions };
  readEditions(manifest);
  return manifest;
}
