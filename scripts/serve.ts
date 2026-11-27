import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isLiveFramePath } from '../src/live-monitor.ts';

const assets = new Map([
  ['/replay-2020', ['replay-2020.html', 'text/html']],
  ['/replay-2020.html', ['replay-2020.html', 'text/html']],
  ['/replay-2020.css', ['replay-2020.css', 'text/css']],
  ['/assets/replay-2020-view.js', ['assets/replay-2020-view.js', 'text/javascript']],
  ['/', ['index.html', 'text/html']], ['/index.html', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']], ['/replay.json', ['replay.json', 'application/json']],
  ['/cadence.json', ['cadence.json', 'application/json']],
  ['/live-monitor.json', ['live-monitor.json', 'application/json']],
  ['/assets/live-view.js', ['assets/live-view.js', 'text/javascript']],
  ['/assets/reference-2020-view.js', ['assets/reference-2020-view.js', 'text/javascript']],
  ['/assets/live-monitor.js', ['assets/live-monitor.js', 'text/javascript']],
  ['/assets/map.js', ['assets/map.js', 'text/javascript']], ['/assets/map-view.js', ['assets/map-view.js', 'text/javascript']],
  ['/assets/channel-stacks.js', ['assets/channel-stacks.js', 'text/javascript']],
  ['/assets/cadence.js', ['assets/cadence.js', 'text/javascript']],
  ['/research.json', ['research.json', 'application/json']],
  ['/assets/site.js', ['assets/site.js', 'text/javascript']], ['/assets/replay.js', ['assets/replay.js', 'text/javascript']],
  ['/assets/research.js', ['assets/research.js', 'text/javascript']],
]);
const port = Number(process.env.PORT ?? 4173);

createServer(async (request, response) => {
  const path = request.url?.split('?')[0] ?? '';
  const research = /^\/research\/20\d\d\/[\w-]+\.json$/.test(path) ? [path.slice(1), 'application/json'] : undefined;
  const shot = /^\/frames\/[\w-]{11}\/\d+\.webp$/.test(path) ? [path.slice(1), 'image/webp'] : undefined;
  const geography = /^\/map\/(?:taiwan|[a-z0-9-]{5,24})\.json$/.test(path) ? [path.slice(1), 'application/json'] : undefined;
  const logo = /^\/logos\/[\w-]+\.png$/.test(path) ? [path.slice(1), 'image/png'] : undefined;
  const snapshotPath = process.env.TALLY_LIVE_SNAPSHOT;
  const liveFrame = snapshotPath && path.startsWith('/live-frame/') && isLiveFramePath(path.slice('/live-frame/'.length))
    ? [path.slice('/live-frame/'.length), 'image/jpeg'] : undefined;
  const asset = assets.get(path) ?? research ?? shot ?? geography ?? logo ?? liveFrame;
  if (!asset || !['GET', 'HEAD'].includes(request.method ?? '')) {
    response.writeHead(404).end('Not found');
    return;
  }
  const [file, contentType] = asset;
  try {
    const monitor = file === 'live-monitor.json';
    const body = await readFile(monitor && snapshotPath ? snapshotPath
      : liveFrame ? join(dirname(snapshotPath!), file) : `dist/${file}`);
    if (monitor && snapshotPath) response.setHeader('X-Tally-Local-Evidence', '1');
    if (monitor) response.setHeader('Cache-Control', 'no-store');
    response.writeHead(200, { 'Content-Type': contentType.startsWith('image/') ? contentType : `${contentType}; charset=utf-8`, 'X-Content-Type-Options': 'nosniff' });
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch (error) {
    const missingResearch = (['research.json', 'live-monitor.json'].includes(file) || Boolean(shot ?? geography ?? logo ?? liveFrame)) && (error as NodeJS.ErrnoException).code === 'ENOENT';
    response.writeHead(missingResearch ? 404 : 500).end(missingResearch ? 'Not found' : 'Build assets unavailable');
  }
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}`));
