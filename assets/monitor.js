export const monitorStateNames = {
    waiting: '等待開播', connecting: '連線中', capturing: '擷取中', gap: '中斷', stopped: '已停止',
};
/** Seconds between `then` and `now`, or undefined when `then` is missing or unparseable. */
export function ageSeconds(then, now) {
    if (!then)
        return;
    const time = Date.parse(then);
    return Number.isNaN(time) ? undefined : Math.max(0, Math.round((now - time) / 1000));
}
export function ageLabel(seconds) {
    if (seconds === undefined)
        return '—';
    if (seconds < 60)
        return `${seconds} 秒前`;
    if (seconds < 3600)
        return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒前`;
    return `${Math.floor(seconds / 3600)} 小時 ${Math.floor(seconds % 3600 / 60)} 分前`;
}
/** Overall health: stale when the monitor has not written for 2 minutes, degraded when any source has a gap or errors. */
export function monitorHealth(snapshot, now) {
    if (snapshot.archivedAt)
        return 'archived';
    const age = ageSeconds(snapshot.generatedAt, now);
    if (age === undefined || age > 120)
        return 'stale';
    return snapshot.sources.some(source => source.state === 'gap' || source.errors > 0) || (snapshot.analysis?.errors ?? 0) > 0
        ? 'degraded' : 'ok';
}
const healthNames = { ok: '正常', degraded: '部分異常', stale: '資料過時', archived: '已封存' };
const number = new Intl.NumberFormat('zh-TW');
const clock = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text)
        node.textContent = text;
    if (className)
        node.className = className;
    return node;
}
function timeLabel(value) {
    const time = value ? Date.parse(value) : NaN;
    return Number.isNaN(time) ? '—' : clock.format(time);
}
function metric(label, value, note) {
    const item = element('div', undefined, 'aggregation-metric');
    item.append(element('dt', label), element('dd', value));
    if (note)
        item.append(element('small', note));
    return item;
}
function draw(root, snapshot, error) {
    const now = Date.now();
    const status = root.querySelector('[data-monitor="status"]');
    const metrics = root.querySelector('[data-monitor="metrics"]');
    const body = root.querySelector('[data-monitor="sources"]');
    const analysis = root.querySelector('[data-monitor="analysis"]');
    const badge = root.querySelector('[data-monitor="health"]');
    metrics.replaceChildren();
    body.replaceChildren();
    analysis.replaceChildren();
    if (!snapshot) {
        badge.textContent = '無法讀取';
        badge.dataset.health = 'stale';
        status.textContent = error ?? '尚無 live-monitor.json。';
        return;
    }
    const health = monitorHealth(snapshot, now);
    badge.textContent = healthNames[health];
    badge.dataset.health = health;
    const age = ageSeconds(snapshot.generatedAt, now);
    status.textContent = `${snapshot.election}・${snapshot.mode === 'live' ? '直播' : '回放'}模式・監測檔產生於 ${timeLabel(snapshot.generatedAt)}（${ageLabel(age)}）` +
        (snapshot.scheduledStart ? `・預定開始 ${timeLabel(snapshot.scheduledStart)}` : '') +
        (snapshot.recognizer ? `・辨識器 ${snapshot.recognizer}` : '') + (error ? `・最近一次更新失敗：${error}` : '');
    metrics.append(metric('監測檔年齡', ageLabel(age)), metric('待分析', number.format(snapshot.pending)), metric('延後', number.format(snapshot.deferred ?? 0)), metric('來源', number.format(snapshot.sources.length), `${snapshot.sources.filter(source => source.state === 'capturing').length} 個擷取中`), metric('最新讀值', number.format(snapshot.latest.length), `${snapshot.contests.length} 個選區`));
    for (const source of snapshot.sources) {
        const row = element('tr');
        const name = element('th', source.name);
        name.scope = 'row';
        name.append(element('small', source.id));
        const state = element('td');
        state.append(element('span', monitorStateNames[source.state] ?? source.state, `monitor-state ${source.state}`));
        const last = element('td', timeLabel(source.lastCapture));
        last.append(element('small', ageLabel(ageSeconds(source.lastCapture, now))));
        const errors = element('td', number.format(source.errors), source.errors ? 'monitor-errors' : undefined);
        row.append(name, state, last, element('td', number.format(source.frames)), element('td', number.format(source.analyzed)), errors, element('td', source.reason ?? '—'));
        body.append(row);
    }
    if (snapshot.analysis) {
        const { model, requests, completed, errors, averageLatencyMs, costBasis } = snapshot.analysis;
        analysis.append(metric('模型', model, costBasis), metric('請求', number.format(requests)), metric('完成', number.format(completed)), metric('錯誤', number.format(errors)), metric('平均延遲', averageLatencyMs === undefined ? '—' : `${number.format(Math.round(averageLatencyMs))} ms`));
    }
    else {
        analysis.append(element('p', '監測檔沒有 analysis 統計。', 'coverage'));
    }
}
/** Poll /live-monitor.json and render pipeline health into `root` every `intervalMs`. */
export function renderMonitor(root, intervalMs = 15_000) {
    let last;
    const refresh = async () => {
        let error;
        try {
            const response = await fetch(`/live-monitor.json?t=${Date.now()}`, { cache: 'no-store' });
            if (!response.ok)
                throw new Error(`HTTP ${response.status}`);
            const data = await response.json();
            if (!data || typeof data.generatedAt !== 'string' || !Array.isArray(data.sources))
                throw new Error('格式不符');
            last = data;
        }
        catch (cause) {
            error = cause instanceof Error ? cause.message : String(cause);
        }
        draw(root, last, error);
        const stamp = root.querySelector('[data-monitor="checked"]');
        if (stamp)
            stamp.textContent = `頁面最近檢查 ${clock.format(Date.now())}・每 ${intervalMs / 1000} 秒更新`;
    };
    void refresh();
    return setInterval(refresh, intervalMs);
}
