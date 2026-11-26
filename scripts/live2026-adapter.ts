import { statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { isWebSourceId, webSources } from '../src/web-tally.ts';
import { readJson, taipei, writeJson } from './live2026-ops.ts';
import type { Request } from './live2026-ops.ts';
import { captureWebTally } from './web-tally.ts';
import { captureFrame, resolveStream } from './research/live.ts';

function retryDelay(header: string | null | undefined, capturedAt: string): number {
  if (!header) return 0;
  const seconds = /^\d+$/.test(header)
    ? Number(header)
    : Math.ceil((Date.parse(header) - Date.parse(capturedAt)) / 1000);
  return Number.isSafeInteger(seconds) && seconds > 0 ? Math.min(seconds, 86_400) : 0;
}

async function captureBroadcast(request: Request, evidenceDir: string) {
  const url = new URL(request.source.url!);
  const videoId = url.hostname === 'www.youtube.com' && url.pathname === '/watch'
    ? url.searchParams.get('v')
    : url.hostname === 'youtu.be' ? url.pathname.slice(1) : null;
  if (url.protocol !== 'https:' || !videoId || !/^[\w-]{11}$/.test(videoId)) {
    return { status: 'missing', note: '尚未提供可辨識的 YouTube 場次網址', evidence: [] };
  }
  const started = Date.now();
  const captureTime = () => Math.max(1, request.timeoutMs - (Date.now() - started) - 150);
  try {
    const stream = await resolveStream([{ type: 'video', videoId }], captureTime());
    if (stream.liveStatus !== 'is_live') {
      return { status: stream.liveStatus === 'is_upcoming' ? 'not-started' : 'ended', evidence: [] };
    }
    const at = Date.now();
    const frame = 'frame.jpg';
    const proof = await captureFrame(['-i', stream.manifest], join(evidenceDir, frame), captureTime());
    const observedAt = taipei(at);
    const manifest = 'provenance.json';
    writeJson(join(evidenceDir, manifest), {
      videoId: stream.videoId, watchUrl: url.href, observedAt, clock: 'local-capture',
      platformStartedAt: stream.releaseTimestamp ? new Date(stream.releaseTimestamp * 1000).toISOString() : null,
      ...proof,
    });
    return { status: 'captured', observedAt, evidence: [frame, manifest] };
  } catch (error) {
    const message = String((error as Error).message);
    const expectedStart = message.includes('broadcast not started');
    const note = message.includes('requires authentication')
      ? 'YouTube 要求登入驗證；匿名採集未取得畫面'
      : '此刻無可擷取的原生直播畫面';
    return { status: expectedStart ? 'not-started' : 'unavailable', note, evidence: [] };
  }
}

async function capture(request: Request, evidenceDir: string) {
  const { source, phase } = request;
  const evidence: string[] = [];
  if (phase === 'recover') {
    return { status: 'missing', note: '補取需確認當時的回放定位或版本化資料', evidence };
  }
  if (source.kind === 'broadcast' && source.url) return captureBroadcast(request, evidenceDir);
  if (source.kind !== 'website' || !isWebSourceId(source.id) ||
      webSources[source.id].year !== 2026 || webSources[source.id].pageUrl !== source.url) {
    return { status: 'missing', note: '此來源尚未接入已查證的取樣程式', evidence };
  }

  const observation = await captureWebTally(source.id, '台北市', {
    directory: evidenceDir, timeoutMs: request.timeoutMs,
  });
  const manifest = relative(evidenceDir, join(process.cwd(), observation.evidencePath));
  const raw = join(dirname(manifest), 'response.raw');
  evidence.push(manifest);
  if (statSync(join(evidenceDir, raw), { throwIfNoEntry: false })?.size) evidence.push(raw);
  const parsed = 'observation.json';
  writeJson(join(evidenceDir, parsed), { ...observation, evidencePath: manifest });
  evidence.push(parsed);

  const pollSeconds = 'recommendedPollSeconds' in observation ? observation.recommendedPollSeconds ?? 0 : 0;
  const retryAfterSeconds = Math.max(pollSeconds, retryDelay(observation.response?.retryAfter, observation.capturedAt));
  if (observation.status === 'observed') {
    return { status: 'captured', observedAt: taipei(Date.parse(observation.capturedAt)), evidence, retryAfterSeconds };
  }
  const status = observation.status === 'not-started' ? 'not-started'
    : observation.status === 'unavailable' ? 'unavailable' : 'missing';
  const note = 'reason' in observation ? observation.reason : observation.status;
  return { status, note, evidence, retryAfterSeconds };
}

const requestPath = process.argv[2];
const request = readJson<Request>(requestPath);
if (request.version !== 1 || request.mode !== 'live' || request.evidenceDir !== 'evidence') {
  throw new Error('無法辨識正式採集請求');
}
console.log(JSON.stringify(await capture(request, join(dirname(requestPath), 'evidence'))));
