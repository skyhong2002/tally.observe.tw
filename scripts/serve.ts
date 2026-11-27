import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const assets = new Map([
  ['/', ['index.html', 'text/html']], ['/index.html', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']], ['/replay.json', ['replay.json', 'application/json']],
  ['/cadence.json', ['cadence.json', 'application/json']],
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
  const logo = /^\/logos\/(?:ttv|ctv|cec)\.png$/.test(path) ? [path.slice(1), 'image/png'] : undefined;
  const asset = assets.get(path) ?? research ?? shot ?? geography ?? logo;
  if (!asset || !['GET', 'HEAD'].includes(request.method ?? '')) {
    response.writeHead(404).end('Not found');
    return;
  }
  const [file, contentType] = asset;
  try {
    const body = await readFile(`dist/${file}`);
    response.writeHead(200, { 'Content-Type': contentType.startsWith('image/') ? contentType : `${contentType}; charset=utf-8`, 'X-Content-Type-Options': 'nosniff' });
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch (error) {
    const missingResearch = (file === 'research.json' || Boolean(shot ?? geography ?? logo)) && (error as NodeJS.ErrnoException).code === 'ENOENT';
    response.writeHead(missingResearch ? 404 : 500).end(missingResearch ? 'Not found' : 'Build assets unavailable');
  }
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}`));
