import { compareChannelStacks, channelBridges, channelStacks } from "./channel-stacks.js";
import { cadenceCoverage, cadenceEnd, cadenceStart, cadences, clockDrift, districtStatus, frameScreenshot, groupCadence, minuteLabel, minuteOf, nearestReading } from "./cadence.js";
import { seconds, statusNames, targets, timestamp, validate } from "./replay.js";
import { assembleEditions, availabilityNames, evidenceLink, fiveMinuteChanges, kinds, phases, officialReports, readEditions, reviewedTallySeries, sourceAvailability, sourceKind, sourceLink, } from "./research.js";
import { renderMonitor } from "./monitor.js";
function byId(id) {
    return document.getElementById(id);
}
const districtSelect = byId('district');
const candidateSelect = byId('candidate');
const sourceSelect = byId('source');
const cadenceStep = byId('cadence-step');
const cadenceSlot = byId('cadence-slot');
const stackMetric = byId('stack-metric');
const metricSelect = byId('metric');
const yearButtons = Array.from(document.querySelectorAll('[data-year]'));
const format = new Intl.NumberFormat('zh-TW');
const signed = new Intl.NumberFormat('zh-TW', { signDisplay: 'exceptZero' });
const taiwanTime = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text)
        node.textContent = text;
    if (className)
        node.className = className;
    return node;
}
function svg(tag, attributes = {}, text) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attributes))
        node.setAttribute(key, String(value));
    if (text)
        node.textContent = text;
    return node;
}
function external(url, label) {
    const link = element('a', label);
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
}
function offsetLabel(offset) {
    const minute = Math.floor(offset / 60);
    const secs = String(offset % 60).padStart(2, '0');
    return minute < 60 ? `${minute}:${secs}` : `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, '0')}:${secs}`;
}
function capturedLabel(value) {
    return value === undefined ? '未記錄' : taiwanTime.format(new Date(value));
}
function shortTime(value) {
    return value.endsWith(':00') ? value.slice(0, 5) : value;
}
function observationId(source, target) {
    return `frame-${source}-${target.replaceAll(':', '')}`;
}
function field(label, value) {
    const item = element('div');
    item.append(element('dt', label), element('dd', value));
    return item;
}
const taskViews = Array.from(document.querySelectorAll('[data-view]'));
let activeView = 'compare';
let changed = false;
function showView(id) {
    activeView = id;
    for (const view of taskViews)
        view.hidden = view.id !== id;
    for (const link of document.querySelectorAll('.task-nav a')) {
        if (link.getAttribute('href') === `#${id}`)
            link.setAttribute('aria-current', 'true');
        else
            link.removeAttribute('aria-current');
    }
}
function hashId(hash) {
    try {
        return decodeURIComponent(hash.slice(1));
    }
    catch {
        return '';
    }
}
/** Open whatever hides a link target: its task view, then every collapsed list around it. */
function reveal(id) {
    const target = id ? document.getElementById(id) : null;
    // Rows built from data may be gone or still loading. Their view is known from the link itself.
    const view = target?.closest('[data-view]')?.id ??
        (/^(?:frame-|first-reading$)/.test(id) ? 'samples' : /^(?:shot|origin)-/.test(id) ? 'verify' : id === 'monitor-issue' ? 'monitor' : undefined);
    if (view)
        showView(view);
    // A link to a row without votes has to bring that row back.
    const filtered = target?.closest('tr[data-empty]')?.closest('.table-wrap');
    if (filtered) {
        document.querySelector(`[data-readable="${filtered.id}"]`).dataset.wanted = 'false';
        setReadable(filtered.id, false);
    }
    if (target?.closest('tr[data-off]')) {
        evidenceTime.value = '';
        filterTime();
    }
    for (let details = target?.closest('details'); details; details = details.parentElement?.closest('details'))
        details.open = true;
    return target;
}
function setReadable(id, on) {
    document.querySelector(`[data-readable="${id}"]`).checked = on;
    byId(id).toggleAttribute('data-readable-only', on);
}
for (const box of document.querySelectorAll('[data-readable]')) {
    box.addEventListener('change', () => {
        box.dataset.wanted = String(box.checked);
        setReadable(box.dataset.readable, box.checked);
    });
}
/** Offer to skip the rows without votes, and say how many of each there are. */
function countReadable(id) {
    const rows = byId(id).querySelectorAll('tbody tr:not([data-off])').length;
    const readable = rows - byId(id).querySelectorAll('tr[data-empty]:not([data-off])').length;
    const label = document.querySelector(`[data-readable="${id}"]`).closest('label');
    label.hidden = !readable || readable === rows;
    setReadable(id, !label.hidden && label.querySelector('input').dataset.wanted === 'true');
    label.querySelector('span').textContent = `只看有票數的 ${readable} 列（共 ${rows} 列）`;
}
const evidenceTime = byId('evidence-time');
function filterTime() {
    for (const row of byId('evidence').querySelectorAll('tr'))
        row.toggleAttribute('data-off', Boolean(evidenceTime.value) && row.dataset.time !== evidenceTime.value);
    countReadable('table-wrap');
}
evidenceTime.addEventListener('change', filterTime);
function goTo(id) {
    const target = reveal(id);
    target?.scrollIntoView();
    if (target?.hasAttribute('tabindex'))
        target.focus({ preventScroll: true });
}
// Reveal first, then let the browser follow the link, so history and new tabs keep working.
document.addEventListener('click', event => {
    const link = event.target instanceof Element ? event.target.closest('a[href^="#"]') : null;
    if (link && !event.defaultPrevented && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey)
        reveal(hashId(link.getAttribute('href')));
});
// Browsers skip hashchange when the filters in the address differ too, so history moves need popstate as well.
for (const event of ['hashchange', 'popstate'])
    addEventListener(event, () => {
        const id = hashId(location.hash);
        if (id)
            goTo(id);
        else
            showView('compare');
        // Going back changes the task, not the filters. Once a filter has changed, keep the address in step with the screen.
        if (changed)
            persistUrl(true);
    });
