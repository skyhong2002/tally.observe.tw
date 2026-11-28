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
