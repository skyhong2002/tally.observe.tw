// Pure detection logic over OCR boxes. Output is a *proposal*: nothing here is treated as confirmed evidence.
import type { FrameRace, Race } from '../../src/capture-research.ts';
import { parseVotes } from '../../src/capture-research.ts';

export type Box = { box: [number, number, number, number]; text: string; norm: string; score: number };
export type Lexicon = {
  races: { race: Race; labels: string[]; districtLabels: string[]; names: { name: string; norm: string }[] }[];
};

const cx = (b: Box) => (b.box[0] + b.box[2]) / 2;
const cy = (b: Box) => (b.box[1] + b.box[3]) / 2;
const height = (b: Box) => b.box[3] - b.box[1];

// Abbreviations seen on Taiwanese election graphics. Ambiguous short forms (新竹, 嘉義) are deliberately absent.
const SHORT: Record<string, string[]> = {
  台北市: ['台北', '北市'], 新北市: ['新北'], 桃园市: ['桃园', '桃市'], 台中市: ['台中', '中市'], 台南市: ['台南', '南市'], 高雄市: ['高雄', '高市'],
  宜兰县: ['宜兰'], 新竹县: ['竹县'], 新竹市: ['竹市'], 苗栗县: ['苗栗'], 彰化县: ['彰化'], 南投县: ['南投'], 云林县: ['云林'],
  嘉义县: ['嘉县'], 嘉义市: ['嘉市'], 屏东县: ['屏东'], 台东县: ['台东'], 花莲县: ['花莲'], 澎湖县: ['澎湖'], 金门县: ['金门'],
  连江县: ['连江', '马祖'], 基隆市: ['基隆'],
};

// Indigenous candidates are listed as '林秉君 kaying．kuying．kalang'; screens show the Chinese part only.
export function matchName(name: string): string {
  return name.split(/\s/)[0];
}

export function buildLexicon(races: Race[], norm: Map<string, string>): Lexicon {
  return {
    races: races.map(race => {
      const city = norm.get(race.city)!;
      const labels = [city, ...(SHORT[city] ?? [])];
      const districtLabels = race.district ? districtVariants(race, labels) : [];
      return { race, labels, districtLabels, names: race.candidates.map(c => ({ name: c.name, norm: norm.get(matchName(c.name)) ?? norm.get(c.name)! })) };
    }),
  };
}

const CHINESE_NUMERALS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十'];

// Council district labels as seen on 2022 graphics: 第06選舉區 / 第6選區 (PTS), 台北市01 (CTS), 新北8 (NEXT TV),
// 台南 13 (CTV), 台南市(六) (TVBS). Labels are matched in normalised (simplified) form.
export function districtVariants(race: Race, cityLabels: string[]): string[] {
  const n = Number(/(\d+)/.exec(race.district ?? '')?.[1]);
  const pad = String(n).padStart(2, '0');
  const out = [`第${pad}选举区`, `第${n}选举区`, `第${n}选区`, `第${pad}选区`];
  for (const label of cityLabels) out.push(`${label}${pad}`, `${label}${n}`, `${label}(${CHINESE_NUMERALS[n]})`, `${label}（${CHINESE_NUMERALS[n]}）`);
  if (race.legislatorDesc === '平地原住民') out.push('平地原住民', '平原');
  if (race.legislatorDesc === '山地原住民') out.push('山地原住民', '山原');
  return out;
}

// Declared tally source printed on the panel (e.g. 票數來源 自行計票 / 華視計票 / 中選會 / 投開票所).
export function declaredSources(boxes: Box[]): string[] {
  const out = new Set<string>();
  for (const b of boxes) {
    const t = b.norm;
    if (/来源|计票|选务/.test(t) && t.length <= 30) out.add(b.text.trim());
  }
  return [...out].slice(0, 6);
}

