export function clock(minute) {
    const total = 16 * 60 + minute;
    const pad = (n) => String(n).padStart(2, '0');
    return (total >= 1440 ? '次日 ' : '') + pad(Math.floor(total / 60) % 24) + ':' + pad(total % 60);
}
export function analyze(archive, race, name, threshold) {
    if (!Number.isSafeInteger(threshold) || threshold <= 0)
        throw new RangeError('門檻須為正整數且不超過安全整數範圍');
    function summarize(id, label, kind, series) {
        const row = {
            id, label, kind, first: null, last: null, count: 0, gaps: [], hit: null, votes: null,
            previous: null, delta: null, peak: null, drops: 0,
        };
        const values = series?.votes[name];
        if (!series || !values)
            return row;
        // Deduplicate before filtering. A later missing value replaces an earlier reading in the same minute.
        const points = new Map();
        series.t.forEach((minute, i) => {
            if (Number.isInteger(minute) && minute >= 0 && minute <= archive.lastMinute)
                points.set(minute, values[i]);
        });
        let previousVotes = 0;
        for (const [minute, votes] of [...points].sort(([a], [b]) => a - b)) {
            if (!Number.isSafeInteger(votes) || votes < 0)
                continue;
            if (row.last !== null) {
                if (minute > row.last + 1)
                    row.gaps.push([row.last + 1, minute - 1]);
                if (votes < previousVotes)
                    row.drops++;
            }
            if (row.hit === null && votes >= threshold) {
                row.hit = minute;
                row.votes = votes;
                row.previous = row.last;
            }
            row.peak = Math.max(row.peak ?? 0, votes);
            row.first ??= minute;
            row.last = minute;
            row.count++;
            previousVotes = votes;
        }
        return row;
    }
    const cec = summarize('cec', '中選會快照', 'cec', race.cec);
    // Use the archive's published median, including newsroom APIs, independent of the user's filter.
    const rows = [cec, summarize('median', '各台中位數', 'median', race.median)];
    // Keep the same choices across cities, even if a channel never covered the selected race.
    const channels = new Map();
    for (const item of archive.races) {
        for (const [id, series] of Object.entries(item.channels))
            channels.set(id, series);
    }
    for (const [id, sample] of channels) {
        const series = race.channels[id];
        const kind = (series ?? sample).via?.[0] === 'a' || id.endsWith('-api') ? 'api' : 'screen';
        rows.push(summarize(id, archive.sourceNames[id] ?? id, kind, series));
    }
    for (const row of rows) {
        if (cec.hit !== null && row.hit !== null)
            row.delta = cec.hit - row.hit;
    }
    return rows;
}
export function selectRows(rows, source) {
    if (source === 'all')
        return rows;
    if (!['screen', 'api'].includes(source) && !rows.some(row => row.id === source)) {
        throw new RangeError(`找不到來源：${source}`);
    }
    return rows.filter(row => row.kind === 'cec' || row.kind === source || row.id === source);
}
function cell(value) {
    if (value === null)
        return '';
    if (typeof value === 'number')
        return String(value);
    // Keep labels from being interpreted as spreadsheet formulas.
    const text = /^\s*[=+@-]/.test(value) ? "'" + value : value;
    return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}
export function csv(archive, race, name, threshold, rows) {
    const time = (m) => m === null ? null : clock(m);
    const lines = ['start_taipei,race_id,city,candidate,threshold,source_id,source,kind,status,hit_minute,hit_time,hit_votes,' +
            'previous_minute,previous_time,cec_minus_source_min,first_minute,first_time,last_minute,last_time,valid_minutes,' +
            'gap_ranges_min,drops,archive_last_minute,screen_end_minute'];
    for (const row of rows) {
        const status = !row.count ? 'no_data' : row.hit === null ? 'not_reached' : row.previous === null ? 'first_observation'
            : row.hit > row.previous + 1 ? 'after_gap' : 'observed';
        lines.push([
            archive.start, race.id, race.city, name, threshold, row.id, row.label, row.kind, status,
            row.hit, time(row.hit), row.votes, row.previous, time(row.previous), row.delta,
            row.first, time(row.first), row.last, time(row.last), row.count,
            row.gaps.map(([start, end]) => `${start}-${end}`).join('|'), row.drops, archive.lastMinute, archive.screenEnd,
        ].map(cell).join(','));
    }
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
