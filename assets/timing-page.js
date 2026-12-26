import { analyze, clock, csv, selectRows } from "./timing.js?v=0b0ded5340";
const ui = (id) => document.getElementById(id);
const city = ui('city');
const candidate = ui('candidate');
const source = ui('source');
const threshold = ui('threshold');
const download = ui('csv');
const shareUrl = ui('share-url');
const labels = { cec: '網站快照', median: '畫面與 API', api: '媒體 API', screen: '畫面讀值' };
const fmt = new Intl.NumberFormat('zh-TW').format;
function element(tag, text = '') {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
}
function thresholdValue(input) {
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(input.trim()))
        return null;
    const value = Number(input.replaceAll(',', ''));
    return Number.isSafeInteger(value) && value > 0 ? value : null;
}
function range(from, to) {
    return from === to ? clock(from) : `${clock(from)}–${clock(to)}`;
}
function observed(row) {
    if (row.hit !== null)
        return clock(row.hit);
    return row.count ? '未觀測達標' : '無資料';
}
function difference(row) {
    if (row.delta === null)
        return '無法比較';
    if (row.delta === 0)
        return '同分鐘';
    return `${row.delta > 0 ? '早' : '晚'} ${Math.abs(row.delta)} 分鐘`;
}
function boundary(row) {
    if (row.hit === null)
        return '';
    if (row.previous === null)
        return '首筆已達標，先前情況未知';
    return row.hit > row.previous + 1 ? `達標前缺 ${range(row.previous + 1, row.hit - 1)}` : '';
}
function summary(rows) {
    const cec = rows.find(row => row.kind === 'cec');
    const others = rows.filter(row => row !== cec);
    const focus = others.find(row => row.kind === 'median') ?? (others.length === 1 ? others[0] : undefined);
    const figures = ui('figures');
    figures.replaceChildren();
    function metric(label, value, note = '') {
        const group = element('div');
        const reading = element('dd', value);
        if (note)
            reading.append(element('small', note));
        group.append(element('dt', label), reading);
        figures.append(group);
    }
    if (!others.length) {
        metric('比較來源', '無資料');
        metric(cec.label, observed(cec), boundary(cec));
        metric('首次觀測相較中選會', '無法比較');
        return;
    }
    if (focus)
        metric(focus.label, observed(focus), boundary(focus));
    else
        metric(`${labels[others[0].kind]}達標`, `${others.filter(row => row.hit !== null).length} / ${others.length} 路`);
    metric(cec.label, observed(cec), boundary(cec));
    if (focus)
        metric('首次觀測相較中選會', difference(focus));
    else {
        const comparable = others.filter(row => row.delta !== null);
        metric('首次觀測比中選會早', comparable.length ? `${comparable.filter(row => row.delta > 0).length} 路` : '無法比較', `可比較 ${comparable.length} 路`);
    }
}
// Draw one slot per minute, preserving gaps and isolated observations at any viewport width.
function track(row, end, reference) {
    const bar = element('div');
    bar.className = 'track';
    bar.setAttribute('aria-hidden', 'true');
    const slots = end + 1;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${slots} 1`);
    svg.setAttribute('preserveAspectRatio', 'none');
    if (row.first !== null && row.last !== null) {
        let start = row.first;
        let path = '';
        for (const [from, to] of row.gaps) {
            path += `M${start} 0H${from}v1H${start}Z`;
            start = to + 1;
        }
        const data = document.createElementNS(svg.namespaceURI, 'path');
        data.setAttribute('d', path + `M${start} 0H${row.last + 1}v1H${start}Z`);
        svg.append(data);
    }
    bar.append(svg);
    function mark(minute, kind) {
        const marker = element('i');
        marker.className = kind;
        marker.style.left = `${(minute + .5) / slots * 100}%`;
        bar.append(marker);
    }
    if (reference !== null)
        mark(reference, 'benchmark');
    if (row.hit !== null)
        mark(row.hit, 'dot');
    return bar;
}
function coverage(row, end) {
    const cell = element('td');
    cell.setAttribute('role', 'cell');
    if (row.first === null || row.last === null) {
        cell.textContent = '全時段無資料';
        return cell;
    }
    const details = element('details');
    const toggle = element('summary', `${row.count} 分鐘有效・中斷 ${row.gaps.length} 段`);
    toggle.append(element('span', `（${row.label}）`));
    toggle.lastElementChild.className = 'sr-only';
    details.append(toggle);
    if (row.previous !== null)
        details.append(element('p', `達標前一筆 ${clock(row.previous)}`));
    if (row.first > 0)
        details.append(element('p', `首筆前無資料 ${range(0, row.first - 1)}`));
    if (row.gaps.length)
        details.append(element('p', '中間缺漏 ' + row.gaps.map(([a, b]) => range(a, b)).join('、')));
    if (row.last < end)
        details.append(element('p', `末筆後無資料 ${range(row.last + 1, end)}`));
    details.append(element('p', `相鄰有效讀值倒退 ${row.drops} 次`));
    cell.append(range(row.first, row.last), details);
    return cell;
}
function tableRow(row, end, reference, limit) {
    const tr = element('tr');
    tr.setAttribute('role', 'row');
    tr.dataset.source = row.id;
    const title = element('th', row.label);
    title.scope = 'row';
    title.setAttribute('role', 'rowheader');
    title.append(element('small', labels[row.kind]));
    const hit = element('td');
    if (row.hit === null) {
        hit.textContent = observed(row);
        if (row.peak !== null)
            hit.append(element('small', `最高 ${fmt(row.peak)} 票`));
    }
    else {
        const link = element('a', observed(row));
        link.href = '/archive?' + new URLSearchParams({
            city: city.value, minute: String(row.hit), candidate: candidate.value,
            source: row.id, kind: row.kind, filter: source.value, threshold: String(limit),
        }) + '#ar-mayor-chart';
        link.setAttribute('aria-label', `${observed(row)}，回看${city.value}時間軸（${row.label}）`);
        hit.append(link, element('small', `${fmt(row.votes)} 票`));
    }
    const delta = element('td', row.kind === 'cec' ? '基準' : difference(row));
    if (boundary(row))
        delta.append(element('small', boundary(row)));
    const plot = element('td');
    const description = element('span', `全時段共 ${end + 1} 分鐘，有讀值 ${row.count} 分鐘`);
    description.className = 'sr-only';
    const bounds = element('span');
    bounds.className = 'bounds';
    bounds.setAttribute('aria-hidden', 'true');
    bounds.append(element('span', clock(0)), element('span', clock(end)));
    plot.append(description, track(row, end, reference), bounds);
    for (const td of [hit, delta, plot])
        td.setAttribute('role', 'cell');
    tr.append(title, hit, delta, plot, coverage(row, end));
    return tr;
}
function candidates(race, requested) {
    const votes = (name) => race.cec?.votes[name]?.at(-1) ?? -1;
    const leader = race.candidates.reduce((a, b) => votes(a.name) >= votes(b.name) ? a : b);
    candidate.replaceChildren(...race.candidates.map(c => new Option(`${c.no ? c.no + ' 號 ' : ''}${c.name}`, c.name)));
    candidate.value = race.candidates.find(c => c.name === requested)?.name ?? leader.name;
}
function setup(archive) {
    const query = new URLSearchParams(location.search);
    let race = archive.races.find(r => r.city === query.get('city')) ?? archive.races[0];
    city.replaceChildren(...archive.races.map(r => new Option(r.city, r.city)));
    city.value = race.city;
    candidates(race, query.get('candidate'));
    threshold.value = String(thresholdValue(query.get('threshold') ?? '') ?? 300000);
    const initial = analyze(archive, race, candidate.value, Number(threshold.value));
    for (const kind of ['screen', 'api']) {
        const group = element('optgroup');
        group.label = labels[kind];
        group.append(...initial.filter(row => row.kind === kind).map(row => new Option(row.label, row.id)));
        source.append(group);
    }
    source.value = [...source.options].find(option => option.value === query.get('source'))?.value ?? 'all';
    const state = () => ({ city: city.value, candidate: candidate.value, source: source.value, threshold: threshold.value });
    const settings = state();
    // Ignore unrelated parameters added by messaging and social platforms.
    if (Object.entries(settings).some(([key, current]) => {
        const values = query.getAll(key);
        if (!values.length)
            return false;
        const requested = key === 'threshold' ? String(thresholdValue(values[0])) : values[0];
        return values.length > 1 || requested !== current;
    })) {
        ui('warning').textContent = '網址部分條件無法直接套用，請確認目前顯示的篩選條件。';
    }
    const end = archive.lastMinute;
    ui('period').textContent = `台北時間 ${range(0, end)}`;
    ui('axis').replaceChildren(...[0, Math.round(end / 3), Math.round(2 * end / 3), end].map(m => element('span', clock(m))));
    const presets = document.querySelectorAll('.presets button');
    let announcement;
    function render() {
        window.clearTimeout(announcement);
        const limit = thresholdValue(threshold.value);
        for (const preset of presets)
            preset.setAttribute('aria-pressed', String(limit === Number(preset.value)));
        ui('results').hidden = limit === null;
        ui('message').textContent = '';
        shareUrl.hidden = true;
        threshold.setAttribute('aria-invalid', String(limit === null));
        ui('error').textContent = limit === null ? '請輸入大於 0 的整數票數，最大為 9,007,199,254,740,991。' : '';
        if (limit === null) {
            ui('announcement').textContent = '';
            return;
        }
        const rows = selectRows(analyze(archive, race, candidate.value, limit), source.value);
        const absent = rows.length === 1;
        ui('empty').hidden = !absent;
        ui('empty').textContent = absent ? `這份快照沒有「${source.selectedOptions[0].text}」，僅列出中選會基準。請改選其他來源。` : '';
        const reference = rows.find(row => row.kind === 'cec').hit;
        const title = `${race.city} ${candidate.value}・首次觀測到 ${fmt(limit)} 票以上`;
        const benchmark = rows.find(row => row.kind === 'cec').peak ?? 0;
        const maximum = Math.min(benchmark, Math.max(0, ...rows.filter(row => row.kind !== 'cec').map(row => row.peak ?? 0)));
        const lower = ui('lower-limit');
        lower.hidden = maximum < 1 || rows.some(row => row.hit !== null);
        lower.textContent = `改用可比較的最高門檻 ${fmt(maximum)} 票比較`;
        lower.onclick = () => {
            threshold.value = String(maximum);
            threshold.dispatchEvent(new Event('input', { bubbles: true }));
            ui('selection').focus();
        };
        ui('selection').replaceChildren(`${race.city} ${candidate.value}`, element('span', `首次觀測達 ${fmt(limit)} 票`));
        ui('caption').textContent = title + '，各來源與中選會的時間差及資料涵蓋時段';
        summary(rows);
        // Update the visible result immediately, but announce only after typing stops.
        announcement = window.setTimeout(() => {
            ui('announcement').textContent = ui('summary').innerText.replaceAll('\n', '，');
        }, 450);
        ui('rows').replaceChildren(...rows.map(row => tableRow(row, end, reference, limit)));
        updateToggle();
        const official = ui('official');
        const url = race.url?.startsWith('https://vote.cec.gov.tw/') ? race.url : null;
        official.href = url ?? 'https://vote.cec.gov.tw/2026-local/zh-TW/indexP.html';
        official.textContent = url ? `中選會${race.city}開票 ↗` : '中選會開票 ↗';
        const params = new URLSearchParams({ ...state(), threshold: String(limit) });
        shareUrl.value = `${location.origin}/timing?${params}`;
        history.replaceState(null, '', shareUrl.value + location.hash);
        if (download.href)
            URL.revokeObjectURL(download.href);
        download.href = URL.createObjectURL(new Blob([csv(archive, race, candidate.value, limit, rows)], { type: 'text/csv;charset=utf-8' }));
        download.download = `2026-${race.city}-${candidate.value}-${source.value}-${limit}.csv`;
    }
    ui('filters').addEventListener('submit', event => event.preventDefault());
    ui('filters').addEventListener('input', event => {
        ui('warning').textContent = '';
        if (event.target === city) {
            race = archive.races.find(r => r.city === city.value);
            candidates(race, null);
        }
        render();
    });
    for (const button of presets) {
        button.addEventListener('click', () => {
            threshold.value = button.value;
            threshold.dispatchEvent(new Event('input', { bubbles: true }));
        });
    }
    ui('toggle-gaps').addEventListener('click', () => {
        const details = [...ui('rows').querySelectorAll('details')];
        const open = details.some(detail => !detail.open);
        for (const detail of details)
            detail.open = open;
        updateToggle();
    });
    function updateToggle() {
        const button = ui('toggle-gaps');
        const details = ui('rows').querySelectorAll('details');
        button.hidden = !details.length;
        button.textContent = [...details].some(detail => !detail.open) ? '展開所有缺漏' : '收合所有缺漏';
    }
    ui('rows').addEventListener('toggle', updateToggle, true);
    ui('share').addEventListener('click', async () => {
        const link = shareUrl.value;
        try {
            await navigator.clipboard.writeText(link);
            if (link === shareUrl.value)
                ui('message').textContent = '已複製目前比較條件的連結。';
        }
        catch {
            if (link !== shareUrl.value)
                return;
            ui('message').textContent = '請複製以下網址分享目前的比較條件。';
            shareUrl.hidden = false;
            shareUrl.select();
        }
    });
    render();
    ui('filters').hidden = false;
    ui('loading').hidden = true;
}
try {
    const reply = await fetch('/archive-2026/mayors.json');
    if (!reply.ok)
        throw new Error(`HTTP ${reply.status}`);
    setup(await reply.json());
}
catch (error) {
    console.error(error);
    ui('results').hidden = true;
    const retry = element('button', '重新載入');
    retry.type = 'button';
    retry.addEventListener('click', () => location.reload());
    ui('loading').hidden = false;
    ui('filters').hidden = true;
    for (const link of document.querySelectorAll('#method a[href="#filters"], #method a[href$="/mayors.json"]'))
        link.hidden = true;
    const board = element('a', '查看目前開票看板 →');
    board.href = '/#live';
    ui('loading').replaceChildren('縣市長快照暫時無法取得。', retry, ' 或 ', board);
}