reveal(hashId(location.hash));
const channelLogoIds = new Set(['ttv', 'ctv', 'cec', 'tvbs', 'cts', 'setn', 'ctinews', 'ebc-news', 'global-news', 'era', 'nexttv']);
const shapes = ['circle', 'square', 'diamond', 'triangle'];
// One hue per channel in both charts. Lightness and marker shape separate neighbours that colour vision cannot.
const channelStyles = {
    ttv: { dark: '#fe9774', light: '#671e01', shape: 'circle' },
    ctv: { dark: '#11a083', light: '#063c30', shape: 'square' },
    cec: { dark: '#5e7eec', light: '#5776e4', shape: 'diamond' },
    tvbs: { dark: '#ffa3ed', light: '#b74fa7', shape: 'triangle' },
    cts: { dark: '#91b6fd', light: '#012a8b', shape: 'circle' },
    setn: { dark: '#d9563a', light: '#b23213', shape: 'square' },
    ctinews: { dark: '#aea504', light: '#5b5601', shape: 'diamond' },
    'ebc-news': { dark: '#ffd258', light: '#9e7b03', shape: 'triangle' },
    'global-news': { dark: '#c3f1fe', light: '#00697e', shape: 'square' },
    era: { dark: '#68faa9', light: '#0f9357', shape: 'triangle' },
    nexttv: { dark: '#ca6dce', light: '#731579', shape: 'circle' },
};
const additionalChannelColors = ['#d6b672', '#a2bcff', '#b5d79b', '#ed9bad', '#e3b3fc'];
const shareFormat = new Intl.NumberFormat('zh-TW', { style: 'percent', maximumFractionDigits: 1 });
function channelStyle(source, index, ground) {
    const palette = ground === 'dark' ? additionalChannelColors : chartColors;
    const style = Object.hasOwn(channelStyles, source.id) ? channelStyles[source.id] : undefined;
    return { color: style?.[ground] ?? palette[index % palette.length], shape: style?.shape ?? shapes[index % shapes.length] };
}
const narrow = matchMedia('(max-width: 40rem)');
// Rotation keeps the channels already on screen, so the phone default is decided once.
const startPick = narrow.matches ? 'compact' : 'all';
const compactLimit = 3;
/** Above this many channels each one gets its own panel on a shared scale, so no line hides another. */
const overlayLimit = 4;
const readingWindow = 5;
let picked;
let stacked = false;
function readPick(value) {
    if (!value)
        return;
    if (value === 'all' || value === 'compact')
        return value;
    return new Set(value === 'none' ? [] : value.split(','));
}
function compactChannels(channels) {
    const ranked = [...channels].sort((a, b) => b.readings.length - a.readings.length);
    const first = ranked.find(({ source }) => sourceKind(source) === 'official') ?? ranked[0];
    return [first, ranked.find(channel => channel !== first)].map(({ source }) => source.id);
}
function visibleChannels(channels) {
    const ids = channels.map(({ source }) => source.id);
    if (ids.length < 2)
        return new Set(ids);
    let choice = picked ?? startPick;
    if (choice instanceof Set) {
        const kept = [...choice].filter(id => ids.includes(id));
        if (kept.length || !choice.size)
            return new Set(kept);
        choice = startPick;
    }
    return new Set(choice === 'all' || ids.length <= compactLimit ? ids : compactChannels(channels));
}
function follow(link, reading) {
    link.setAttribute('href', reading.href);
    if (reading.href.startsWith('#')) {
        link.removeAttribute('target');
        link.removeAttribute('rel');
    }
    else {
        link.setAttribute('target', '_blank');
        link.setAttribute('rel', 'noopener noreferrer');
    }
    link.onclick = reading.open ? event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
            return;
        event.preventDefault();
        reading.open();
    } : null;
}
const searchable = (value) => value.normalize('NFKC').toLowerCase().replaceAll(',', '').replaceAll('臺', '台');
/** Every space-separated term must match, so 「中視 17:05」 finds one channel at one time. */
function listSearch(list, hint) {
    const input = element('input', undefined, 'list-search');
    input.type = 'search';
    input.placeholder = '例如 中視 17:05';
    input.setAttribute('aria-label', `${hint}，可用空格合併條件`);
    const count = element('span');
    count.setAttribute('role', 'status');
    const apply = () => {
        const terms = searchable(input.value).split(/\s+/).filter(Boolean);
        let matches = 0;
        for (const item of list.querySelectorAll(':scope > li')) {
            const text = searchable(item.textContent ?? '');
            item.hidden = !terms.every(term => text.includes(term));
            if (!item.hidden)
                matches++;
        }
        count.textContent = terms.length ? `符合 ${format.format(matches)} 筆` : '';
        list.scrollTop = 0;
    };
    input.addEventListener('input', apply);
    return { input, count, apply };
}
// Every sample at touch size, including overlapping points and channels left out of the overlay.
// Keyboard users reach the list in one tab stop.
function pointList(channels) {
    const readings = channels.flatMap(channel => channel.readings);
    const details = element('details', undefined, 'point-list');
    details.append(element('summary', `逐筆查閱・全部 ${format.format(readings.length)} 筆`));
    details.addEventListener('toggle', () => {
        if (!details.open || details.querySelector('ol'))
            return;
        const list = element('ol');
        for (const reading of readings) {
            const item = element('li');
            const link = element('a', reading.label);
            follow(link, reading);
            item.append(link);
            list.append(item);
        }
        const { input, count } = listSearch(list, '查找頻道、時間或票數');
        details.append(input, count, list);
    });
    return details;
}
function actionButton(label, act) {
    const button = element('button', label);
    button.type = 'button';
    button.addEventListener('click', () => act(button));
    return button;
}
function drawMark(shape, cx, cy, r, attributes) {
    if (shape === 'circle')
        return svg('circle', { cx, cy, r, ...attributes });
    const s = shape === 'square' ? r * .9 : r * 1.25;
    const d = shape === 'square' ? `M${cx - s} ${cy - s}h${2 * s}v${2 * s}h${-2 * s}z`
        : shape === 'diamond' ? `M${cx} ${cy - s}L${cx + s} ${cy}L${cx} ${cy + s}L${cx - s} ${cy}z`
            : `M${cx} ${cy - s}L${cx + s} ${cy + s * .8}H${cx - s}z`;
    return svg('path', { d, ...attributes });
}
function swatch({ color, shape }) {
    const mark = svg('svg', { viewBox: '0 0 28 14', class: 'channel-swatch', 'aria-hidden': 'true' });
    mark.append(svg('line', { x1: 0, x2: 28, y1: 7, y2: 7, stroke: color, 'stroke-width': 2.5 }), drawMark(shape, 14, 7, 4.6, { fill: color }));
    return mark;
}
/** The sample nearest the shared minute: its value, its own clock and the difference that clock can support. */
function showReading(link, reading) {
    const near = Math.abs(Math.floor(reading.second / 60) - activeCadenceMinute) <= readingWindow;
    const drift = clockDrift(reading.clock, activeCadenceMinute);
    const action = reading.open ? '查證' : reading.href.startsWith('#') ? '核對 ↓' : '原片 ↗';
    follow(link, reading);
    const main = element('span', undefined, 'reading-main');
    main.append(element('strong', near ? reading.value : '—'), element('small', action));
    const when = element('span', undefined, 'reading-when');
    when.append(element('small', near ? reading.clock : `最近 ${reading.clock}`), element('small', drift));
    link.replaceChildren(main, when);
    link.setAttribute('aria-label', (near ? '' : `${minuteLabel(activeCadenceMinute)} 前後五分鐘沒有讀值，最近一筆：`) +
        [reading.label, drift, action].join('・'));
}
/** One chart, its readings at the shared minute, and the evidence panel both of them open. */
function readingBoard(ids) {
    const chart = byId(ids.chart), tools = byId(ids.tools), key = byId(ids.key), summary = byId(ids.count), proof = byId(ids.proof);
    const options = byId(ids.options);
    const rows = new Map();
    let channels = [];
    let plot;
    let opener = null;
    let howToRead = '';
    const sides = [element('select'), element('select')];
    const pair = element('div', undefined, 'board-pair');
    for (const [index, select] of sides.entries()) {
        const side = element('label', index ? '與' : '比較');
        select.setAttribute('aria-label', index ? '比較的第二個來源' : '比較的第一個來源');
        select.addEventListener('change', () => pick(new Set(sides.map(({ value }) => value).filter(Boolean)), select));
        side.append(select);
        pair.append(side);
    }
    const all = actionButton('全部', button => pick('all', button));
    pair.append(all);
    const restore = actionButton('恢復所有來源', () => {
        sourceSelect.value = '';
        sourceSelect.dispatchEvent(new Event('change'));
        (pair.hidden ? sourceSelect : sides[0]).focus({ preventScroll: true });
    });
    const time = element('select');
    for (let minute = cadenceStart; minute < cadenceEnd; minute += 5)
        time.add(new Option(minuteLabel(minute), String(minute)));
    time.addEventListener('change', () => setMinute(Number(time.value), time));
    const label = element('label', '時刻');
    label.append(time);
    const shots = jumpLink('截圖 →', 'cadence');
    shots.setAttribute('aria-label', '此時段截圖 →');
    const clock = element('div', undefined, 'reading-clock');
    const earlier = actionButton('−5 分', button => setMinute(activeCadenceMinute - 5, button));
    const later = actionButton('＋5 分', button => setMinute(activeCadenceMinute + 5, button));
    earlier.setAttribute('aria-label', '前 5 分');
    later.setAttribute('aria-label', '後 5 分');
    const nearest = actionButton('', () => {
        setMinute(Number(nearest.value), time);
        time.focus({ preventScroll: true });
    });
    nearest.className = 'reading-nearest';
    clock.append(label, earlier, later, shots, nearest);
    tools.append(pair, restore, clock);
    const compact = actionButton('精簡 2 台', button => pick('compact', button));
    const layout = actionButton('', button => {
        stacked = !stacked;
        pick(picked ?? startPick, button);
    });
    const presets = element('div', undefined, 'reading-presets');
    presets.setAttribute('role', 'group');
    presets.setAttribute('aria-label', '顯示頻道');
    presets.append(element('span', '顯示'), compact, actionButton('清空', button => pick(new Set(), button)), layout);
    const caption = element('p', undefined, 'reading-caption');
    const list = element('ul', undefined, 'readings');
    list.setAttribute('aria-label', '各台讀值與選台');
    byId(ids.panel).append(presets, caption, list);
    const empty = element('p', '目前沒有顯示頻道。選擇來源、勾選下方頻道，或按「全部」恢復。', 'stack-empty');
    empty.setAttribute('role', 'status');
    function syncPair(visible) {
        const shown = [...visible];
        const few = shown.length <= 2;
        for (const [index, select] of sides.entries()) {
            select.options[0].text = few ? '選擇來源' : index ? '選第二台' : '選第一台';
            select.value = few ? shown[index] ?? '' : '';
            for (const option of select.querySelectorAll('option[data-channel]')) {
                option.disabled = few && option.value === shown[1 - index];
            }
        }
    }
    function syncKey(visible) {
        const split = visible.size > overlayLimit && !stacked;
        const values = visible.size <= overlayLimit;
        key.className = `legend${values ? ' key-values' : ''}`;
        if (split)
            return key.replaceChildren(element('p', `每格一台，兩軸相同，灰點是其他台。數字取最接近 ${minuteLabel(activeCadenceMinute)} 的讀值，旁註取樣早晚。「—」表示前後五分鐘沒有可用讀值。${howToRead}`));
        // Keep the value under its picker, even if the selection reverses catalogue order.
        const selected = visible.size <= 2
            ? [...visible].map(id => channels.find(channel => channel.source.id === id))
            : channels.filter(({ source }) => visible.has(source.id));
        key.replaceChildren(...selected.map(channel => {
            const item = element('span');
            const name = element('b');
            name.append(swatch(channel), channel.source.name);
            item.append(name);
            if (values) {
                const link = element('a', undefined, 'reading-value');
                showReading(link, nearestReading(channel.readings, activeCadenceMinute));
                item.append(link);
            }
            return item;
        }));
        if (howToRead && visible.size)
            key.append(element('p', howToRead, 'how-to-read'));
        if (visible.size === 1 && channels.length > 1)
            key.append(element('p', '再選一個來源，就能並排比較。'));
    }
    function sync() {
        for (const link of document.querySelectorAll(`a[href="#${ids.options}"]`))
            link.hidden = !channels.length;
        if (!channels.length)
            return;
        const visible = visibleChannels(channels);
        time.value = String(activeCadenceMinute);
        summary.textContent = `${minuteLabel(activeCadenceMinute)} 各台讀值與選台・顯示 ${visible.size} / ${channels.length} 台`;
        all.textContent = `全部 ${channels.length} 台`;
        all.setAttribute('aria-pressed', String(visible.size === channels.length));
        presets.hidden = pair.hidden = channels.length < 2;
        restore.hidden = !activeSource;
        compact.hidden = channels.length <= compactLimit;
        layout.hidden = visible.size <= overlayLimit;
        layout.textContent = stacked ? '改為每台一格' : '疊在同一張';
        shots.hidden = year !== 2022 || !cadenceData;
        syncPair(visible);
        syncKey(visible);
        for (const { source, readings } of channels) {
            const { toggle, evidence } = rows.get(source.id);
            toggle.setAttribute('aria-pressed', String(visible.has(source.id)));
            showReading(evidence, nearestReading(readings, activeCadenceMinute));
        }
        const near = channels.filter(({ source }) => visible.has(source.id)).map(({ readings }) => nearestReading(readings, activeCadenceMinute));
        const gap = (reading) => Math.abs(Math.floor(reading.second / 60) - activeCadenceMinute);
        nearest.hidden = !near.length || near.some(reading => gap(reading) <= readingWindow);
        if (!nearest.hidden) {
            const minute = slotOf(near.reduce((best, reading) => gap(reading) < gap(best) ? reading : best).second);
            nearest.value = String(minute);
            nearest.textContent = `這個時刻沒有讀值，改看最近的 ${minuteLabel(minute)}`;
        }
        empty.hidden = visible.size > 0;
        chart.querySelector(':scope > svg')?.replaceWith(plot(visible));
    }
    function update(next, sources, text, draw, reading = '') {
        channels = next;
        howToRead = reading;
        plot = draw;
        rows.clear();
        for (const root of [chart, key, list, proof])
            root.replaceChildren();
        proof.hidden = true;
        options.hidden = tools.hidden = !next.length;
        if (!next.length) {
            // A source without readings must still offer the way back to every source.
            tools.hidden = !activeSource;
            restore.hidden = !activeSource;
            pair.hidden = clock.hidden = true;
            return sync();
        }
        clock.hidden = false;
        caption.replaceChildren(...text, '取最接近所選分鐘的原始取樣，不內插。前後各含五個完整分鐘，超出範圍標「—」。早晚從該分鐘的第 0 秒算起，原始時間只記到分時以分計。');
        const missing = sources.filter(source => !next.some(channel => channel.source.id === source.id));
        for (const select of sides) {
            const blank = new Option('選擇來源', '');
            blank.disabled = true;
            select.replaceChildren(blank, ...next.map(({ source }) => {
                const option = new Option(source.name, source.id);
                option.dataset.channel = '';
                return option;
            }));
            if (missing.length) {
                const group = element('optgroup');
                group.label = '尚無可比較的讀值';
                group.disabled = true;
                group.append(...missing.map(source => new Option(source.name, source.id)));
                select.append(group);
            }
        }
        for (const channel of next) {
            const { source } = channel;
            const row = element('li', undefined, 'stack-channel');
            const toggle = actionButton('', button => {
                const visible = visibleChannels(channels);
                if (!visible.delete(source.id))
                    visible.add(source.id);
                // Keep picks that only the other chart can show.
                if (picked instanceof Set)
                    for (const id of picked)
                        if (!rows.has(id))
                            visible.add(id);
                pick(visible, button);
            });
            toggle.className = 'stack-toggle';
            toggle.dataset.source = source.id;
            toggle.disabled = next.length < 2;
            toggle.setAttribute('aria-label', `在圖上顯示${source.name}`);
            if (channelLogoIds.has(source.id)) {
                const logo = element('img');
                logo.src = `./logos/${source.id}.png`;
                logo.alt = '';
                toggle.append(logo);
            }
            toggle.append(swatch(channel), element('span', source.name));
            const evidence = element('a', undefined, 'reading-value');
            row.append(toggle, evidence);
            const url = sourceLink(source);
            if (url) {
                const replay = external(url, '回放 ↗');
                replay.setAttribute('aria-label', `${source.name}回放 ↗`);
                row.append(replay);
            }
            rows.set(source.id, { toggle, evidence });
            list.append(row);
        }
        chart.append(svg('svg'), empty, pointList(next));
        sync();
    }
    /** Show one sample, then step to its neighbours or return to whatever opened it. */
    function show(source, readings, reading, head, rest) {
        if (!proof.contains(document.activeElement))
            opener = document.activeElement;
        const steps = element('div', undefined, 'proof-steps');
        for (const [direction, text] of [[-1, '前一筆'], [1, '後一筆']]) {
            let index = readings.indexOf(reading) + direction;
            while (readings[index] && !readings[index].open)
                index += direction;
            const target = readings[index];
            const button = actionButton(target ? `${text} ${target.clock}` : `沒有${text}`, () => {
                target.open();
                proof.querySelector(`[data-step="${direction}"]:enabled`)?.focus({ preventScroll: true });
            });
            button.dataset.step = String(direction);
            button.disabled = !target;
            steps.append(button);
        }
        steps.append(actionButton('收合證據，返回', () => {
            const visibleOpener = opener instanceof HTMLAnchorElement && opener.getClientRects().length ? opener : undefined;
            proof.hidden = true;
            if (!visibleOpener)
                options.open = true;
            const target = visibleOpener ?? rows.get(source.id)?.evidence;
            target?.focus({ preventScroll: true });
            target?.scrollIntoView({ block: 'nearest' });
        }));
        proof.replaceChildren(...head, steps, ...rest);
        proof.dataset.source = source.id;
        proof.hidden = false;
        proof.focus({ preventScroll: true });
        proof.scrollIntoView({ block: 'nearest' });
    }
    return { sync, update, show, options };
}
const stackBoard = readingBoard({ chart: 'plate', tools: 'stack-tools', key: 'stack-key', options: 'stack-options', count: 'stack-count', panel: 'stack-legend', proof: 'stack-proof' });
const curveBoard = readingBoard({ chart: 'chart', tools: 'curve-tools', key: 'legend', options: 'curve-options', count: 'curve-count', panel: 'curve-readings', proof: 'chart-proof' });
// Only redraw SVG geometry on rotation. Keep focus, open lists and players intact.
narrow.addEventListener('change', () => {
    for (const board of [stackBoard, curveBoard])
        board.sync();
});
/** Safari has no scroll anchoring: keep the used control in place when content above it changes height. */
function keepPlace(control, change) {
    const top = control.getBoundingClientRect().top;
    change();
    if (!CSS.supports('overflow-anchor', 'auto'))
        scrollBy(0, control.getBoundingClientRect().top - top);
}
function pick(next, control) {
    picked = next;
    keepPlace(control, () => {
        for (const board of [stackBoard, curveBoard])
            board.sync();
    });
    persistUrl();
}
/** The five-minute step that holds a sample, within the hours the time menu offers. */
function slotOf(second) {
    return Math.min(cadenceEnd - 5, Math.max(cadenceStart, Math.floor(second / 300) * 5));
}
/** Start where there is something to read. A minute the reader or a link asked for is left alone. */
function settleMinute() {
    if (minuteChosen)
        return;
    const spans = [stackTally, curveTally].filter(item => item !== undefined);
    const first = Math.min(...spans.map(({ first }) => first)), last = Math.max(...spans.map(({ last }) => last));
    const minute = spans.length ? slotOf(Math.min(last, Math.max(first, defaultMinute * 60))) : defaultMinute;
    if (minute === activeCadenceMinute)
        return;
    activeCadenceMinute = minute;
    renderCadence(year, view.district, view.sources);
    for (const board of [stackBoard, curveBoard])
        board.sync();
}
/** Readings and screenshots share one minute, so a number and its frames never drift apart. */
function setMinute(minute, control) {
    minuteChosen = true;
    activeCadenceMinute = Math.min(cadenceEnd - 5, Math.max(cadenceStart, minute));
    keepPlace(control, () => {
        renderCadence(year, view.district, view.sources);
        for (const board of [stackBoard, curveBoard])
            board.sync();
        showMinute();
    });
    persistUrl();
}
/** The archived frame when there is one, the original video, and a player at that second. */
function proofOf(source, href, alt) {
    const rest = [];
    const screenshot = frameScreenshot(href, frameImages);
    if (screenshot) {
        const image = element('img');
        image.src = screenshot;
        image.alt = alt;
        const anchor = external(screenshot, '');
        anchor.append(image);
        rest.push(anchor);
    }
    const link = new URL(href);
    const video = link.hostname === 'www.youtube.com' && link.searchParams.has('v');
    if (!screenshot)
        rest.push(element('p', video ? '這筆取樣沒有存檔截圖，可回原影片核對。' : '這筆取樣沒有存檔截圖，也沒有對應影片。', 'caption'));
    rest.push(external(href, video ? '回到原影片 ↗' : '來源網站 ↗'));
    const videoId = link.searchParams.get('v') ?? '';
    const time = link.searchParams.get('t')?.match(/^(\d+)s$/)?.[1];
    if (link.hostname === 'www.youtube.com' && /^[\w-]{11}$/.test(videoId) && time !== undefined) {
        rest.push(showPlayer({ ...source, videoId }, Number(time)));
    }
    return rest;
}
function previewStack(point, source, readings, reading) {
    const clock = chartClock[point.clockBasis];
    const title = element('strong', `${source.name}・${point.clock}・${clock}`);
    const summary = element('p', `共同候選人小計 ${format.format(point.total)} 票・${reviewName(point.review)}`);
    const candidates = element('ul', undefined, 'stack-candidates');
    for (const { name, votes } of point.bands) {
        const percent = point.total ? `（${shareFormat.format(votes / point.total)}）` : '';
        candidates.append(element('li', `${name} ${format.format(votes)} 票${percent}`, name === activeCandidate ? 'current-candidate' : undefined));
    }
    stackBoard.show(source, readings, reading, [title, summary, candidates], proofOf(source, point.href, `${source.name} ${point.clock} 的票數畫面`));
}
function axisVotes(number, value) {
    return Math.abs(value) >= 10_000 && value % 1000 === 0 ? `${number.format(value / 10_000)} 萬` : number.format(value);
}
/** A few channels share one plot. More than that, each gets a panel with the same scales and the others as grey context. */
function plotPanels(panels, { first, last, lower, upper, step, format, label }) {
    const phone = narrow.matches;
    const split = panels.length > overlayLimit && !stacked;
    const columns = split ? phone ? 2 : 4 : 1;
    const width = phone ? 380 : 960;
    const left = 62, right = split ? 8 : 24, gap = 14, head = split ? 44 : 24, foot = split ? 24 : 32;
    const plotHeight = split ? phone ? 72 : 88 : 244;
    const cellWidth = (width - left - right - gap * (columns - 1)) / columns;
    const cellHeight = head + plotHeight + foot;
    const board = svg('svg', { viewBox: `0 0 ${width} ${Math.max(1, Math.ceil((split ? panels.length : 1) / columns)) * cellHeight}`, role: 'group', 'aria-label': label });
    const every = step * (split ? Math.ceil((upper - lower) / step / 3) : 1);
    for (const [index, members] of (split ? panels.map(panel => [panel]) : [panels]).entries()) {
        const column = index % columns;
        const start = left + column * (cellWidth + gap), end = start + cellWidth;
        const top = Math.floor(index / columns) * cellHeight + head, bottom = top + plotHeight;
        const x = (second) => last === first ? (start + end) / 2 : start + (second - first) / (last - first) * cellWidth;
        const y = (value) => bottom - (value - lower) / (upper - lower) * plotHeight;
        for (let value = lower; value <= upper + step / 1000; value += every) {
            board.append(svg('line', { x1: start, x2: end, y1: y(value), y2: y(value), class: value === 0 ? 'zero' : 'grid' }));
            if (!column)
                board.append(svg('text', { x: start - 8, y: y(value) + 4, 'text-anchor': 'end' }, format(value)));
        }
        if (lower < 0)
            board.append(svg('line', { x1: start, x2: end, y1: y(0), y2: y(0), class: 'zero' }));
        if (!split || index + columns >= panels.length)
            for (const second of timeTicks(first, last, split ? 3 : phone ? 4 : 7)) {
                board.append(svg('text', { x: x(second), y: bottom + 18, 'text-anchor': 'middle' }, minuteLabel(second / 60)));
            }
        if (split) {
            const { color, shape, source } = members[0].channel;
            board.append(drawMark(shape, start + 6, top - 30, 4.6, { fill: color }), svg('text', { x: start + 16, y: top - 25, class: 'panel-name' }, source.name));
            const reading = nearestReading(members[0].channel.readings, activeCadenceMinute);
            const near = Math.abs(Math.floor(reading.second / 60) - activeCadenceMinute) <= readingWindow;
            board.append(svg('text', { x: start + 16, y: top - 9, class: 'panel-value' }, near ? `${reading.value.replace(' 票', '')}・${clockDrift(reading.clock, activeCadenceMinute)}` : '—'));
            // Show only observations in the background, without connecting gaps between them.
            for (const { trace, channel } of panels) {
                if (channel === members[0].channel)
                    continue;
                const d = trace.map(([second, value]) => `M${x(second).toFixed(1)} ${y(value).toFixed(1)}h0`).join('');
                board.append(svg('path', { d, class: 'ghost' }));
            }
        }
        board.append(timeCursor(x, first, last, top, bottom, !split));
        const lines = svg('g'), points = svg('g');
        for (const { paint } of members)
            paint(lines, points, { x, y }, split, split || members.length <= 2);
        board.append(lines, points);
        if (!split && members.length && members.length <= 2) {
            // Name the lines where they end, on the channel that runs longest.
            const longest = members.reduce((best, item) => (item.trace.at(-1)?.[0] ?? 0) > (best.trace.at(-1)?.[0] ?? 0) ? item : best);
            let above = -Infinity;
            for (const [second, value, name] of (longest.ends?.() ?? []).reverse()) {
                // Two lines close together: leave the lower name to the caption rather than place it on the other line.
                const at = y(value) - 9;
                if (at < above + 24)
                    continue;
                above = at;
                board.append(svg('text', { x: Math.min(x(second) + 4, end), y: at, class: 'line-name', 'text-anchor': 'end' }, name));
            }
        }
    }
    return board;
}
/** One sample on a plot: a pointer target larger than its mark. Keyboard users reach the same samples in the lists. */
function pointLink(reading, cx, cy, small) {
    const link = svg('a', { tabindex: -1, 'aria-label': reading.label });
    follow(link, reading);
    link.append(svg('title', {}, reading.label), svg('circle', { cx, cy, r: small ? 6 : 9, fill: 'transparent' }));
    return link;
}
function timeCursor(x, first, last, top, bottom, labelled) {
    const mark = svg('g', { 'aria-hidden': 'true' });
    const second = activeCadenceMinute * 60;
    if (second < first || second > last)
        return mark;
    const cx = x(second);
    mark.append(svg('line', { x1: cx, x2: cx, y1: top - 5, y2: bottom, class: 'time-cursor' }));
    if (labelled)
        mark.append(svg('text', { x: cx, y: top - 8, class: 'time-label', 'text-anchor': cx - x(first) < 30 ? 'start' : x(last) - cx < 30 ? 'end' : 'middle' }, minuteLabel(activeCadenceMinute)));
    return mark;
}
function timeTicks(first, last, limit) {
    const tick = ([5, 10, 15, 20, 30, 60, 120, 240].find(minutes => minutes * 60 * limit >= last - first) ?? 240) * 60;
    const ticks = [];
    for (let second = Math.ceil(first / tick) * tick; second <= last; second += tick)
        ticks.push(second);
    return ticks.length ? ticks : [first];
}
let stackTally, curveTally;
let stackCandidates = [];
function tally(channels) {
    const times = channels.flatMap(({ readings }) => readings.map(({ second }) => second));
    if (times.length)
        return { count: times.length, channels: channels.length, first: Math.min(...times), last: Math.max(...times) };
}
function spanLabel({ first, last }) {
    const [start, end] = [first, last].map(second => minuteLabel(Math.floor(second / 60)));
    return start === end ? start : `${start}–${end}`;
}
function districtDate(district) {
    return district?.replay?.date ?? (/^\d{4}-\d{2}-\d{2}/.exec(district?.id ?? '')?.[0] ?? '');
}
function drawStacks(district, sources, candidate) {
    const note = byId('stack-note');
    const metric = stackMetric.value === 'share' ? 'share' : 'votes';
    byId('plate-date').textContent = districtDate(district);
    const replaySources = district?.replay?.sources ?? [];
    const original = replaySources.map(source => channelStacks(district, source, 'votes')).filter(groups => groups.length);
    const fixed = original.length ? compareChannelStacks(original, 'votes').candidates : undefined;
    const replayOrder = new Map(replaySources.map((source, index) => [source.id, index]));
    const ordered = [...sources].sort((a, b) => (replayOrder.get(a.id) ?? Infinity) - (replayOrder.get(b.id) ?? Infinity));
    const recorded = ordered.map(source => ({ source, groups: channelStacks(district, source, 'votes') }))
        .filter(({ groups }) => groups.length);
    const { matches, candidates } = compareChannelStacks(recorded.map(({ groups }) => groups), metric, fixed?.length ? fixed : undefined);
    const catalog = recorded.map(({ source }, index) => ({
        source, groups: matches[index], ...channelStyle(source, index, 'dark'),
    })).filter(({ groups }) => groups.length);
    const observed = matches.flat(2);
    const scope = candidates.length ? `共同候選人 ${candidates.join('、')}。` : '';
    note.textContent = `${scope}各頻道按自己的畫面鐘出點，資料點可回查截圖，空心點的畫面鐘由 OCR 讀取。` +
        (metric === 'share' ? ' 比例以共同候選人小計為分母。' : '');
    note.textContent += ' 虛線只連接前後兩筆可比較的取樣，不代表中間讀值。';
    const shown = candidates.includes(candidate) ? candidate : metric === 'share' ? candidates[0] : undefined;
    const valueOf = (point) => {
        // The number has to be one of the drawn lines: the total, or the chosen share.
        const votes = point.bands.find(({ name }) => name === shown)?.votes;
        if (metric === 'votes' || votes === undefined)
            return `${format.format(point.total)} 票`;
        return point.total ? shareFormat.format(votes / point.total) : '—';
    };
    const labelOf = (point, source) => {
        const votes = point.bands.map(({ name, votes }) => `${name} ${format.format(votes)} 票`).join('、');
        return `${source.name}・${point.clock}・${chartClock[point.clockBasis]}・共同候選人小計 ${format.format(point.total)} 票・${votes}`;
    };
    const byPoint = new Map();
    const channels = catalog.map(({ source, groups, color, shape }) => {
        const readings = [];
        for (const point of groups.flat()) {
            const reading = {
                second: point.second, clock: point.clock, value: valueOf(point), label: labelOf(point, source), href: point.href,
                open: () => previewStack(point, source, readings, reading),
            };
            readings.push(reading);
            byPoint.set(point, reading);
        }
        return { source, color, shape, readings };
    });
    stackTally = tally(channels);
    stackCandidates = candidates;
    byId('stack-context').textContent = !district ? '' : [district.name,
        ...(stackTally ? [spanLabel(stackTally), `${stackTally.channels} 台 ${format.format(stackTally.count)} 筆`] : [])].join('・');
    const caption = [];
    const listed = metric === 'share' && shown ? `${shown}的得票比例` : '共同候選人合計';
    if (metric === 'share' && candidate && shown === candidate)
        caption.push(`讀值列 ${listed}。`);
    else {
        caption.push(`${candidate && !candidates.includes(candidate) ? `${candidate}不在各台共同候選人之列，` : ''}讀值列${listed}。`);
        if (candidate) {
            const link = element('a', `查 ${candidate} 的各台讀值 ↑`);
            link.href = '#curve';
            link.addEventListener('click', () => { curveBoard.options.open = true; });
            caption.push(link, ' ');
        }
    }
    const panels = channels.map((channel, index) => {
        const { groups } = catalog[index];
        const { source, color, shape } = channel;
        return {
            channel,
            trace: groups.flat().sort((a, b) => a.second - b.second).map(point => [point.second, point.bands.at(-1).upper]),
            ends: () => {
                const last = groups.flat().reduce((best, point) => point.second > best.second ? point : best);
                return last.bands.map(({ name, upper }, index) => [last.second, upper, index === last.bands.length - 1 && index ? '合計' : index ? `＋${name}` : name]);
            },
            paint: (lines, points, { x, y }, small, fill) => {
                for (const bridge of channelBridges(groups, metric).filter(item => !item.common)) {
                    const line = svg('line', {
                        x1: x(bridge.from.second), y1: y(bridge.start), x2: x(bridge.to.second), y2: y(bridge.end),
                        stroke: color, 'stroke-width': bridge.edge ? 2 : 1, 'stroke-dasharray': small ? '3 2' : '6 4',
                        'stroke-opacity': bridge.edge ? .82 : .5, class: 'stack-bridge', 'data-source': source.id,
                    });
                    line.append(svg('title', {}, `${source.name}・${bridge.from.clock}–${bridge.to.clock}・兩筆取樣之間的連線`));
                    lines.append(line);
                }
                for (const group of groups) {
                    if (group.length > 1)
                        for (const [index] of group[0].bands.entries()) {
                            const high = group.map(point => `${x(point.second)},${y(point.bands[index].upper)}`);
                            const low = group.map(point => `${x(point.second)},${y(point.bands[index].lower)}`).reverse();
                            const edge = index === group[0].bands.length - 1;
                            if (fill)
                                lines.append(svg('polygon', { points: [...high, ...low].join(' '), fill: color, opacity: .06 + (index % 3) * .05 }));
                            lines.append(svg('polyline', { points: high.join(' '), fill: 'none', stroke: color,
                                'stroke-width': edge ? 2.4 : 1.2, 'stroke-opacity': edge ? 1 : .65 }));
                        }
                    for (const point of group) {
                        const cx = x(point.second);
                        const item = pointLink(byPoint.get(point), cx, y(point.bands.at(-1).upper), small);
                        for (const [index, band] of point.bands.entries()) {
                            const edge = index === point.bands.length - 1;
                            const marker = drawMark(shape, cx, y(band.upper), (edge ? 4.3 : 2.1) * (small ? .6 : 1), { class: 'mark',
                                fill: edge && point.clockBasis === 'ocr' ? '#171d29' : color, stroke: color, 'stroke-width': small ? 1 : 1.5 });
                            marker.append(svg('title', {}, `${source.name}・${point.clock}・${band.name} ${format.format(band.votes)} 票${point.total ? `（${shareFormat.format(band.votes / point.total)}）` : ''}`));
                            item.append(marker);
                        }
                        points.append(item);
                    }
                }
            },
        };
    });
    stackBoard.update(channels, sources, caption, visible => {
        const times = observed.map(point => point.second);
        const first = Math.floor(Math.min(...times) / 300) * 300;
        const last = Math.max(first + 300, Math.ceil(Math.max(...times) / 300) * 300);
        const { upper, step } = metric === 'share' ? { upper: 1, step: .25 } : scaleFor(observed.map(point => point.total));
        return plotPanels(panels.filter(({ channel }) => visible.has(channel.source.id)), {
            first, last, lower: 0, upper, step, label: '各頻道候選人堆疊折線圖',
            format: value => metric === 'share' ? shareFormat.format(value) : axisVotes(format, value),
        });
    }, candidates.length > 1 ? `讀值列${listed}。線由下往上疊加${candidates.join('、')}，粗線是合計。` : '');
    if (!catalog.length) {
        const empty = element('p', !recorded.length ? year === 2026 ? '此選區與來源尚無開票票數。' : '此選區與來源尚無已複核的開票票數。'
            : metric === 'share' && candidates.length ? '共同候選人尚無可計算比例的票數。'
                : '所選頻道尚無可比較的共同候選人畫面。', 'stack-empty');
        empty.setAttribute('role', 'status');
        byId('plate').append(empty);
    }
}
function showPlayer(source, offset) {
    const details = element('details', undefined, 'player');
    details.append(element('summary', '在此播放這一格'));
    details.addEventListener('toggle', () => {
        if (!details.open || details.querySelector('iframe'))
            return;
        const frame = element('iframe');
        const url = new URL(`https://www.youtube-nocookie.com/embed/${source.videoId}`);
        url.searchParams.set('start', String(offset));
        frame.src = url.href;
        frame.title = `${source.name}回放 ${offsetLabel(offset)}`;
        frame.referrerPolicy = 'strict-origin-when-cross-origin';
        frame.allowFullscreen = true;
        details.append(frame, element('p', '若播放受限，可用上方連結開啟原始回放。', 'caption'));
    });
    return details;
}
function auditLabel(frame) {
    return frame.basis === 'human' ? '人工目視複核' : frame.basis === 'model' ? '模型目視複核' : 'OCR 候補・待複核';
}
function auditClock(frame) {
    if (frame.screenClock)
        return `畫面鐘 ${frame.screenClock}（${frame.screenClockBasis === 'reviewed' ? '已複核' : 'OCR'}）`;
    return frame.estimatedTime ? `平台推算 ${frame.estimatedTime}` : '畫面時間未定位';
}
function sourceCard(source, replay, candidate, auditFrame) {
    const card = element('article', undefined, 'source-card');
    card.id = `origin-${source.id}`;
    card.tabIndex = -1;
    const title = element('div', undefined, 'source-title');
    const availability = sourceAvailability(source);
    title.append(element('h4', '來源與最近畫面'), element('span', availabilityNames[availability], `source-state ${availability}`));
    card.append(title);
    const kind = sourceKind(source);
    card.append(element('p', kind === undefined ? '來源類型待確認' : kinds[kind], 'checked'));
    if (source.checkedAt)
        card.append(element('p', `可用狀態確認於 ${capturedLabel(source.checkedAt)}`, 'checked'));
    if (source.note)
        card.append(element('p', source.note, 'source-note'));
    const entries = replay?.observations.filter(entry => entry.source === source.id)
        .sort((a, b) => b.target.localeCompare(a.target)) ?? [];
    const checked = entries[0];
    const readable = entries.find(entry => entry.status === 'observed' && (!candidate || Object.hasOwn(entry.votes, candidate))) ??
        entries.find(entry => entry.status === 'observed');
    const frame = readable ?? entries.find(entry => evidenceLink(source, entry));
    const panel = element('div', undefined, 'source-frame');
    if (frame) {
        const clocks = element('dl', undefined, 'frame-clocks');
        clocks.append(field('畫面時間', frame.screenTime ?? '未顯示'), field('回放定位', frame.offsetSeconds === undefined ? '—' : offsetLabel(frame.offsetSeconds)), field('我方觀測', capturedLabel(frame.capturedAt)));
        panel.append(element('p', readable ? '最近可讀的畫面' : '最近可回查的畫面', 'frame-label'), clocks);
        if (frame.votes) {
            const votes = element('ul', undefined, 'frame-votes');
            for (const [name, count] of Object.entries(frame.votes)) {
                const item = element('li');
                if (name === candidate)
                    item.className = 'current-candidate';
                const label = `${name} ${format.format(count)}`;
                item.append(external(evidenceLink(source, frame, name), label));
                votes.append(item);
            }
            panel.append(votes);
        }
        if (checked && checked !== frame) {
            const update = element('p', `最新取樣紀錄 ${shortTime(checked.target)}・${statusNames[checked.status]} `, 'frame-update');
            const link = evidenceLink(source, checked);
            if (link)
                update.append(external(link, '回查 ↗'));
            panel.append(update);
        }
    }
    else if (auditFrame) {
        panel.append(element('p', auditLabel(auditFrame), 'frame-label'), element('p', auditClock(auditFrame)), external(auditFrame.url, '查看研究取樣畫面 ↗'));
    }
    else {
        panel.append(element('p', checked ? `${shortTime(checked.target)}・${statusNames[checked.status]}` : '所選選區尚無可回查的畫面。', 'frame-label'));
        if (checked?.screenTime || checked?.capturedAt) {
            const clocks = element('dl', undefined, 'frame-clocks');
            clocks.append(field('畫面時間', checked.screenTime ?? '未顯示'), field('我方觀測', capturedLabel(checked.capturedAt)));
            panel.append(clocks);
        }
        if (checked?.note)
            panel.append(element('p', checked.note));
    }
    card.append(panel);
    const links = element('div', undefined, 'source-links');
    const original = sourceLink(source);
    if (original)
        links.append(external(original, '來源原頁 ↗'));
    const proof = frame && evidenceLink(source, frame);
    if (proof)
        links.append(external(proof, frame.evidenceUrl ? '查看當次證據 ↗' : '跳至回放畫面 ↗'));
    if (links.childElementCount)
        card.append(links);
    card.dataset.frame = frame || auditFrame ? '有可回查畫面' : '無可回查畫面';
    if (source.videoId && frame?.offsetSeconds !== undefined)
        card.append(showPlayer(source, frame.offsetSeconds));
    return card;
}
const sourceRows = new Map();
const openSources = new Set();
const sourceToggle = byId('source-toggle');
function syncSourceToggle() {
    sourceToggle.textContent = [...sourceRows.values()].every(({ row }) => row.open) ? '全部收合' : '全部展開';
}
sourceToggle.addEventListener('click', () => {
    const open = [...sourceRows.values()].some(({ row }) => !row.open);
    for (const { row } of sourceRows.values())
        row.open = open;
    syncSourceToggle();
});
/** One row per source holds both its screenshot at the chosen time and its origin, so the catalogue appears once. */
function listSources(sources, replay, candidate, audit) {
    sourceRows.clear();
    const list = byId('sources');
    list.replaceChildren();
    for (const source of sources) {
        const frames = audit?.frames.filter(frame => frame.source === source.id) ?? [];
        const card = sourceCard(source, replay, candidate, frames.filter(frame => frame.basis !== 'ocr-proposal').at(-1) ?? frames[0]);
        const row = element('details', undefined, 'source-row');
        const summary = element('summary');
        const state = element('small', undefined, 'slot-state'), note = element('small');
        summary.append(element('h3', source.name), state, note);
        const shot = element('section', undefined, 'source-shot');
        shot.id = `shot-${source.id}`;
        shot.tabIndex = -1;
        shot.setAttribute('aria-label', `${source.name}所選時段截圖`);
        card.setAttribute('aria-label', `${source.name}來源與最近畫面`);
        const body = element('div', undefined, 'source-body');
        body.append(shot, card);
        if (sources.length > 1)
            body.append(jumpLink('來源清單 ↑', 'cadence'));
        row.append(summary, body);
        row.open = sources.length === 1 || openSources.has(source.id);
        row.addEventListener('toggle', () => {
            if (sourceRows.get(source.id)?.row !== row)
                return;
            // A lone filtered source opens by itself. That is not a choice to remember.
            if (sources.length > 1)
                openSources[row.open ? 'add' : 'delete'](source.id);
            syncSourceToggle();
        });
        sourceRows.set(source.id, { row, state, note, shot, traceable: card.dataset.frame });
        list.append(row);
    }
    if (!sources.length)
        list.append(element('p', '這個年度尚無公開來源。', 'empty'));
    sourceToggle.hidden = sources.length < 2;
    byId('source-count').textContent = sources.length ? `${sources.length} 個來源。展開可看截圖、原片與來源說明。` : '';
    syncSourceToggle();
}
const auditSearch = listSearch(byId('audit-frames'), '查找來源、時間或票數欄');
byId('audit-frames').before(auditSearch.input, auditSearch.count);
function auditBreakdown(frames) {
    const proposed = frames.filter(frame => frame.basis === 'ocr-proposal').length;
    return `已目視複核 ${format.format(frames.length - proposed)} 張、OCR 候補 ${format.format(proposed)} 張，候補不列入圖表`;
}
function listAudit(audit, sources, candidate, sourceId) {
    byId('audit-link').hidden = byId('audit').hidden = audit === undefined;
    if (!audit)
        return;
    const names = new Map(sources.map(source => [source.id, source.name]));
    const frames = audit.frames.filter(frame => !sourceId || frame.source === sourceId);
    const summary = byId('audit-summary');
    summary.textContent = sourceId
        ? frames.length ? `所選來源有 ${frames.length} 筆可回查畫面。` : '所選來源尚無可回查畫面。'
        : audit.sourceCount
            ? `${audit.reviewedSourceCount} 個來源有目視複核，${audit.sourceCount} 個來源出現候補或已複核的票數欄。`
            : '這個選區尚未在研究樣本中辨識到票數欄。';
    if (frames.length)
        summary.textContent += `${auditBreakdown(frames)}。`;
    byId('audit-detail').hidden = frames.length === 0;
    byId('audit-count').textContent = `逐張查閱・${format.format(frames.length)} 張`;
    const list = byId('audit-frames');
    list.replaceChildren();
    for (const frame of frames) {
        const row = element('li');
        const label = element('strong', `${names.get(frame.source) ?? frame.source}・${auditLabel(frame)}`);
        const position = frame.offsetSeconds === undefined ? '跳至回放畫面' : `回放 ${offsetLabel(frame.offsetSeconds)}`;
        row.append(label, external(frame.url, position + ' ↗'));
        const screenshot = frameScreenshot(frame.url, frameImages);
        if (screenshot)
            row.append(external(screenshot, '截圖 ↗'));
        const panel = frame.panel ? `｜票數欄 ${frame.panel}` : '';
        row.append(element('p', `${auditClock(frame)}｜我方擷取 ${capturedLabel(frame.capturedAt)}${panel}`, 'caption'));
        const votes = candidate && frame.votes ? frame.votes[candidate] : undefined;
        if (votes !== undefined)
            row.append(element('p', `${candidate} ${format.format(votes)} 票`));
        list.append(row);
    }
    auditSearch.apply();
}
const cadenceClock = { 'reviewed-clock': '畫面鐘', 'ocr-clock': '畫面鐘（OCR）', estimated: '平台推算', undetermined: '畫面時間待定位' };
function frameCaption(frame, district) {
    const match = districtStatus(frame, district);
    const state = match === 2 ? '所選選區已複核'
        : match === 1 ? '所選選區候補・待複核' : '這張畫面未確認所選選區';
    return `${frame.time ? frame.time + '・' : ''}${cadenceClock[frame.basis]}・回放 ${offsetLabel(frame.offset)}・${state}`;
}
function cadenceMedia(frame, source, district) {
    const url = timestamp({ ...source, videoId: frame.video }, frame.offset);
    const screenshot = frameScreenshot(url, frameImages);
    const figure = element('figure', undefined, 'cadence-frame');
    const description = frameCaption(frame, district);
    if (screenshot) {
        const link = external(screenshot, '');
        const image = element('img');
        image.src = screenshot;
        image.alt = `${source.name} ${description}`;
        image.loading = 'lazy';
        image.addEventListener('error', () => link.replaceWith(element('p', '截圖無法載入，可回到原影片。', 'caption')), { once: true });
        link.append(image);
        figure.append(link);
    }
    else {
        figure.append(element('p', '此截圖未附在這份建置，可回到原影片。', 'caption'));
    }
    const caption = element('figcaption', description);
    caption.append(external(url, '回到影片 ↗'));
    figure.append(caption);
    return figure;
}
function listCadenceFrames(frames, source, district, label) {
    const details = element('details');
    const list = element('ul');
    for (const frame of frames) {
        const item = element('li');
        const video = timestamp({ ...source, videoId: frame.video }, frame.offset);
        const screenshot = frameScreenshot(video, frameImages);
        item.append(external(video, frameCaption(frame, district) + ' ↗'));
        if (screenshot)
            item.append(external(screenshot, '截圖 ↗'));
        list.append(item);
    }
    details.append(element('summary', label), list);
    return details;
}
function slotState(frames, district) {
    if (frames.some(frame => frame.basis !== 'estimated' && districtStatus(frame, district) === 2))
        return { state: 'verified', label: '所選選區已複核', short: '已複核' };
    if (frames.some(frame => districtStatus(frame, district) > 0))
        return { state: 'proposed', label: '所選選區候補', short: '候補' };
    return frames.length ? { state: 'available', label: '有其他或尚未辨識的畫面', short: '其他畫面' }
        : { state: 'missing', label: '未取得可定位畫面', short: '無畫面' };
}
function jumpLink(label, target) {
    const link = element('a', label);
    link.href = `#${target}`;
    return link;
}
function cadenceNavigation(slots, items, district, current, shot) {
    const details = element('details', undefined, 'cadence-navigation');
    details.append(element('summary', '瀏覽全晚時間格'));
    details.addEventListener('toggle', () => {
        if (!details.open || details.querySelector('ul'))
            return;
        const grid = element('ul', undefined, 'cadence-grid');
        for (const time of slots) {
            const { state, label, short } = slotState(items.get(time) ?? [], district);
            const button = element('button', minuteLabel(time), state);
            button.type = 'button';
            button.title = label;
            button.append(element('small', short));
            button.setAttribute('aria-label', `${minuteLabel(time)}・${label}`);
            if (time === current)
                button.setAttribute('aria-current', 'time');
            button.addEventListener('click', () => {
                setMinute(time, shot);
                shot.focus({ preventScroll: true });
            });
            const row = element('li');
            row.append(button);
            grid.append(row);
        }
        details.append(grid);
    });
    return details;
}
function renderCadence(year, district, sources) {
    const status = byId('cadence-status');
    const archive = year === 2022 && cadenceData !== undefined;
    cadenceStep.disabled = cadenceSlot.disabled = !archive;
    if (!archive) {
        cadenceSlot.replaceChildren(new Option('無可用時段', ''));
        status.textContent = year === 2026 ? '本頁尚未收錄 2026 開票截圖。' : '截圖索引暫不可用。';
        for (const { state, note, shot, traceable } of sourceRows.values()) {
            state.textContent = traceable;
            note.textContent = '';
            shot.hidden = true;
        }
        return;
    }
    const step = cadences.find(n => n === Number(cadenceStep.value)) ?? 5;
    const slots = Array.from({ length: (cadenceEnd - cadenceStart) / step }, (_, i) => cadenceStart + i * step);
    const current = Math.floor(activeCadenceMinute / step) * step;
    setOptions(cadenceSlot, slots.map(time => [String(time), `${minuteLabel(time)}–${minuteLabel(time + step)}`]), String(current), '無時段');
    const bySource = groupCadence(cadenceData.frames, district?.id ?? '', step);
    const otherFrames = new Map();
    for (const frame of cadenceData.frames) {
        const minute = minuteOf(frame.time);
        if (minute >= cadenceStart && minute < cadenceEnd)
            continue;
        const items = otherFrames.get(frame.source) ?? [];
        items.push(frame);
        otherFrames.set(frame.source, items);
    }
    status.textContent = `截圖按畫面時間或平台推算分格，每台以 16:00–24:00 的 ${slots.length} 格為分母。時段與各台讀值同步，不隨候選人選項改變。`;
    status.append(' ', jumpLink('各台讀值 →', 'curve-options'));
    for (const source of sources) {
        const districtId = district?.id ?? '';
        const byTime = bySource.get(source.id);
        const slot = byTime?.get(current) ?? [];
        const { state, note, shot: article, traceable } = sourceRows.get(source.id);
        const now = slotState(slot, districtId);
        article.hidden = false;
        article.replaceChildren(element('h4', `${minuteLabel(current)}–${minuteLabel(current + step)} 截圖`));
        state.textContent = `${minuteLabel(current)} ${now.short}`;
        state.dataset.state = now.state;
        const counts = cadenceCoverage(byTime, districtId);
        note.textContent = counts.reviewed ? `全晚複核 ${counts.reviewed}／${slots.length} 格` : traceable;
        if (counts.captured) {
            const text = `有畫面 ${counts.captured}／${slots.length} 格・所選選區有候補或已複核 ${counts.candidates} 格・複核 ${counts.reviewed} 格。`;
            const gap = counts.reviewed ? `最長複核缺口 ${counts.largestGap} 分鐘${counts.largestGap > 30 ? '，超過 30 分鐘' : ''}。` : '全晚沒有可定位的選區複核畫面。';
            article.append(element('p', text + gap, 'caption'));
            if (byTime)
                article.append(cadenceNavigation(slots, byTime, districtId, current, article));
        }
        if (slot.length) {
            article.append(cadenceMedia(slot[0], source, districtId));
            if (slot.length > 1)
                article.append(listCadenceFrames(slot.slice(1), source, districtId, `同格另有 ${slot.length - 1} 張`));
        }
        else {
            const url = sourceLink(source);
            article.append(element('p', counts.captured ? '這個時段沒有可定位截圖。' : '目前沒有可定位到開票當晚的截圖。', 'empty'));
            if (url)
                article.append(external(url, '來源原頁 ↗'));
        }
        const other = otherFrames.get(source.id);
        if (other?.length)
            article.append(listCadenceFrames(other, source, districtId, `未定位或不在觀測時段的畫面 ${other.length} 張`));
    }
}
function labelResearchRow(row) {
    const headings = row.closest('table').tHead.rows[0].cells;
    row.setAttribute('role', 'row');
    for (const cell of row.cells) {
        cell.setAttribute('role', cell.tagName === 'TH' ? 'rowheader' : 'cell');
        cell.dataset.label = headings[cell.cellIndex].textContent ?? '';
        cell.toggleAttribute('data-blank', cell.textContent === '—');
    }
}
function renderOfficial(edition, district, sources, candidate) {
    const links = byId('official-links');
    const status = byId('official-status');
    const detail = byId('official-detail');
    const finalLink = byId('official-final-link');
    const rows = byId('official-votes');
    const reports = byId('official-reports');
    links.replaceChildren();
    rows.replaceChildren();
    reports.replaceChildren();
    if (edition.year === 2026) {
        links.append(external('https://www.cec.gov.tw/', '即時開票查詢 ↗'), external('https://www.youtube.com/channel/UCXOgb4WKV1mBQ9AyV9rQ_oA/streams', '中選會直播 ↗'));
    }
    else {
        const officialStreams = sources.filter(source => sourceKind(source) === 'official');
        for (const source of officialStreams) {
            const url = sourceLink(source);
            if (!url)
                continue;
            links.append(external(url, source.id === 'cec' ? '中選會首長回放 ↗' : `${source.name.replace(/^中選會・/, '')}回放 ↗`));
        }
    }
    const timeline = officialReports(district, sources, candidate);
    const readable = timeline.filter(report => report.votes !== undefined).length;
    byId('official-timeline').hidden = !timeline.length;
    byId('official-candidate').textContent = `${district?.name ?? ''} ${candidate}・中選會開票報票`;
    status.textContent = timeline.length
        ? `${candidate}・${readable} 筆有票數。輪播換頁或待複核的時點保留畫面連結。`
        : edition.year === 2026 ? '本頁尚無本屆報票快照。可由中選會的查詢或直播入口查看。'
            : '本站尚無所選選區的中選會報票取樣。';
    const clockLabels = { screen: '畫面鐘', ocr: '畫面鐘（OCR）', estimated: '平台推算', target: '取樣目標', unknown: '未定位' };
    const firstReading = timeline.find(report => report.votes !== undefined);
    if (firstReading) {
        const jump = element('a', '跳至首筆票數 ↓');
        jump.href = '#first-reading';
        status.append(' ', jump);
    }
    for (const item of timeline) {
        const row = element('tr');
        if (item === firstReading) {
            row.id = 'first-reading';
            row.tabIndex = -1;
        }
        const time = element('th', item.time ?? '—');
        time.scope = 'row';
        time.append(element('small', clockLabels[item.timeBasis]));
        row.append(time);
        const source = row.insertCell();
        source.append(element('span', item.source));
        if (item.url)
            source.append(external(item.url, '回看這一格 ↗'));
        const screenshot = frameScreenshot(item.url, frameImages);
        if (screenshot)
            source.append(external(screenshot, '截圖 ↗'));
        const votes = row.insertCell();
        votes.textContent = item.votes === undefined ? '—' : format.format(item.votes);
        const state = row.insertCell();
        state.textContent = item.status;
        if (item.panel)
            state.append(element('small', item.panel));
        row.toggleAttribute('data-empty', item.votes === undefined);
        reports.append(row);
        labelResearchRow(row);
    }
    countReadable('official-timeline');
    const result = district?.officialResult;
    detail.hidden = !result;
    if (!result)
        return;
    finalLink.href = result.url;
    finalLink.target = '_blank';
    finalLink.rel = 'noopener noreferrer';
    for (const name of district?.candidates ?? []) {
        const row = element('tr');
        const label = element('th', name);
        label.scope = 'row';
        row.append(label, element('td', format.format(result.votes[name])));
        rows.append(row);
    }
}
function scaleFor(values) {
    const min = Math.min(0, ...values);
    const max = Math.max(0, ...values);
    const raw = Math.max(1, (max - min) / 5);
    const magnitude = 10 ** Math.floor(Math.log10(raw));
    const step = ([1, 2, magnitude >= 1000 ? 2.5 : 5, 5, 10].find(value => value * magnitude >= raw) ?? 10) * magnitude;
    return { step, lower: Math.floor(min / step) * step, upper: Math.max(max === min ? step : 0, Math.ceil(max / step) * step) };
}
const chartColors = [
    '#5144a7', '#a33e27', '#08736a', '#805917', '#285c9c', '#a23472', '#3f6624', '#644685',
    '#934716', '#166178', '#9c2d43', '#4e5924', '#7a342d', '#006658', '#634d33', '#3e4f8a',
    '#7d4800', '#922c4f', '#036b91', '#516c32',
];
const chartClock = { screen: '畫面鐘', ocr: '畫面鐘（OCR）', capture: '我方觀測時間' };
const chartReview = { transcript: '回放轉錄', human: '人工目視複核', model: '模型目視複核' };
/** The 2026 readings come straight from recognition. Never present them as transcribed or reviewed. */
function reviewName(review) {
    return year === 2026 && review === 'transcript' ? '畫面辨識・未經人工複核' : chartReview[review];
}
function draw(district, sources, allSources, candidate, changes) {
    const chart = byId('chart');
    const replay = district?.replay;
    chart.className = '';
    chart.removeAttribute('tabindex');
    chart.removeAttribute('aria-label');
    chart.removeAttribute('role');
    byId('curve-title').textContent = changes ? '每五分鐘票數淨變化' : '各來源顯示的累計票數';
    byId('chart-context').textContent = candidate ? `${candidate}・${changes ? '原回放五分鐘取樣' : '開票畫面報票時間（臺灣）'}` : '';
    byId('chart-caption').textContent = '';
    const series = sources.map(source => {
        const groups = changes
            ? (replay ? fiveMinuteChanges(replay, source.id, candidate) : []).map(({ entry, change }) => [{
                    second: seconds(entry.target), count: change, clock: shortTime(entry.target), href: `#${observationId(source.id, entry.target)}`,
                    description: `目標 ${shortTime(entry.target)}・${signed.format(change)} 票・核對前後兩格`, hollow: false, capture: false,
                }])
            : reviewedTallySeries(district, source, candidate).map(group => group.map(point => ({
                second: point.second, count: point.count, clock: point.clock, href: point.href,
                description: `${point.clock}・${chartClock[point.clockBasis]}・${format.format(point.count)} 票・${reviewName(point.review)}`,
                hollow: point.clockBasis === 'ocr', capture: point.clockBasis === 'capture',
            })));
        return { source, groups, ...channelStyle(source, allSources.indexOf(source), 'light') };
    }).filter(({ groups }) => groups.length);
    const points = series.flatMap(({ groups }) => groups.flat());
    if (!points.length) {
        curveTally = undefined;
        curveBoard.update([], sources, [], undefined);
        chart.append(element('p', changes ? '所選候選人與來源沒有連續兩筆可比較的五分鐘取樣。'
            : year === 2026 ? '所選候選人與來源尚無可定位時間的票數。' : '所選候選人與來源尚無可定位時間的已複核票數。', 'empty'));
        return;
    }
    const byPoint = new Map();
    const channels = series.map(({ source, groups, color, shape }) => {
        const readings = [];
        for (const point of groups.flat()) {
            const reading = {
                second: point.second, clock: point.clock, value: `${(changes ? signed : format).format(point.count)} 票`,
                label: `${source.name}・${point.description}`, href: point.href,
            };
            if (!changes)
                reading.open = () => curveBoard.show(source, readings, reading, [element('p', reading.label)], proofOf(source, point.href, reading.label));
            readings.push(reading);
            byPoint.set(point, reading);
        }
        return { source, color, shape, readings };
    });
    curveTally = tally(channels);
    byId('chart-context').textContent += `・${spanLabel(curveTally)}，${curveTally.channels} 台共 ${format.format(curveTally.count)} 筆`;
    chart.className = 'plot-scroll';
    chart.setAttribute('role', 'region');
    chart.setAttribute('aria-label', '取樣圖表');
    chart.tabIndex = 0;
    const panels = channels.map((channel, index) => {
        const { groups } = series[index];
        const { color, shape } = channel;
        return {
            channel,
            trace: groups.flat().sort((a, b) => a.second - b.second).map(point => [point.second, point.count]),
            paint: (lines, marks, { x, y }, small) => {
                const stroke = { stroke: color, 'stroke-width': small ? 1.6 : 2 };
                for (const group of groups) {
                    if (group.length > 1)
                        lines.append(svg('polyline', { points: group.map(point => `${x(point.second)},${y(point.count)}`).join(' '), fill: 'none', ...stroke }));
                    for (const point of group) {
                        const cx = x(point.second), cy = y(point.count);
                        if (changes)
                            lines.append(svg('line', { x1: cx, x2: cx, y1: y(0), y2: cy, ...stroke, opacity: .55 }));
                        const link = pointLink(byPoint.get(point), cx, cy, small);
                        link.append(drawMark(shape, cx, cy, small ? 2.6 : 4.6, { class: 'mark', fill: point.hollow ? 'var(--surface)' : color, stroke: color, 'stroke-width': small ? 1 : 1.6 }));
                        marks.append(link);
                    }
                }
            },
        };
    });
    curveBoard.update(channels, sources, [`讀值列 ${candidate} 的${changes ? '五分鐘淨變化' : '累計顯示票數'}。`], visible => {
        const times = points.map(point => point.second);
        const first = changes ? seconds(replay.start) : Math.floor(Math.min(...times) / 300) * 300;
        const last = changes ? seconds(replay.end) : Math.max(first + 300, Math.ceil(Math.max(...times) / 300) * 300);
        return plotPanels(panels.filter(({ channel }) => visible.has(channel.source.id)), {
            first, last, ...scaleFor(points.map(point => point.count)),
            format: value => axisVotes(changes ? signed : format, value), label: `${candidate}・${byId('curve-title').textContent}`,
        });
    });
    const latest = points.reduce((last, point) => point.second > last.second ? point : last);
    const latestSource = series.find(item => item.groups.some(group => group.includes(latest)));
    chart.querySelector(':scope > svg').after(element('p', `全部來源最晚一筆・${latestSource.source.name}・${latest.description}`, 'latest-reading'));
    byId('chart-caption').textContent = changes
        ? '相鄰的兩次五分鐘取樣相減，保留負值。點資料點可核對前後兩格。'
        : '點選可核對截圖與原片。空心點的畫面鐘由 OCR 讀取。相隔超過五分鐘的點斷線。';
}
function listEvidence(replay, sources, candidate) {
    const body = byId('evidence');
    const empty = byId('evidence-empty');
    const wrap = byId('table-wrap');
    body.replaceChildren();
    const available = sources.filter(source => replay?.sources.some(item => item.id === source.id));
    wrap.hidden = !replay || !available.length;
    empty.hidden = !wrap.hidden;
    if (!replay || !available.length) {
        empty.textContent = '所選選區與來源尚無公開取樣紀錄。';
        byId('evidence-times').hidden = true;
        countReadable('table-wrap');
        return;
    }
    const rows = new Map(replay.observations.map(entry => [observationId(entry.source, entry.target), entry]));
    const deltas = new Map(available.flatMap(source => fiveMinuteChanges(replay, source.id, candidate)
        .map(delta => [observationId(source.id, delta.entry.target), delta])));
    byId('change-column').hidden = replay.intervalSeconds !== 300 || !candidate;
    for (const target of targets(replay))
        for (const source of available) {
            const id = observationId(source.id, target);
            const entry = rows.get(id);
            const row = element('tr');
            row.id = id;
            row.tabIndex = -1;
            row.dataset.time = shortTime(target);
            const time = element('th', shortTime(target));
            time.scope = 'row';
            row.append(time);
            const ref = row.insertCell();
            ref.append(element('strong', source.name));
            const link = entry && evidenceLink(source, entry);
            if (link) {
                ref.append(external(link, entry.evidenceUrl ? '取樣證據 ↗' : `回放 ${offsetLabel(entry.offsetSeconds)} ↗`));
            }
            const screenshot = frameScreenshot(link, frameImages);
            if (screenshot)
                ref.append(external(screenshot, '截圖 ↗'));
            row.insertCell().textContent = entry?.screenTime ?? '—';
            row.insertCell().textContent = entry?.capturedAt === undefined ? '—' : capturedLabel(entry.capturedAt);
            const status = row.insertCell();
            status.append(element('strong', statusNames[entry?.status ?? 'pending']));
            if (entry?.panelLabel)
                status.append(element('small', entry.panelLabel));
            if (entry?.note)
                status.append(element('small', entry.note));
            const votes = row.insertCell();
            if (!entry?.votes)
                votes.textContent = '—';
            else
                for (const [name, count] of Object.entries(entry.votes)) {
                    const item = external(evidenceLink(source, entry, name), `${name} ${format.format(count)}`);
                    if (name === candidate)
                        item.className = 'current-candidate';
                    votes.append(item);
                }
            const deltaCell = row.insertCell();
            deltaCell.hidden = byId('change-column').hidden;
            const delta = deltas.get(id);
            if (!delta)
                deltaCell.textContent = '—';
            else {
                deltaCell.append(element('strong', signed.format(delta.change), delta.change < 0 ? 'negative' : undefined), external(evidenceLink(source, delta.previous, candidate), '前一格 ↗'), external(evidenceLink(source, delta.entry, candidate), '這一格 ↗'));
            }
            row.toggleAttribute('data-empty', !entry?.votes);
            body.append(row);
            labelResearchRow(row);
        }
    const times = targets(replay).map(shortTime);
    const chosen = times.includes(evidenceTime.value) ? evidenceTime.value : '';
    evidenceTime.replaceChildren(new Option(`全部 ${times.length} 個`, ''), ...times.map(time => new Option(time, time)));
    evidenceTime.value = chosen;
    byId('evidence-times').hidden = false;
    filterTime();
}
function setOptions(select, options, selected, placeholder) {
    select.replaceChildren(...options.map(([value, name]) => new Option(name, value)));
    select.disabled = options.length === 0;
    if (!options.length)
        select.add(new Option(placeholder, ''));
    if (options.some(([value]) => value === selected))
        select.value = selected;
}
function sourcesFor(edition, replay) {
    const catalog = new Map((edition.sources ?? []).map(source => [source.id, source]));
    for (const source of replay?.sources ?? [])
        catalog.set(source.id, { ...catalog.get(source.id), ...source });
    return [...catalog.values()];
}
function showMinute() {
    const item = byId('scope-minute');
    item.hidden = !stackTally && !curveTally;
    item.querySelector('dd').textContent = minuteLabel(activeCadenceMinute);
    // Point out the minute used by the charts, so the same reading is easy to find in the samples.
    for (const option of evidenceTime.options)
        option.text = !option.value ? option.text : option.value === minuteLabel(activeCadenceMinute) ? `${option.value}（目前讀值時刻）` : option.value;
}
/** The counts on this page have different populations. State each one's range, unit and use in one place. */
function describeScope(district, sources, replay, candidate) {
    const spans = [stackTally, curveTally].filter(item => item !== undefined);
    const charts = byId('scope-charts'), grid = byId('scope-grid');
    charts.hidden = !spans.length;
    if (spans.length)
        charts.querySelector('dd').textContent = spanLabel({ first: Math.min(...spans.map(({ first }) => first)), last: Math.max(...spans.map(({ last }) => last)) });
    const gridSpan = replay ? `${shortTime(replay.start)}–${shortTime(replay.end)}` : '';
    const gridSources = sources.filter(source => replay?.sources.some(item => item.id === source.id));
    grid.hidden = !replay || !gridSources.length;
    grid.querySelector('dd').textContent = gridSpan;
    showMinute();
    const checked = year === 2026 ? '畫面辨識、未經人工複核' : '已轉錄或複核';
    const rows = [];
    if (stackTally)
        rows.push(['頻道比較圖', 'index-plate', spanLabel(stackTally), `${format.format(stackTally.count)} 筆`,
            `${stackTally.channels} 台${checked}、有畫面鐘，且同時讀到共同候選人（${stackCandidates.join('、')}）的畫面`, '比較各台總量與先後']);
    const changes = metricSelect.value === 'change';
    if (curveTally)
        rows.push([changes ? '五分鐘淨變化圖' : '單一候選人走勢', 'curve', spanLabel(curveTally), `${format.format(curveTally.count)} 筆`,
            changes ? `相鄰兩格都讀到 ${candidate} 的五分鐘取樣` : `${curveTally.channels} 台${checked}、讀到 ${candidate} 的畫面，不要求同時讀到其他人`,
            changes ? '看每五分鐘增減' : '看一位候選人在各台的累計票數']);
    if (replay && gridSources.length) {
        const times = targets(replay).length;
        rows.push(['五分鐘取樣', 'evidence-section', gridSpan, `${format.format(times * gridSources.length)} 格`,
            `${gridSources.length} 個來源 × ${times} 個目標時刻，沒讀到票數的格子也算`, '同一時刻逐格核對，看缺漏與淨變化']);
    }
    const frames = district?.audit?.frames.filter(frame => sources.some(source => source.id === frame.source)) ?? [];
    if (frames.length)
        rows.push(['研究畫面與複核', 'audit', '全晚，含時間未定位', `${format.format(frames.length)} 張`, auditBreakdown(frames), '查辨識與複核依據']);
    if (year === 2022 && cadenceData) {
        const shown = cadenceData.frames.filter(frame => sources.some(source => source.id === frame.source)).length;
        if (shown)
            rows.push(['各來源截圖', 'cadence', `${minuteLabel(cadenceStart)}–${minuteLabel(cadenceEnd)}，另列未定位`, `${format.format(shown)} 張`,
                '所列來源當晚取樣的全部畫面，不限所選選區', '看某時段每台播出什麼']);
    }
    const body = byId('scope-rows');
    body.replaceChildren();
    for (const [label, target, ...cells] of rows) {
        const row = element('tr');
        const name = element('th');
        name.scope = 'row';
        name.append(jumpLink(label, target));
        row.append(name, ...cells.map(text => element('td', text)));
        body.append(row);
        labelResearchRow(row);
    }
    byId('scope-current').textContent = [district?.name, candidate, activeSource ? sources[0]?.name : '所有來源'].filter(Boolean).join('・');
}
function scope(edition, district) {
    byId('scope-title').textContent = district?.name ?? (edition.year === 2022 ? '歷史回放' : '採集進度');
    const date = districtDate(district) || (edition.year === 2026 ? '2026-11-28' : '');
    byId('scope-time').textContent = [date && `${date} 開票`, district?.election].filter(Boolean).join('・');
    const note = byId('edition-note');
    const fallback = edition.year === 2026 && !edition.updatedAt && !edition.sources?.length && edition.phase === 'preparation'
        ? '目前沒有公開的採集進度紀錄。已確認的來源、選區與證據會在這裡列出。' : '';
    note.textContent = [edition.note ?? fallback, edition.updatedAt ? `進度更新於 ${capturedLabel(edition.updatedAt)}（臺灣時間）` : '']
        .filter(Boolean).join(' ');
    note.hidden = !note.textContent;
    // How this year's numbers were read is a condition of use, so it stays in view.
    if (edition.year === 2026)
        byId('data-scope').before(note);
    else
        byId('data-scope').append(note);
    // Without a district the note is all there is to read.
    if (!district)
        byId('data-scope').open = true;
}
async function loadLegacy() {
    const response = await fetch('./replay.json');
    if (!response.ok)
        throw new Error(`Replay HTTP ${response.status}`);
    const replay = await response.json();
    validate(replay);
    return replay;
}
async function loadResearch() {
    const response = await fetch('./research.json');
    if (response.status === 404)
        return;
    if (!response.ok)
        throw new Error(`Research HTTP ${response.status}`);
    return readEditions(await response.json());
}
/** Election-night replay built from the live recognition log (scripts/build-replay-2026.ts); replaces the pre-election 2026 catalogue. */
async function loadLive2026() {
    const response = await fetch('./replay-2026.json', { cache: 'no-store' });
    if (!response.ok)
        return;
    return readEditions(await response.json()).find(edition => edition.year === 2026);
}
async function loadCadence() {
    const response = await fetch('./cadence.json');
    if (!response.ok)
        return;
    const data = await response.json();
    if (data?.version === 1 && Array.isArray(data.frames) && Array.isArray(data.images))
        return data;
}
// The health badge and the alert sit in the page header, outside the pipeline view.
renderMonitor(byId('observation'));
const [legacyResult, researchResult, cadenceResult, liveResult] = await Promise.allSettled([loadLegacy(), loadResearch(), loadCadence(), loadLive2026()]);
const cadenceData = cadenceResult.status === 'fulfilled' ? cadenceResult.value : undefined;
const frameImages = new Set(cadenceData?.images);
const legacy = legacyResult.status === 'fulfilled' ? legacyResult.value : undefined;
const research = researchResult.status === 'fulfilled' ? researchResult.value : undefined;
byId('research-download').hidden = !research;
let live2026 = liveResult.status === 'fulfilled' ? liveResult.value : undefined;
function loadedEditions() {
    return assembleEditions(legacy, [...(research ?? []).filter(edition => !live2026 || edition.year !== 2026), ...(live2026 ? [live2026] : [])]);
}
let editions = loadedEditions();
const initialUrl = new URL(location.href);
const requested2026 = initialUrl.searchParams.get('year') === '2026';
const loadStatus = byId('load-status');
const messages = [];
if (legacyResult.status === 'rejected')
    messages.push('2022 原始回放暫時無法載入。');
