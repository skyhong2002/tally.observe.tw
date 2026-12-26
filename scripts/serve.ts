import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';

const assets = new Map([
  ['/', ['index.html', 'text/html']], ['/index.html', ['index.html', 'text/html']],
  // The former observatory page now lives in the homepage's live board.
  ['/live', ['index.html', 'text/html']], ['/live.html', ['index.html', 'text/html']],
  ['/status', ['status.html', 'text/html']], ['/status.html', ['status.html', 'text/html']],
  ['/archive', ['archive.html', 'text/html']], ['/archive.html', ['archive.html', 'text/html']],
  ['/timing', ['timing.html', 'text/html']], ['/timing.html', ['timing.html', 'text/html']],
  ['/timing.css', ['timing.css', 'text/css']], ['/timing-method.md', ['timing-method.md', 'text/markdown']],
  ['/style.css', ['style.css', 'text/css']], ['/status.css', ['status.css', 'text/css']],
  ['/replay.json', ['replay.json', 'application/json']],
  ['/cadence.json', ['cadence.json', 'application/json']],
  ['/live-monitor.json', ['live-monitor.json', 'application/json']],
  ['/cec-official.json', ['cec-official.json', 'application/json']],
  ['/cec-council.json', ['cec-council.json', 'application/json']],
  ['/cec-local.json', ['cec-local.json', 'application/json']],
  ['/cec-referendum.json', ['cec-referendum.json', 'application/json']],
  ['/replay-2026.json', ['replay-2026.json', 'application/json']],
  ['/media-official.json', ['media-official.json', 'application/json']],
  ['/analytics.js', ['analytics.js', 'text/javascript']],
  ['/manifest.webmanifest', ['manifest.webmanifest', 'application/manifest+json']],
  ['/assets/map.js', ['assets/map.js', 'text/javascript']], ['/assets/map-view.js', ['assets/map-view.js', 'text/javascript']],
  ['/assets/channel-stacks.js', ['assets/channel-stacks.js', 'text/javascript']],
  ['/assets/cadence.js', ['assets/cadence.js', 'text/javascript']],
  ['/assets/status.js', ['assets/status.js', 'text/javascript']],
  ['/assets/live-board.js', ['assets/live-board.js', 'text/javascript']],
  ['/research.json', ['research.json', 'application/json']],
  ['/aggregation-2026.json', ['aggregation-2026.json', 'application/json']],
  ['/council-meta-2026.json', ['council-meta-2026.json', 'application/json']],
  ['/assets/site.js', ['assets/site.js', 'text/javascript']], ['/assets/replay.js', ['assets/replay.js', 'text/javascript']],
  ['/assets/research.js', ['assets/research.js', 'text/javascript']],
]);
// Files produced by other jobs (live monitor, status page) may legitimately be absent; answer 404, not 500.
const optional = new Set(['research.json', 'status.html', 'status.css', 'live-monitor.json', 'cec-official.json', 'cec-council.json', 'cec-local.json', 'cec-referendum.json', 'replay-2026.json', 'media-official.json', 'manifest.webmanifest', 'assets/status.js', 'assets/live-board.js']);
const noStore = new Set(['live-monitor.json', 'cec-official.json', 'cec-council.json', 'media-official.json']);
const port = Number(process.env.PORT ?? 4173);

const notFoundPage = `<!doctype html>
<html lang="zh-Hant-TW">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#101622"><meta name="robots" content="noindex">
<title>找不到頁面｜開票畫面觀測站</title>
<link rel="icon" href="/brand/favicon.svg" type="image/svg+xml">
<style>
:root{color-scheme:light;font-family:"Noto Sans TC","Noto Sans CJK TC","PingFang TC","Microsoft JhengHei",system-ui,sans-serif;line-height:1.65;color:#211e1b;background:#f4f0e7}
body{margin:0}header{background:#101622;border-bottom:3px solid #e5b971;padding:.8rem 1rem}
header img{display:block;width:min(274px,70vw);height:auto}
main{width:min(40rem,calc(100% - 2rem));margin:clamp(2rem,8vw,5rem) auto}
p{margin:0}.kicker{color:#933d2b;font-size:.78rem;letter-spacing:.09em;font-weight:800}
h1{font-family:"Noto Serif TC","Noto Serif CJK TC","Songti TC",serif;font-weight:800;line-height:1.22;font-size:clamp(1.65rem,5vw,2.5rem);margin:.3rem 0 .8rem}
main p:not(.kicker){color:#605850}a{color:#933d2b;text-underline-offset:.2em;font-weight:700}
nav{margin-top:1.5rem;border-top:1px solid #cdc2b1;padding-top:1rem;display:flex;flex-wrap:wrap;gap:.5rem 1.4rem}
nav a{display:inline-flex;min-height:44px;align-items:center}
nav a:first-child{padding:.55rem 1rem;background:#101622;color:#f5ecdc;text-decoration:none}
a:focus-visible{outline:2px solid #933d2b;outline-offset:4px}
</style>
</head>
<body>
<header><a href="/"><img src="/brand/logo-horizontal-dark.svg" alt="開票畫面觀測站"></a></header>
<main><p class="kicker">404</p><h1>找不到這個頁面</h1><p>網址可能有誤，或頁面已移除。請確認網址，或選擇下方功能繼續查詢。</p>
<nav aria-label="開票查詢"><a href="/">回到開票畫面觀測站首頁</a><a href="/#election-map">選舉地圖</a><a href="/archive">開票時間軸</a><a href="/timing">開票時間差</a><a href="/status">監測回放</a></nav></main>
</body>
</html>
`;

