import type { FrameRace, Race } from '../../src/capture-research.ts';
import { parseVotes } from '../../src/capture-research.ts';
import { buildLexicon, matchName, numberBoxes } from './detect.ts';
import type { Box, Lexicon } from './detect.ts';
import type { OcrWorker } from './ocr-client.ts';

export const president2020 = '2020-president';
export const presidentNames = ['宋楚瑜', '韓國瑜', '蔡英文'];

export async function makeLiveLexicon(worker: OcrWorker, races: Race[]) {
  const strings = [...new Set(races.flatMap(race => [
    race.city, race.subject, ...race.townships, ...race.candidates.flatMap(candidate => [candidate.name, matchName(candidate.name)]),
  ]))];
  const values = await worker.norm(strings);
  const norm = new Map(strings.map((text, index) => [text, values[index]]));
  const ordinary = buildLexicon(races.filter(race => race.kind === 'mayor' || race.kind === 'council'), norm);
  const local = buildLexicon(races.filter(race => race.kind === 'local' || race.kind === 'referendum'), norm);
  return { ordinary, local, norm };
}

const midX = (box: Box) => (box.box[0] + box.box[2]) / 2;
const midY = (box: Box) => (box.box[1] + box.box[3]) / 2;
const exact = (text: string) => text.normalize('NFKC').replace(/\s/g, '');
const voteName = (text: string) => exact(text).replace(/^\d{1,2}[.、]?/, '');

function proposal(raceId: string, votes: Record<string, number>, evidence: string[]): FrameRace {
  return { raceId, status: 'panel-detected', votesBasis: 'ocr-proposal', votes, evidence };
}

export function detectLocal(boxes: Box[], local: Lexicon, norm: Map<string, string>): FrameRace[] {
  const texts = boxes.map(box => exact(box.norm));
  const wholeFrame = texts.join(' ');
  const hasLocalOffice = /(?:[乡镇市区]长|[村里]长|[乡镇市区]民代表)/.test(wholeFrame);
  const referendum = /公(?:民投票|投)/.test(wholeFrame) && /(?:第|公投)0?22案?/.test(wholeFrame);
  if (!hasLocalOffice && !referendum) return [];
  const numbers = numberBoxes(boxes);
  const proposals = [];
  for (const { race, labels, names } of local.races) {
    if (race.kind === 'referendum') {
      if (!referendum) continue;
    } else {
      const locality = norm.get(race.townships[0]);
      const office = norm.get(race.subject);
      if (!locality || !office || !hasLocalOffice || !texts.some(text => text.includes(locality)) ||
          !texts.some(text => text.includes(office)) ||
          !labels.some(label => wholeFrame.includes(label)) ||
          (race.district && !texts.some(text => new RegExp(`第0?${Number(race.areaCode)}选(?:举)?区`).test(text)))) continue;
    }
    const votes = new Map<string, number>();
    const used = new Set<Box>();
    const nameKeys = new Map<string, number>();
    for (const { norm: key } of names) nameKeys.set(key, (nameKeys.get(key) ?? 0) + 1);
    for (const { name, norm: key } of names) {
      if (nameKeys.get(key) !== 1) continue;
      const embedded = boxes.flatMap(box => {
        const text = voteName(box.norm);
        const value = text.startsWith(key) ? parseVotes(text.slice(key.length).replace(/^[：:]/, '').replace(/票$/, '')) : undefined;
        return value === undefined ? [] : [value];
      });
      if (embedded.length === 1) {
        votes.set(name, embedded[0]);
        continue;
      }
      const hits = boxes.filter(box => voteName(box.norm) === key);
      if (hits.length !== 1) continue;
      const [hit] = hits;
      const candidates = numbers.filter(({ box }) => box.box[0] >= hit.box[2] - 3 &&
        box.box[0] - hit.box[2] < (hit.box[3] - hit.box[1]) * 7 &&
        Math.abs(midY(box) - midY(hit)) < (hit.box[3] - hit.box[1]) * 0.6);
      if (candidates.length !== 1 || used.has(candidates[0].box)) continue;
      used.add(candidates[0].box);
      votes.set(name, candidates[0].value);
    }
    if (votes.size && (race.kind !== 'referendum' || votes.size === 2)) {
      proposals.push(proposal(race.id, Object.fromEntries(votes), [race.themeName, ...votes.keys()]));
    }
  }
  return proposals;
}

function cardValue(boxes: Box[]) {
  const sorted = [...boxes].sort((a, b) => midX(a) - midX(b));
  const text = sorted.map(box => exact(box.norm)).join('');
  return sorted.length <= 2 ? parseVotes(text) : undefined;
}

export async function detect2020(source: string, boxes: Box[], file: string, worker: OcrWorker): Promise<FrameRace[]> {
  let votes: Record<string, number> = {};
  if (source === 'pts') {
    if (!presidentNames.every((_, index) => boxes.some(box =>
      midY(box) >= 510 && midY(box) < 575 && Math.floor(midX(box) / 425) === index &&
      ['宋楚瑜', '韩国瑜', '蔡英文'][index] === box.norm))) return [];
    for (const [index, name] of presidentNames.entries()) {
      const own = boxes.filter(box => midY(box) >= 584 && midY(box) <= 641 && midX(box) >= index * 406 + 100 && midX(box) <= index * 406 + 265);
      let value = cardValue(own);
      if (value === undefined && own.length === 1 && /^\d{1,4}#\d{4}$/.test(own[0].norm) && index === 0) {
        const [high, low] = await worker.replayDigits(file, [[24, 53, 111, 584], [105, 53, 153, 584]]);
        if (/^\d{1,4}$/.test(high) && /^\d{4}$/.test(low)) value = parseVotes(`${high}萬${low}`);
      }
      if (value !== undefined) votes[name] = value;
    }
  } else if (source === 'cts' || source === 'ftv') {
    const colors = await worker.replayColors(file, source === 'cts'
      ? [[90, 70], [90, 270], [90, 470]] : [[155, 57], [155, 198], [155, 341]]);
    if (colors.length !== 3 || colors.includes(null) || new Set(colors).size !== 3) return [];
    const bands = source === 'cts' ? [[169, 233], [367, 433], [565, 631]] : [[45, 155], [188, 300], [330, 443]];
    for (const [i, [top, bottom]] of bands.entries()) {
      const own = boxes.filter(box => midY(box) >= top && midY(box) <= bottom &&
        midX(box) > (source === 'cts' ? 180 : 185) && midX(box) < (source === 'cts' ? 390 : 449));
      let value = cardValue(own);
      if (value === undefined && source === 'ftv' && i === 2) {
        const [high, low] = await worker.replayDigits(file, [[62, 100, 234, 330], [151, 63, 288, 374]]);
        if (/^\d$/.test(high) && /^\d{4}$/.test(low)) value = parseVotes(`${high}萬${low}`);
      }
      if (value !== undefined) votes[presidentNames[colors[i]! - 1]] = value;
    }
  }
  return Object.keys(votes).length === 3 ? [proposal(president2020, votes, Object.keys(votes))] : [];
}
