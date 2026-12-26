export function createFeeds({ request = (...args) => fetch(...args), timeoutMs = 8_000, graceMs = 3_000 } = {}) {
    const feeds = new Map();
    const pending = new Map();
    const listeners = new Set();
    const get = (path) => {
        let feed = feeds.get(path);
        if (!feed)
            feeds.set(path, feed = { state: 'waiting', late: false });
        return feed;
    };
    const announce = (path) => { for (const listener of listeners)
        listener(path); };
    async function fetchFeed(path) {
        const feed = get(path);
        const before = feed.state, stamp = feed.data?.generatedAt;
        let wasLate = false;
        const abort = new AbortController();
        let timer;
        try {
            const reply = request(path, { cache: 'no-store', signal: abort.signal }).then(async (response) => response.ok ? { data: await response.json() } : { missing: response.status === 404 });
            const expired = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), timeoutMs); });
            const result = await Promise.race([reply, expired]);
            if ('data' in result && result.data) {
                feed.data = result.data;
                feed.state = 'ready';
            }
            else
                feed.state = 'missing' in result && result.missing ? 'missing' : 'failed';
        }
        catch {
            feed.state = 'failed';
            abort.abort();
        }
        finally {
            clearTimeout(timer);
            wasLate = feed.late;
            feed.late = false;
            pending.delete(path);
        }
        if (wasLate || before !== feed.state || stamp !== feed.data?.generatedAt)
            announce(path);
    }
    /** Join a request already on its way instead of sending another. */
    const load = (path) => {
        let work = pending.get(path);
        if (!work)
            pending.set(path, work = fetchFeed(path));
        return work;
    };
    /**
     * Returns a refresh function. It draws once when every file has answered, or after the grace period with what there is;
     * later answers draw again. `changed` also runs when another view brings in news about one of these files.
     */
    function watch(paths, changed) {
        let waiting = 0;
        listeners.add(path => { if (!waiting && paths().includes(path))
            changed(); });
        return async () => {
            const wanted = paths().map(path => ({ path, work: load(path) }));
            waiting++;
            let timer;
            const grace = new Promise(resolve => { timer = setTimeout(resolve, graceMs, true); });
            const expired = await Promise.race([Promise.all(wanted.map(({ work }) => work)).then(() => false), grace]);
            clearTimeout(timer);
            // Only the request waited for here can be late. A file already reported as failed keeps that notice while it is retried.
            const late = expired ? wanted.filter(({ path, work }) => pending.get(path) === work && ['waiting', 'ready'].includes(get(path).state) && !get(path).late) : [];
            for (const { path } of late)
                get(path).late = true;
            for (const { path } of late)
                announce(path);
            waiting--;
            if (!waiting)
                changed();
        };
    }
    return { get, load, watch };
}
export const feeds = createFeeds();