function notFound(request: IncomingMessage, response: ServerResponse) {
  const wantsHtml = request.method === 'GET' && /text\/html/.test(request.headers.accept ?? '');
  if (wantsHtml) response.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff' }).end(notFoundPage);
  else response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end(request.method === 'HEAD' ? undefined : 'Not found');
}

createServer(async (request, response) => {
  const path = request.url?.split('?')[0] ?? '';
  const research = /^\/research\/20\d\d\/[\w-]+\.json$/.test(path) ? [path.slice(1), 'application/json'] : undefined;
  const shot = /^\/frames\/[\w-]{11}\/\d+\.webp$/.test(path) ? [path.slice(1), 'image/webp'] : undefined;
  const geography = /^\/map\/(?:taiwan|[a-z0-9-]{5,24})\.json$/.test(path) ? [path.slice(1), 'application/json'] : undefined;
  const roster = /^\/roster-2026\/(?:national|\d{5})\.json$/.test(path) ? [path.slice(1), 'application/json'] : undefined;
  const logo = /^\/logos\/[\w-]+\.png$/.test(path) ? [path.slice(1), 'image/png'] : undefined;
  const brandMatch = /^\/brand\/[a-z0-9-]+\.(svg|png|ico)$/.exec(path);
  const brand = brandMatch ? [path.slice(1), ({ svg: 'image/svg+xml', png: 'image/png', ico: 'image/x-icon' } as const)[brandMatch[1] as 'svg' | 'png' | 'ico']] : undefined;
  // Compiled modules import each other by relative path; serve any built module name.
  const script = /^\/assets\/[a-z0-9-]+\.js$/.test(path) ? [path.slice(1), 'text/javascript'] : undefined;
  const candidate = /^\/candidates\/c\d{2}-(?:fill|ink)\.webp$/.test(path) ? [path.slice(1), 'image/webp']
    : /^\/channels\/[a-z-]+\.webp$/.test(path) ? [path.slice(1), 'image/webp']
    : path === '/candidates/2026-mayors.json' ? [path.slice(1), 'application/json'] : undefined;
  // Cleaned election-night timelines (rebuilt on sky-server while the CEC is still polled).
  const timeline = /^\/archive-2026\/(?:mayors|referendum|councils-index|cleaning-report|councils\/\d{5})\.json$/.test(path)
    ? [path.slice(1), 'application/json'] : undefined;
  const asset = assets.get(path) ?? timeline ?? research ?? shot ?? geography ?? roster ?? logo ?? brand ?? script ?? candidate;
  if (!asset || !['GET', 'HEAD'].includes(request.method ?? '')) {
    notFound(request, response);
    return;
  }
  const [file, contentType] = asset;
  try {
    const body = await readFile(`dist/${file}`);
    response.writeHead(200, {
      'Content-Type': contentType.startsWith('image/') ? contentType : `${contentType}; charset=utf-8`,
      'X-Content-Type-Options': 'nosniff',
      // Revalidate pages, scripts and data on every load so a deploy is visible at once through Cloudflare.
      'Cache-Control': noStore.has(file) ? 'no-store' : /\.(?:html|css|js|json|webmanifest)$/.test(file) ? 'no-cache' : 'public, max-age=3600',
    });
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch (error) {
    const missing = (optional.has(file) || Boolean(timeline ?? research ?? shot ?? geography ?? roster ?? logo ?? brand ?? script ?? candidate)) && (error as NodeJS.ErrnoException).code === 'ENOENT';
    if (missing) notFound(request, response);
    else response.writeHead(500).end('Build assets unavailable');
  }
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}`));