if (researchResult.status === 'rejected')
    messages.push('擴充研究資料暫時無法載入。');
if (messages.length) {
    loadStatus.append(element('span', messages.join(' ')), ' ', actionButton('重新載入', () => location.reload()));
}
if (!live2026) {
    const text = element('span', requested2026 ? '無法取得 2026 回放，以下改列 2022 年資料。' : '暫時無法取得 2026 回放，目前只能查看 2022 年資料。');
    const retry = actionButton(requested2026 ? '重試 2026 原查詢' : '重試 2026', async () => {
        if (retry.hasAttribute('aria-disabled'))
            return;
        retry.setAttribute('aria-disabled', 'true');
        text.textContent = '正在重新讀取 2026 回放…';
        const edition = await loadLive2026().catch(() => undefined);
        retry.removeAttribute('aria-disabled');
        if (!edition) {
            text.textContent = `仍無法取得 2026 回放（${taiwanTime.format(Date.now()).slice(-8)} 重試），目前仍為 2022 年資料。`;
            return;
        }
        if (requested2026) {
            // Start again from the original link, so its district, source and position all apply.
            history.replaceState(null, '', initialUrl);
            location.reload();
            return;
        }
        live2026 = edition;
        editions = loadedEditions();
        labelYears();
        text.textContent = '已取得 2026 回放，可在年度切換查看。';
        yearButtons.find(button => button.dataset.year === '2026').focus();
        retry.remove();
    });
    const line = element('span', undefined, 'load-line');
    line.append(text, ' ', retry);
    loadStatus.append(line);
}
loadStatus.hidden = !loadStatus.childElementCount;
const params = new URL(location.href).searchParams;
stackMetric.value = params.get('stack') === 'share' ? 'share' : 'votes';
const requestedMinute = Number(params.get('slot'));
const defaultMinute = 18 * 60;
let minuteChosen = Number.isInteger(requestedMinute) && requestedMinute >= cadenceStart && requestedMinute < cadenceEnd;
let activeCadenceMinute = minuteChosen ? Math.floor(requestedMinute / 5) * 5 : defaultMinute;
picked = readPick(params.get('channels'));
stacked = params.get('layout') === 'overlay';
cadenceStep.value = String(cadences.find(n => n === Number(params.get('cadence'))) ?? 5);
let year = params.get('year') === '2026' && live2026 ? 2026 : 2022;
let activeDistrict = params.get('district') ?? '';
let activeCandidate = params.get('candidate') ?? '';
let activeSource = params.get('source') ?? '';
metricSelect.value = params.get('metric') === 'change' ? 'change' : 'total';
let view = { sources: [] };
function persistUrl(keepHash = false) {
    changed = true;
    const url = new URL(location.href);
    const channels = picked instanceof Set ? [...picked].join(',') || 'none' : picked;
    for (const [key, value] of Object.entries({ year, district: activeDistrict, candidate: activeCandidate, source: activeSource, metric: metricSelect.value, stack: stackMetric.value === 'share' ? 'share' : '', channels, layout: stacked ? 'overlay' : '', slot: activeCadenceMinute })) {
        if (value)
            url.searchParams.set(key, String(value));
        else
            url.searchParams.delete(key);
    }
    url.searchParams.delete('align');
    if (year === 2022)
        url.searchParams.set('cadence', cadenceStep.value);
    else
        url.searchParams.delete('cadence');
    // Reloading must return to the task on screen, even after its exact target has gone.
    if (!keepHash && !document.getElementById(hashId(url.hash))?.closest(`#${activeView}`))
        url.hash = activeView === 'compare' ? '' : activeView;
    history.replaceState(null, '', url);
}
function labelYears() {
    for (const button of yearButtons) {
        const item = editions.find(current => String(current.year) === button.dataset.year);
        const missing = item.year === 2026 && !live2026;
        button.disabled = missing;
        button.setAttribute('aria-pressed', String(item.year === year));
        byId(`state-${item.year}`).textContent = missing ? '暫時無法取得' : item.year === 2022 && item.phase === 'archive' ? '歷史回放' : phases[item.phase];
    }
}
function render(persist = true) {
    const edition = editions.find(item => item.year === year);
    const districts = edition.districts ?? [];
    labelYears();
    const defaultDistrict = districts.find(district => district.replay?.observations.some(entry => entry.status === 'observed'));
    const preferredDistrict = districts.some(district => district.id === activeDistrict) ? activeDistrict : defaultDistrict?.id ?? '';
    setOptions(districtSelect, districts.map(district => [district.id, `${district.name}・${district.election}`]), preferredDistrict, '尚無公開選區');
    const mismatch = byId('query-warning');
    const asked = { candidate: activeCandidate, source: activeSource };
    if (!persist && activeDistrict && activeDistrict !== districtSelect.value) {
        const selected = districtSelect.selectedOptions[0]?.text;
        mismatch.textContent = selected && districtSelect.value
            ? `未取得連結指定的選區，以下改列「${selected}」。請確認選區後再比對。` : '未取得連結指定的選區，目前沒有可用的選區資料。';
        mismatch.hidden = false;
    }
    activeDistrict = districtSelect.value;
    const district = districts.find(item => item.id === activeDistrict);
    const replay = district?.replay;
    const allSources = sourcesFor(edition, replay);
    const candidates = [...new Set([...(district?.candidates ?? []), ...(replay?.candidates ?? [])])];
    const firstReadable = replay?.candidates.find(candidate => replay.observations.some(entry => Object.hasOwn(entry.votes ?? {}, candidate)));
    setOptions(candidateSelect, candidates.map(candidate => [candidate, candidate]), activeCandidate || firstReadable || '', '尚無候選人資料');
    activeCandidate = candidateSelect.value;
    setOptions(sourceSelect, allSources.length ? [['', '所有來源'], ...allSources.map(source => [source.id, source.name])] : [], activeSource, '尚無公開來源');
    activeSource = sourceSelect.value;
    if (!persist && mismatch.hidden) {
        const lost = [asked.candidate && asked.candidate !== activeCandidate && '候選人', asked.source && asked.source !== activeSource && '來源'].filter(Boolean);
        mismatch.textContent = lost.length ? `未取得連結指定的${lost.join('與')}，以下改列「${[activeCandidate, sourceSelect.selectedOptions[0]?.text].filter(Boolean).join('・')}」。` : '';
        mismatch.hidden = !lost.length;
        if (lost.length)
            mismatch.dataset.about = 'choice';
    }
    const sources = activeSource ? allSources.filter(source => source.id === activeSource) : allSources;
    view = { district, sources };
    scope(edition, district);
    renderOfficial(edition, district, allSources, activeCandidate);
    const coverage = byId('coverage');
    const selectedReplaySources = new Set(replay?.sources.filter(source => !activeSource || source.id === activeSource).map(source => source.id));
    if (replay && selectedReplaySources.size) {
        const slots = targets(replay).length * selectedReplaySources.size;
        const records = replay.observations.filter(entry => selectedReplaySources.has(entry.source));
        const read = records.filter(entry => entry.status === 'observed').length;
        coverage.textContent = `只涵蓋 ${shortTime(replay.start)}–${shortTime(replay.end)}，每 ${replay.intervalSeconds / 60} 分鐘一格。${selectedReplaySources.size} 個來源 × ${targets(replay).length} 個時刻＝${slots} 格，其中 ${records.length} 格有紀錄、${read} 格讀到選區票數。`;
    }
    else {
        coverage.textContent = district ? '此選區所選來源尚無公開回放取樣。' : '此年度尚無公開的選區取樣。';
    }
    listSources(sources, replay, activeCandidate, district?.audit);
    renderCadence(year, district, sources);
    listAudit(district?.audit, sources, activeCandidate, activeSource);
    drawStacks(district, sources, activeCandidate);
    draw(district, sources, allSources, activeCandidate, metricSelect.value === 'change');
    settleMinute();
    listEvidence(replay, sources, activeCandidate);
    describeScope(district, sources, replay, activeCandidate);
    if (persist)
        persistUrl();
}
for (const button of yearButtons)
    button.addEventListener('click', () => {
        if (String(year) === button.dataset.year)
            return;
        byId('query-warning').hidden = true;
        year = button.dataset.year === '2026' ? 2026 : 2022;
        activeDistrict = activeCandidate = activeSource = '';
        render();
    });
districtSelect.addEventListener('change', () => {
    byId('query-warning').hidden = true;
    activeDistrict = districtSelect.value;
    activeCandidate = activeSource = '';
    render();
});
/** The notice names the current candidate and source, so it ends once either is chosen by hand. */
function dropChoiceNotice() {
    const notice = byId('query-warning');
    if (notice.dataset.about !== 'choice')
        return;
    notice.hidden = true;
    delete notice.dataset.about;
}
candidateSelect.addEventListener('change', () => { dropChoiceNotice(); activeCandidate = candidateSelect.value; render(); });
sourceSelect.addEventListener('change', () => { dropChoiceNotice(); activeSource = sourceSelect.value; render(); });
metricSelect.addEventListener('change', () => render());
stackMetric.addEventListener('change', () => render());
cadenceStep.addEventListener('change', () => { renderCadence(year, view.district, view.sources); persistUrl(); });
cadenceSlot.addEventListener('change', () => setMinute(Number(cadenceSlot.value), cadenceSlot));
render(false);
if (location.hash)
    goTo(hashId(location.hash));
