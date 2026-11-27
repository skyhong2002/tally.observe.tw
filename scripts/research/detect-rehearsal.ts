import { parseVotes } from '../../src/capture-research.ts';
import type { Box } from './detect.ts';
import type { OcrWorker } from './ocr-client.ts';

export const rehearsalChoices = ['陳時中', '黃珊珊', '蔣萬安'];
const canonical = new Map(['陈时中', '黄珊珊', '蒋万安'].map((label, index) => [label, rehearsalChoices[index]]));
type Area = [number, number, number, number];
type Layout = {
  district: (x: number, y: number) => boolean;
  position: (x: number, y: number) => number;
  digits: Area[];
  zeroCrops?: Area[];
};
const layouts: Record<string, Layout> = {
  era: {
    district: (x, y) => x > 215 && x < 330 && y < 95,
    position: (x, y) => x >= 55 && x < 158 ? Math.floor((y - 80) / 84) : -1,
    digits: [[151, 90, 192, 74], [151, 173, 192, 75], [151, 256, 192, 72]],
    zeroCrops: [[267, 90, 78, 72], [267, 175, 78, 72], [267, 258, 78, 72]],
  },
  'ebc-news': {
    district: (x, y) => x < 108 && y < 215,
    position: (x, y) => x >= 115 && x < 250 ? Math.floor((y - 44) / 59) : -1,
    digits: [[250, 42, 244, 58], [250, 100, 244, 60], [250, 161, 244, 57]],
  },
  ctinews: {
    district: (x, y) => x > 405 && x < 620 && y < 80,
    position: (x, y) => y >= 85 && y < 143 ? Math.floor((x - 130) / 275) : -1,
    digits: [[172, 177, 190, 119], [445, 177, 198, 119], [726, 177, 195, 119]],
  },
};
const center = (box: Box): [number, number] => [(box.box[0] + box.box[2]) / 2, (box.box[1] + box.box[3]) / 2];

export async function rehearsalVotes(source: string, boxes: Box[], file: string, worker: OcrWorker) {
  const layout = layouts[source];
  if (!layout || !boxes.some(box => /^台北市?$/.test(box.norm) && layout.district(...center(box)))) return;
  const names = new Map<number, string>();
  for (const box of boxes) {
    const name = canonical.get(box.norm);
    if (!name) continue;
    const position = layout.position(...center(box));
    if (position < 0 || position >= layout.digits.length) continue;
    if (names.has(position) && names.get(position) !== name) return;
    names.set(position, name);
  }
  if (names.size !== 3 || new Set(names.values()).size !== 3) return;
  const digits = await worker.replayText(file, layout.digits);
  const zeros = layout.zeroCrops && digits.some(value => !value) ? await worker.replayText(file, layout.zeroCrops) : [];
  const votes = Object.fromEntries([...names].flatMap(([index, name]) => {
    const text = digits[index]?.replace(/票$/, '');
    const cleaned = source === 'ctinews' && /^\d+\.\d{4}$/.test(text ?? '') ? text!.replace('.', '萬') : text;
    const votes = cleaned ? parseVotes(cleaned) : /^0票?$/.test(zeros[index] ?? '') ? 0 : undefined;
    return votes !== undefined && votes <= 600_000 ? [[name, votes]] : [];
  }));
  return Object.keys(votes).length ? votes : undefined;
}
