export const cadenceStart = 16 * 60;
export const cadenceEnd = 24 * 60;
export const cadences = [5, 10, 30];
export function minuteOf(clock) {
    if (clock === undefined)
        return NaN;
    const [hours, minutes, seconds = 0] = clock.split(':').map(Number);
    return hours * 60 + minutes + seconds / 60;
}
export function minuteLabel(minute) {
    return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}
/** The original sample closest to the chosen minute. In a sorted series, ties keep the earlier one; nothing is interpolated. */
export function nearestReading(readings, minute) {
    const start = minute * 60;
    const distance = ({ second }) => Math.max(start - second, second - start - 59, 0);
    return readings.reduce((best, reading) => distance(reading) < distance(best) ? reading : best);
}
/** Distance from the start of the chosen minute, only as precise as the archived clock: 「HH:MM」 counts minutes, 「HH:MM:SS」 counts seconds. */
export function clockDrift(clock, minute) {
    const [hours, minutes, seconds] = clock.split(':').map(Number);
    if (seconds === undefined) {
        const gap = hours * 60 + minutes - minute;
        return gap ? `${gap < 0 ? '早' : '晚'} ${Math.abs(gap)} 分` : '同一分';
    }
    const gap = (hours * 60 + minutes - minute) * 60 + seconds;
    if (!gap)
        return '相差 0 秒';
    const size = Math.abs(gap);
    const parts = [size >= 60 ? `${Math.floor(size / 60)} 分` : '', size % 60 ? `${size % 60} 秒` : ''];
    return `${gap < 0 ? '早' : '晚'} ${parts.filter(Boolean).join(' ')}`;
}
export function frameKey(video, offset) {
    return `${video}/${offset}.webp`;
}
export function frameScreenshot(url, images) {
    if (!url)
        return;
    const parsed = new URL(url);
    if (parsed.hostname !== 'www.youtube.com')
        return;
    const video = parsed.searchParams.get('v') ?? '';
    const offset = parsed.searchParams.get('t')?.match(/^(\d+)s$/)?.[1];
    if (offset === undefined || !/^[\w-]{11}$/.test(video))
        return;
    const key = frameKey(video, Number(offset));
    if (images.has(key))
        return './frames/' + key;
}
export function districtStatus(frame, district) {
    return frame.reviewed.includes(district) ? 2 : frame.proposed.includes(district) ? 1 : 0;
}
export function groupCadence(frames, district, step) {
    const groups = new Map();
    for (const frame of frames) {
        const minute = minuteOf(frame.time);
        if (!Number.isFinite(minute) || minute < cadenceStart || minute >= cadenceEnd)
            continue;
        const byTime = groups.get(frame.source) ?? new Map();
        const key = Math.floor(minute / step) * step;
        const slot = byTime.get(key) ?? [];
        slot.push(frame);
        byTime.set(key, slot);
        groups.set(frame.source, byTime);
    }
    for (const byTime of groups.values()) {
        for (const samples of byTime.values())
            samples.sort((a, b) => districtStatus(b, district) - districtStatus(a, district) ||
                Number(a.basis === 'estimated') - Number(b.basis === 'estimated') ||
                minuteOf(a.time) - minuteOf(b.time) || a.offset - b.offset);
    }
    return groups;
}
export function cadenceCoverage(groups, district) {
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
