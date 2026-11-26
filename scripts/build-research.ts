import { readFileSync } from 'node:fs';
import { calculateOfficialCoverage } from '../src/official-coverage.ts';
import type { OfficialObservation } from '../src/official-coverage.ts';
import type { OfficialDistrict, OfficialPopulation } from '../src/official-types.ts';
import type { Replay, Source, SourceKind } from '../src/replay.ts';
import { readEditions } from '../src/research.ts';
import type { District, Edition } from '../src/research.ts';
import { webSources } from '../src/web-tally.ts';
import type { Plan } from './live2026-ops.ts';

const population: OfficialPopulation = JSON.parse(readFileSync('data/official-2022.json', 'utf8'));
const catalog: Pick<Plan, 'sources'> = JSON.parse(readFileSync('data/live2026.json', 'utf8'));
const categoryNames = { geographic: '區域', 'plains-indigenous': '平地原住民', 'mountain-indigenous': '山地原住民' };
const sourceColors: Record<SourceKind, string> = { official: '#5144a7', 'media-web': '#08736a', 'tv-live': '#a33e27' };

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

function liveSources(): Source[] {
  return catalog.sources.map(source => {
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
}

export function buildResearch(replay: Replay) {
  const baseline: OfficialObservation[] = replay.observations.map(observation => ({
    ...observation,
    date: replay.date,
    panel: observation.status === 'observed'
      ? { kind: 'candidate-tally', scope: 'district-total', office: 'mayor', county: replay.district }
      : undefined,
  }));
  const coverage = calculateOfficialCoverage(population, baseline);
  const { mayor, council } = coverage.byOffice;
  const { covered: mayorCovered, total: mayorTotal } = mayor.districts;
  const { covered: councilCovered, total: councilTotal } = council.districts;
  const archive = webSources['tvbs-web-2022'];
  const editions: Edition[] = [
    {
      year: 2022,
      phase: 'archive',
      note: `依已辨讀的票數欄計算，縣市長 ${mayorCovered}／${mayorTotal} 區，議員 ${councilCovered}／${councilTotal} 區。選區包含 12 月 18 日重行投票的嘉義市長。`,
      sources: [
        ...replay.sources,
        {
          id: 'tvbs-web-2022', name: archive.brand, kind: 'media-web', color: sourceColors['media-web'], dash: '',
          availability: 'available', url: archive.pageUrl,
          note: '可讀的選後結果，供核對事後票數。此頁未保留可驗證的開票過程。',
        },
      ],
      districts: population.districts.map(listDistrict),
    },
    {
      year: 2026,
      phase: 'preparation',
      note: '臺北市長先行。Newtalk 選前試存已核對，當時尚無票數快照。各來源首筆開票證據待核對。',
      sources: liveSources(),
      districts: [{ id: 'taipei-mayor', name: '臺北市', election: '直轄市長' }],
    },
  ];
  const manifest = { version: 1, editions };
  readEditions(manifest);
  return manifest;
}
