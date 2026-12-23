export const cadenceStart = 16 * 60;
export const cadenceEnd = 24 * 60;
export const cadences = [5, 10, 30] as const;
export type Cadence = typeof cadences[number];

export type CadenceFrame = {
  source: string;
  video: string;
  offset: number;
  time?: string;
  basis: 'reviewed-clock' | 'ocr-clock' | 'estimated' | 'undetermined';
  reviewed: string[];
  proposed: string[];
};

export type CadenceData = {
  version: 1;
  frames: CadenceFrame[];
  images: string[];
};

export function minuteOf(clock: string | undefined): number {
  if (clock === undefined) return NaN;
  const [hours, minutes, seconds = 0] = clock.split(':').map(Number);
  return hours * 60 + minutes + seconds / 60;
}

export function minuteLabel(minute: number) {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

/** The original sample closest to the chosen minute. In a sorted series, ties keep the earlier one; nothing is interpolated. */
export function nearestReading<T extends { second: number }>(readings: readonly T[], minute: number) {
  const start = minute * 60;
  const distance = ({ second }: T) => Math.max(start - second, second - start - 59, 0);
  return readings.reduce((best, reading) => distance(reading) < distance(best) ? reading : best);
}

/** Distance from the start of the chosen minute, only as precise as the archived clock: 「HH:MM」 counts minutes, 「HH:MM:SS」 counts seconds. */
export function clockDrift(clock: string, minute: number) {
  const [hours, minutes, seconds] = clock.split(':').map(Number);
  if (seconds === undefined) {
    const gap = hours * 60 + minutes - minute;
    return gap ? `${gap < 0 ? '早' : '晚'} ${Math.abs(gap)} 分` : '同一分';
  }
  const gap = (hours * 60 + minutes - minute) * 60 + seconds;
  if (!gap) return '相差 0 秒';
  const size = Math.abs(gap);
  const parts = [size >= 60 ? `${Math.floor(size / 60)} 分` : '', size % 60 ? `${size % 60} 秒` : ''];
  return `${gap < 0 ? '早' : '晚'} ${parts.filter(Boolean).join(' ')}`;
}

export function frameKey(video: string, offset: number) {
  return `${video}/${offset}.webp`;
}

export function frameScreenshot(url: string | undefined, images: ReadonlySet<string>) {
  if (!url) return;
  const parsed = new URL(url);
  if (parsed.hostname !== 'www.youtube.com') return;
  const video = parsed.searchParams.get('v') ?? '';
  const offset = parsed.searchParams.get('t')?.match(/^(\d+)s$/)?.[1];
  if (offset === undefined || !/^[\w-]{11}$/.test(video)) return;
  const key = frameKey(video, Number(offset));
  if (images.has(key)) return './frames/' + key;
}

export function districtStatus(frame: CadenceFrame, district: string) {
  return frame.reviewed.includes(district) ? 2 : frame.proposed.includes(district) ? 1 : 0;
}

export function groupCadence(frames: CadenceFrame[], district: string, step: Cadence) {
  const groups = new Map<string, Map<number, CadenceFrame[]>>();
  for (const frame of frames) {
    const minute = minuteOf(frame.time);
    if (!Number.isFinite(minute) || minute < cadenceStart || minute >= cadenceEnd) continue;
    const byTime = groups.get(frame.source) ?? new Map<number, CadenceFrame[]>();
    const key = Math.floor(minute / step) * step;
    const slot = byTime.get(key) ?? [];
    slot.push(frame);
    byTime.set(key, slot);
    groups.set(frame.source, byTime);
  }
  for (const byTime of groups.values()) {
    for (const samples of byTime.values()) samples.sort((a, b) =>
      districtStatus(b, district) - districtStatus(a, district) ||
      Number(a.basis === 'estimated') - Number(b.basis === 'estimated') ||
      minuteOf(a.time) - minuteOf(b.time) || a.offset - b.offset);
  }
  return groups;
}

export function cadenceCoverage(groups: ReadonlyMap<number, CadenceFrame[]> | undefined, district: string) {
  const slots = [...(groups?.values() ?? [])];
  const reviewed = slots.flat().filter(frame => frame.basis !== 'estimated' && districtStatus(frame, district) === 2)
    .map(frame => minuteOf(frame.time)).sort((a, b) => a - b);
  const times = [cadenceStart, ...reviewed, cadenceEnd];
  return {
    captured: slots.length,
    candidates: slots.filter(items => items.some(frame => districtStatus(frame, district) > 0)).length,
    reviewed: slots.filter(items => items.some(frame => frame.basis !== 'estimated' && districtStatus(frame, district) === 2)).length,
    largestGap: Math.ceil(Math.max(...times.slice(1).map((time, i) => time - times[i]))),
  };
}
