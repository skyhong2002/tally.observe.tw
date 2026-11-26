import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, writeFileSync } from 'node:fs';
import type { DistrictCategory, Office, OfficialDistrict, OfficialPopulation } from '../src/official-types.ts';

const sources = {
  archive: {
    url: 'https://data.cec.gov.tw/選舉資料庫/votedata.zip',
    sha256: '84740535b1f4a9a8fec8ebfe8f7577889837b7639cd7f5e40ef8826c6ab2f69a',
    catalogUrl: 'https://data.cec.gov.tw/選舉資料庫/voteData.csv',
    catalogDate: '20250124',
  },
  announcement: {
    url: 'https://web.cec.gov.tw/api/file/72529fa8-25c6-4260-bcbc-7de268017766.pdf',
    sha256: 'becab69e962574306eb572633e72a820d9f1bbf58b33d66fdc03c0d40aaa3bfb',
    reference: '中選務字第1113150255號',
  },
  chiayiMayor: {
    url: 'https://web.cec.gov.tw/central/article/36930',
    reference: '中選務字第1113150411號',
  },
};
const regularDate = '2022-11-26';
const chiayiMayorDate = '2022-12-18';
const zipRoot = 'votedata/votedata';
const regularPrefix = 'voteData/2022-111年地方公職人員選舉';
const chiayiPrefix = '2022年_嘉義市長重行選舉';
const categories = {
  C1: 'geographic',
  T1: 'geographic',
  T2: 'plains-indigenous',
  T3: 'mountain-indigenous',
} as const;

async function verifyHash(path: string, expected: string): Promise<void> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  const actual = hash.digest('hex');
  if (actual !== expected) throw new Error(`SHA-256 mismatch for ${path}: ${actual}`);
}

// The pinned CEC files are unquoted, comma-delimited UTF-8. Reject format changes.
function readRows(archive: string, member: string, columns: number): string[][] {
  const bytes = execFileSync('unzip', ['-p', archive, `${zipRoot}/${member}`], { maxBuffer: 8 * 1024 * 1024 });
  const rows = new TextDecoder('utf-8', { fatal: true }).decode(bytes).trimEnd().split(/\r?\n/);
  return rows.map((line, index) => {
    const fields = line.split(',');
    if (line.includes('"') || fields.length !== columns) {
      throw new Error(`Unexpected CSV format at ${member}:${index + 1}`);
    }
    return fields;
  });
}

type AnnouncedDistrict = { scope: string; seats: number; category: DistrictCategory };

function readAnnouncement(path: string) {
  const text = execFileSync('pdftotext', ['-raw', path, '-'], { encoding: 'utf8' }).replace(/\f\d+\r?\n/g, '\n');
  const [mayorText, councilText] = text.split(/\(三\) 直轄市議員：\s*直\s*轄\s*市\s*別/u);
  if (!councilText) throw new Error('Missing council tables in announcement');
  const counties = Array.from(mayorText.matchAll(/^([\p{Script=Han}]{3}) 1 [\d,]+$/gmu), match => match[1].replaceAll('巿', '市'));
  if (counties.length !== 22 || new Set(counties).size !== 22) throw new Error('Expected 22 mayor jurisdictions');

  // Council tables follow the same county order as the mayor tables, with numbering restarting at 1.
  // In the PDF, the rest of 新竹市第1選舉區's village list appears after its numbers on the next page.
  const hsinchuContinuation = /^(12 3 6,296,000)\s+新\s+竹\s+市\s+(前溪里、[\p{Script=Han}、\s]+?復興里)\s+(?=第 2 選舉區)/mu;
  if (!hsinchuContinuation.test(councilText)) throw new Error('Missing 新竹市第1選舉區 continuation');
  const councilRows = councilText.replace(hsinchuContinuation, '$2\n$1\n');
  const pattern = /第\s+(\d+)\s+選舉區\s+([\p{Script=Han}、\s]+?)\s+(\d+)(?:\s+\d+)?\s+[1-9]\d?,\d{3},\d{3}/gu;
  const districts = new Map<string, AnnouncedDistrict>();
  let countyIndex = -1;
  let previousNumber = 0;
  for (const [, rawNumber, rawScope, rawSeats] of councilRows.matchAll(pattern)) {
    const number = Number(rawNumber);
    if (number === 1) {
      countyIndex++;
      previousNumber = 0;
    }
    const county = counties[countyIndex];
    if (!county || number !== previousNumber + 1) throw new Error(`Unexpected announcement district: ${county} ${number}`);
    previousNumber = number;
    const scope = rawScope.replace(/\s+/gu, '');
    const category = scope.endsWith('山地原住民') ? 'mountain-indigenous' :
      scope.endsWith('平地原住民') ? 'plains-indigenous' : 'geographic';
    if (!/(?:[區鄉鎮市里]|原住民)$/u.test(scope)) throw new Error(`Incomplete district scope: ${county} ${number} ${scope}`);
    districts.set(`${county}/${number}`, { scope, seats: Number(rawSeats), category });
  }
  const seats = [...districts.values()].reduce((sum, district) => sum + district.seats, 0);
  if (countyIndex !== counties.length - 1 || districts.size !== 215 || seats !== 910) {
    throw new Error(`Unexpected announcement totals: ${countyIndex + 1} counties, ${districts.size} districts, ${seats} seats`);
  }
  return { counties, districts };
}

