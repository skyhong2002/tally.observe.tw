import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isLiveFramePath } from '../src/live-monitor.ts';

const assets = new Map<string, readonly [string, string]>([
  ...['/', '/index.html', '/replay-2020', '/replay-2020.html', '/replay-2022'].map(path => [path, ['index.html', 'text/html']] as const),
  ['/observatory.css', ['observatory.css', 'text/css']],
  ['/live-monitor.json', ['live-monitor.json', 'application/json']],
  ['/regions.json', ['regions.json', 'application/json']],
  ['/contests-2022.json', ['contests-2022.json', 'application/json']],
  ['/contests-2026.json', ['contests-2026.json', 'application/json']],
  ['/retest-live.json', ['retest-live.json', 'application/json']],
  ['/assets/observatory-view.js', ['assets/observatory-view.js', 'text/javascript']],
  ['/assets/observatory.js', ['assets/observatory.js', 'text/javascript']],
  ...['2020/pts-reference.json', '2020/official-results.json', '2022/taipei-official.json']
    .map(file => [`/research/${file}`, [`research/${file}`, 'application/json']] as const),
]);
const port = Number(process.env.PORT ?? 4173);

createServer(async (request, response) => {
  const path = request.url?.split('?')[0] ?? '';
  const snapshotPath = process.env.TALLY_LIVE_SNAPSHOT;
  const liveFrame = snapshotPath && path.startsWith('/live-frame/') && isLiveFramePath(path.slice('/live-frame/'.length))
    ? [path.slice('/live-frame/'.length), 'image/jpeg'] : undefined;
  const logo = /^\/logos\/[a-z0-9-]+\.png$/.test(path) ? [path.slice(1), 'image/png'] : undefined;
  const asset = assets.get(path) ?? liveFrame ?? logo;
  if (!asset || !['GET', 'HEAD'].includes(request.method ?? '')) {
    response.writeHead(404).end('Not found');
    return;
  }
  const [file, contentType] = asset;
  try {
    const monitor = file === 'live-monitor.json';
    const dynamic = monitor || file === 'retest-live.json';
    const dataPath = monitor ? snapshotPath : file === 'retest-live.json' ? process.env.TALLY_RETEST_SNAPSHOT : undefined;
    const body = await readFile(dataPath ?? (liveFrame ? join(dirname(snapshotPath!), file) : `dist/${file}`));
    if (monitor && snapshotPath) response.setHeader('X-Tally-Local-Evidence', '1');
    response.setHeader('Cache-Control', dynamic ? 'no-store' : 'public, max-age=0, must-revalidate');
    response.writeHead(200, { 'Content-Type': contentType.startsWith('image/') ? contentType : `${contentType}; charset=utf-8`, 'X-Content-Type-Options': 'nosniff' });
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch (error) {
    const missingResearch = (['live-monitor.json', 'retest-live.json'].includes(file) || Boolean(liveFrame ?? logo)) && (error as NodeJS.ErrnoException).code === 'ENOENT';
    response.writeHead(missingResearch ? 404 : 500).end(missingResearch ? 'Not found' : 'Build assets unavailable');
  }
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}`));