export function readScreenClock(boxes: Box[]): { clock: string; box: Box }[] {
  const out: { clock: string; box: Box }[] = [];
  for (const b of boxes) {
    const text = b.text.replace(/\s/g, '').replace(/：/g, ':');
    const match = /^(?:[^\d]{0,4})([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(text);
    if (match) out.push({ clock: [match[1].padStart(2, '0'), match[2], match[3]].filter(Boolean).join(':'), box: b });
  }
  return out;
}

// Merge "17" + "萬6712" style splits and return number boxes with parsed values. Percentages and clocks are excluded.
export function numberBoxes(boxes: Box[]): { box: Box; value: number; raw: string }[] {
  const out: { box: Box; value: number; raw: string }[] = [];
  const used = new Set<Box>();
  for (const b of boxes) {
    const t = b.norm.replace(/[,，\s]/g, '');
    if (/^[万萬]\d{4}$/.test(t)) {
      const left = boxes.filter(o => o !== b && /^\d{1,3}$/.test(o.norm.trim()) && o.box[2] <= b.box[0] + height(b) * 0.3 &&
        b.box[0] - o.box[2] < height(b) * 1.5 && Math.abs(cy(o) - cy(b)) < Math.max(height(o), height(b)) * 0.8)
        .sort((p, q) => (b.box[0] - p.box[2]) - (b.box[0] - q.box[2]))[0];
      if (left) {
        const raw = `${left.norm.trim()}${t}`;
        const value = parseVotes(raw);
        if (value !== undefined) {
          used.add(left).add(b);
          out.push({ box: { ...b, box: [left.box[0], Math.min(left.box[1], b.box[1]), b.box[2], Math.max(left.box[3], b.box[3])], text: `${left.text}${b.text}`, norm: raw }, value, raw });
        }
      }
    }
  }
  // "18" + "5502" with the small 萬 glyph not recognised (CTV): adjacent on one row, tiny gap, 4-digit tail.
  for (const r of boxes) {
    if (used.has(r) || !/^\d{4}$/.test(r.norm.trim())) continue;
    const left = boxes.find(l => l !== r && !used.has(l) && /^\d{1,3}$/.test(l.norm.trim()) && l.box[2] <= r.box[0] + 5 &&
      r.box[0] - l.box[2] < height(l) * 0.6 && Math.abs(cy(l) - cy(r)) < height(l) * 0.5);
    if (!left) continue;
    used.add(left).add(r);
    const raw = `${left.norm.trim()}萬${r.norm.trim()}`;
    out.push({ box: { ...r, box: [left.box[0], Math.min(left.box[1], r.box[1]), r.box[2], Math.max(left.box[3], r.box[3])], text: `${left.text}|${r.text}`, norm: raw }, value: parseVotes(raw)!, raw });
  }
  for (const b of boxes) {
    if (used.has(b)) continue;
    let t = b.norm.replace(/\s/g, '');
    // OCR often reads a thousands comma as a period ("222.404"); accept only exact 3-digit groups.
    if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
    if (/%|:|：|\./.test(t)) continue;
    const stripped = t.replace(/票$/, '');
    if (/^\d{1,3}$/.test(stripped) && height(b) < 12) continue;
    const value = parseVotes(stripped);
    if (value !== undefined) out.push({ box: b, value, raw: stripped });
  }
  return out;
}

export type Detection = FrameRace & { score: number };

// Pair candidate-name boxes with vote-number boxes. Same-row numbers to the right win (tables such as the
// CEC board); otherwise the nearest number within a radius (card layouts). Each number is used at most once.
export function associateVotes(nameHits: { name: string; box: Box }[], numbers: { box: Box; value: number }[], strict = false): Record<string, number> {
  const pairs: { name: string; n: (typeof numbers)[number]; cost: number }[] = [];
  for (const hit of nameHits) {
    for (const n of numbers) {
      if (n.box === hit.box) continue;
      const dy = Math.abs(cy(n.box) - cy(hit.box));
      const sameRow = dy < height(hit.box) * 0.6 && n.box.box[0] >= hit.box.box[2] - 5;
      if (strict) {
        const scale = Math.max(height(hit.box), height(n.box));
        const horizontalGap = n.box.box[0] - hit.box.box[2];
        const overlap = Math.min(hit.box.box[2], n.box.box[2]) - Math.max(hit.box.box[0], n.box.box[0]);
        const adjacent = sameRow && horizontalGap <= Math.min(250, 6 * scale);
        const stacked = overlap > 0 && dy <= 2.6 * scale;
        if (!adjacent && !stacked) continue;
      }
      const d = Math.hypot(cx(n.box) - cx(hit.box), (cy(n.box) - cy(hit.box)) * 1.5);
      if (sameRow) pairs.push({ name: hit.name, n, cost: (n.box.box[0] - hit.box.box[2]) / 10 });
      else if (d < Math.max(400, height(hit.box) * 12)) pairs.push({ name: hit.name, n, cost: 1000 + d });
    }
  }
  const votes: Record<string, number> = {};
  const used = new Set<object>();
  for (const pair of pairs.sort((a, b) => a.cost - b.cost)) {
    if (Object.hasOwn(votes, pair.name) || used.has(pair.n)) continue;
    votes[pair.name] = pair.n.value;
    used.add(pair.n);
  }
  return votes;
}

export function detectRaces(boxes: Box[], lexicon: Lexicon, strict = false): Detection[] {
  const numbers = numberBoxes(boxes);
  type Candidate = { entry: Lexicon['races'][number]; nameHits: { name: string; box: Box }[]; labelHits: Box[]; districtHits: Box[] };
  const found: Candidate[] = [];
  for (const entry of lexicon.races) {
    const nameHits: { name: string; box: Box }[] = [];
    for (const candidate of entry.names) {
      if (candidate.norm.length < 2) continue;
      const hit = boxes.find(b => candidate.norm.length >= 3 ? b.norm.includes(candidate.norm) : b.norm.replace(/^[\d０-９]{1,2}/, '') === candidate.norm);
      if (hit) nameHits.push({ name: candidate.name, box: hit });
    }
    if (!nameHits.length) continue;
    const labelHits = boxes.filter(b => entry.labels.some(label => b.norm.includes(label) && !(label.length === 2 && b.norm.includes(`新${label}`) && label !== '新北')));
    const districtHits = entry.districtLabels.length ? boxes.filter(b => entry.districtLabels.some(label => { const i = b.norm.replace(/\s/g, '').indexOf(label); return i >= 0 && !/\d/.test(b.norm.replace(/\s/g, '')[i + label.length] ?? ''); })) : [];
    if (entry.race.kind === 'council' && nameHits.length < 2 && !(districtHits.length && labelHits.length)) continue;
    found.push({ entry, nameHits, labelHits, districtHits });
  }
  // One frame-wide assignment so a number is never credited to candidates of two different races.
  const keyed = found.flatMap(c => c.nameHits.map(h => ({ name: `${c.entry.race.id}\u0000${h.name}`, box: h.box })));
  const assigned = associateVotes(keyed, numbers, strict);
  const detections: Detection[] = [];
  for (const { entry, nameHits, labelHits, districtHits } of found) {
    const { race } = entry;
    const votes: Record<string, number> = {};
    for (const [key, value] of Object.entries(assigned)) {
      const [raceId, name] = key.split('\u0000');
      if (raceId === race.id) votes[name] = value;
    }
    const withNumbers = Object.keys(votes).length;
    const evidence = [...new Set([...labelHits.map(b => b.text), ...districtHits.map(b => b.text), ...nameHits.map(h => h.box.text)])].slice(0, 12);
    const strong = race.kind === 'mayor' ? (withNumbers >= 1 && (labelHits.length > 0 || nameHits.length >= 2)) : withNumbers >= 2;
    if (strong) detections.push({ raceId: race.id, status: 'panel-detected', evidence, votes, votesBasis: 'ocr-proposal', score: withNumbers + labelHits.length });
    else if (race.kind === 'mayor' || nameHits.length >= 2) detections.push({ raceId: race.id, status: 'mention-only', evidence, score: nameHits.length });
  }
  return detections;
}

export function isOfficialCouncilSource(sourceId: string): boolean {
  return sourceId === 'cec-municipal-council' || sourceId === 'cec-county-council';
}

// The two CEC council boards show a single district title beside the top-right clock,
// and page through the candidate rows. A page with only one candidate is still a panel.
export function detectOfficialCouncil(boxes: Box[], lexicon: Lexicon): Detection[] {
  const clock = readScreenClock(boxes).sort((a, b) => a.box.box[1] - b.box.box[1])[0]?.box;
  if (!clock) return [];
  const headers = boxes.filter(box => box.box[1] <= clock.box[3] && box.box[2] < clock.box[0]);
  const numbers = numberBoxes(boxes).filter(({ box }) => box.box[2] >= clock.box[2] * 0.95 && box.box[1] > clock.box[3]);
  const proposals: Detection[] = [];
  for (const header of headers) {
    const title = header.norm.normalize('NFKC').replace(/\s/g, '');
    const match = /^(.{2,5})第0?(\d{1,2})(?!\d)/.exec(title);
    if (!match) continue;
    const [, label, number] = match;
    for (const { race, labels, names } of lexicon.races) {
      if (race.kind !== 'council' || Number(race.areaCode) !== Number(number) || !labels.includes(label)) continue;
      const votes: Record<string, number> = {};
      for (const name of names) {
        const hit = boxes.find(box => box.box[1] > clock.box[3] && box.box[2] < clock.box[0] &&
          box.norm.replace(/^[\d０-９]+\s*/, '').trim() === name.norm);
        if (!hit) continue;
        const corresponding = numbers.filter(({ box }) => Math.abs(cy(box) - cy(hit)) < height(hit) * 0.5);
        if (corresponding.length === 1) votes[name.name] = corresponding[0].value;
      }
      if (Object.keys(votes).length) proposals.push({
        raceId: race.id, status: 'panel-detected', votes, votesBasis: 'ocr-proposal',
        evidence: [header.text, ...Object.keys(votes)], score: Object.keys(votes).length,
      });
    }
  }
  return proposals.length === 1 ? proposals : [];
}