function districtId(date: string, office: Office, countyCode: string, number: number | null): string {
  return `${date}/${office}/${countyCode}/${String(number ?? 0).padStart(2, '0')}`;
}

function addCandidate(district: OfficialDistrict, number: string, rawName: string) {
  const name = rawName.trim();
  if (!/^[1-9]\d*$/.test(number) || !name || Object.hasOwn(district.candidates, number)) {
    throw new Error(`Invalid candidate: ${district.id} #${number}`);
  }
  district.candidates[number] = name;
}

async function build(archive: string, announcement: string): Promise<OfficialPopulation> {
  await verifyHash(archive, sources.archive.sha256);
  await verifyHash(announcement, sources.announcement.sha256);
  const announced = readAnnouncement(announcement);
  const districts = new Map<string, OfficialDistrict>();
  const matchedCouncil = new Set<string>();
  const countyByCode = new Map<string, string>();

  for (const officeCode of Object.keys(categories) as (keyof typeof categories)[]) {
    const office = officeCode === 'C1' ? 'mayor' : 'council';
    for (const section of ['city', 'prv']) {
      // In this archive city contains counties/cities and prv contains the six special municipalities.
      const source = `${regularPrefix}/${officeCode}/${section}`;
      const localCounties = new Map<string, string>();
      for (const [province, countyCode, district, town, village, name] of readRows(archive, `${source}/elbase.csv`, 6)) {
        if (province === '00' || district !== '00' || town !== '000' || village !== '0000') continue;
        const code = province + countyCode;
        const known = countyByCode.get(code);
        if (!/^\d{5}$/.test(code) || !announced.counties.includes(name) || (known && known !== name) || localCounties.has(code)) {
          throw new Error(`Invalid county row in ${source}: ${code} ${name}`);
        }
        localCounties.set(code, name);
        countyByCode.set(code, name);
      }
      const localDistricts = new Map<string, OfficialDistrict>();
      for (const [province, code, district, town, village, candidate, name] of readRows(archive, `${source}/elcand.csv`, 16)) {
        const countyCode = province + code;
        const county = localCounties.get(countyCode);
        const number = office === 'mayor' ? null : Number(district);
        const classCode = categories[officeCode];
        if (!county || !/^\d{2}$/.test(district) || (district === '00') !== (office === 'mayor') ||
          town !== '000' || village !== '0000') throw new Error(`Invalid candidate district in ${source}: ${countyCode}/${district}`);
        const announcedKey = `${county}/${number}`;
        const approved = announced.districts.get(announcedKey);
        if (office === 'council' && approved?.category !== classCode) {
          throw new Error(`CEC archive and announcement disagree: ${announcedKey} ${classCode}`);
        }
        const id = districtId(regularDate, office, countyCode, number);
        let entry = localDistricts.get(id);
        if (!entry) {
          if (districts.has(id)) throw new Error(`Duplicate district: ${id}`);
          entry = {
            id, date: regularDate, office, countyCode, county, number, category: classCode,
            scope: approved?.scope ?? county, seats: approved?.seats ?? 1, source, candidates: {},
          };
          districts.set(id, entry);
          localDistricts.set(id, entry);
          if (office === 'council') matchedCouncil.add(announcedKey);
        }
        addCandidate(entry, candidate, name);
      }

      // In the pinned profile, the candidate total is the 14th column (after the counts by sex).
      const profileIds = new Set<string>();
      for (const row of readRows(archive, `${source}/elprof.csv`, 20)) {
        const [province, code, district, town, village, station] = row;
        if (province === '00' || town !== '000' || village !== '0000' || station !== '0000' ||
          (district === '00') !== (office === 'mayor')) continue;
        const id = districtId(regularDate, office, province + code, office === 'mayor' ? null : Number(district));
        const entry = localDistricts.get(id);
        if (!entry || profileIds.has(id) || Object.keys(entry.candidates).length !== Number(row[13])) {
          throw new Error(`CEC profile and candidate roster disagree: ${id}`);
        }
        profileIds.add(id);
      }
      if (profileIds.size !== localDistricts.size) throw new Error(`Missing profile rows in ${source}`);
    }
  }

  if (countyByCode.get('10020') !== '嘉義市' || districts.has(districtId(regularDate, 'mayor', '10020', null))) {
    throw new Error('Unexpected 嘉義市 main-election records');
  }
  const chiayi: OfficialDistrict = {
    id: districtId(chiayiMayorDate, 'mayor', '10020', null), date: chiayiMayorDate,
    office: 'mayor', countyCode: '10020', county: '嘉義市', number: null,
    category: 'geographic', scope: '嘉義市', seats: 1, source: chiayiPrefix, candidates: {},
  };
  const [[header], ...chiayiRows] = readRows(archive, `${chiayiPrefix}/cand.csv`, 3);
  if (header !== '號次' || chiayiRows.length !== 5) throw new Error('Unexpected 嘉義市長重行選舉 roster');
  for (const [candidate, name] of chiayiRows) addCandidate(chiayi, candidate, name);
  districts.set(chiayi.id, chiayi);

  const ordered = [...districts.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const mayors = ordered.filter(row => row.office === 'mayor');
  if (matchedCouncil.size !== announced.districts.size || mayors.length !== announced.counties.length ||
    new Set(mayors.map(row => row.county)).size !== announced.counties.length ||
    countyByCode.size !== announced.counties.length) throw new Error('Incomplete official population');

  const council = ordered.filter(row => row.office === 'council');
  return {
    schemaVersion: 1,
    sources,
    counts: {
      counties: countyByCode.size,
      mayor: mayors.length,
      council: {
        geographic: council.filter(row => row.category === 'geographic').length,
        'plains-indigenous': council.filter(row => row.category === 'plains-indigenous').length,
        'mountain-indigenous': council.filter(row => row.category === 'mountain-indigenous').length,
      },
      councilSeats: council.reduce((sum, row) => sum + row.seats, 0),
      candidates: ordered.reduce((sum, row) => sum + Object.keys(row.candidates).length, 0),
    },
    districts: ordered,
  };
}

const [archive, announcement, output] = process.argv.slice(2);
if (!archive || !announcement || !output) {
  throw new Error('Usage: node scripts/official-build-2022.ts <votedata.zip> <announcement.pdf> <output.json>');
}
const population = await build(archive, announcement);
writeFileSync(output, `${JSON.stringify(population, null, 2)}\n`);
