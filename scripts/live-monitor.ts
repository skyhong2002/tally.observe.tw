import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import { join, resolve } from 'node:path';
import { aggregateFrames, convergenceHistory, samplingDecision, summarizeSources } from '../src/aggregation.ts';
import type { SamplingPolicy } from '../src/aggregation.ts';
import { CorrectionStore, type ObservationFrame } from '../src/corrections.ts';
import { indexCatalog, matchPanel, type Campaign, type Contest, type Reading } from '../src/tally.ts';

const run = promisify(execFile);
type MonitorConfig = Campaign & { sources: Array<NonNullable<Campaign['sources']>[number] & { streamUrl?: string }> };
type LunaResponse = { id?: string; model?: string; status?: string; output?: Array<{ content?: Array<{ type: string; text?: string }> }>; usage?: { input_tokens?: number; output_tokens?: number; total_tokens?: number } };
const args = process.argv.slice(2);
const option = (name: string, fallback: string) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const once = args.includes('--once');
const configPath = resolve(option('--config', 'config/2026.json'));
const statePath = resolve(option('--state', 'scratch/live/state.json'));
const aggregationPath = resolve(statePath, '..', 'aggregation.json');
const config = JSON.parse(await readFile(configPath, 'utf8')) as MonitorConfig;
const contests = JSON.parse(await readFile(resolve(config.catalog), 'utf8')) as Contest[];
const catalog = indexCatalog(contests);
const frameDirectory = resolve(statePath, '..', 'frames');
await mkdir(frameDirectory, { recursive: true });

if (!config.sources.length) throw new Error('No sources configured; add streamUrl entries to the campaign config');

const sampling: SamplingPolicy = config.sampling ?? {
  baseSeconds: config.seconds,
  convergedSeconds: Math.max(config.seconds, 30),
  maxSeconds: 120,
  stableRuns: 3,
  shareDelta: 0.01,
  minimumSources: 2,
};

async function persist(path: string, value: unknown) {
  const temporary = `${path}.${process.pid}.tmp`;
  await mkdir(resolve(path, '..'), { recursive: true });
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });
  try { await rename(temporary, path); } catch (error) { await unlink(temporary).catch(() => undefined); throw error; }
}

async function capture(source: MonitorConfig['sources'][number], at: string) {
  if (!source.streamUrl) throw new Error(`${source.id} has no streamUrl`);
  const id = `${source.id}-${at.replace(/[^0-9]/g, '')}`;
  const imagePath = resolve(frameDirectory, `${id}.jpg`);
  await run('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', source.streamUrl,
    '-frames:v', '1', '-vf', 'scale=1280:-2', '-q:v', '3', imagePath], { timeout: 25_000 });
  return { id, source, imagePath };
}

function lunaGateway() {
  const directory = join(homedir(), '.config', 'ai-gateway');
  const configured = process.env.TALLY_CLIPROXY_BASE_URL ??
    (JSON.parse(readFileSync(join(directory, 't3-client.json'), 'utf8')) as { baseUrl: string }).baseUrl;
  const key = readFileSync(process.env.TALLY_CLIPROXY_KEY_FILE ?? join(directory, 't3-client.key'), 'utf8').trim();
  if (!key) throw new Error('Missing CLIProxyAPI client key');
  const endpoint = new URL(configured);
  endpoint.pathname = endpoint.pathname.replace(/\/$/, '').replace(/\/v1$/, '') + '/v1/responses';
  return { endpoint: endpoint.href, key };
}

function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1] ?? text;
  const start = fenced.indexOf('{');
  const end = fenced.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Vision response did not contain JSON');
  return JSON.parse(fenced.slice(start, end + 1));
}

async function recognize(imagePath: string): Promise<Reading | null> {
  const gateway = lunaGateway();
  const model = process.env.TALLY_LUNA_MODEL ?? config.vision?.model ?? 'gpt-6-luna';
  const image = (await readFile(imagePath)).toString('base64');
  const prompt = 'Read the election tally panel in this image. Return JSON only: {"county":"...","category":"...","district":"...","rows":[{"name":"...","votes":123}]}. Use the exact visible Chinese text. If no complete tally panel is visible, return null.';
  const response = await fetch(gateway.endpoint, { method: 'POST', signal: AbortSignal.timeout(45_000),
    headers: { Authorization: `Bearer ${gateway.key}`, 'content-type': 'application/json' }, body: JSON.stringify({
      model, store: false, reasoning: { effort: 'none' }, max_output_tokens: 1200,
      input: [{ role: 'user', content: [{ type: 'input_text', text: prompt }, { type: 'input_image', image_url: `data:image/jpeg;base64,${image}`, detail: 'high' }] }],
      text: { format: { type: 'json_schema', name: 'broadcast_tally', strict: true, schema: {
        type: 'object', additionalProperties: false, required: ['county', 'category', 'district', 'rows'],
        properties: { county: { type: ['string', 'null'] }, category: { type: ['string', 'null'] }, district: { type: ['string', 'null'] },
          rows: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'votes'], properties: { name: { type: 'string' }, votes: { type: ['integer', 'null'] } } } } },
      } } },
    }) });
  if (!response.ok) throw new Error(`GPT-6 Luna HTTP ${response.status}`);
  const body = await response.json() as LunaResponse;
  const text = body.output?.flatMap(item => item.content ?? []).find(item => item.type === 'output_text')?.text;
  if (body.status !== 'completed' || !text || (body.model && !body.model.startsWith(model))) throw new Error('GPT-6 Luna did not return a complete JSON response');
  const value = extractJson(text) as { county?: string | null; category?: string | null; district?: string | null; rows?: Array<{ name: string; votes: number | null }> };
  if (!value.county || !value.category || !value.district || !value.rows?.length) return null;
  return matchPanel(catalog, { ...value, rows: value.rows.filter(row => row.votes !== null) });
}

let store: CorrectionStore;
try { store = new CorrectionStore(JSON.parse(await readFile(statePath, 'utf8'))); }
catch { store = new CorrectionStore(); }

function aggregateSnapshot() {
  const snapshot = store.snapshot();
  const aggregates = aggregateFrames(snapshot.frames);
  const history = convergenceHistory(aggregates, sampling.minimumSources);
  const decision = samplingDecision(history, sampling);
  return {
    version: 1,
    status: 'collecting' as const,
    generatedAt: new Date().toISOString(),
    frameCount: snapshot.frames.length,
    sourceCount: new Set(snapshot.frames.map(frame => frame.source)).size,
    sources: summarizeSources(snapshot.frames, Object.fromEntries(config.sources.map(source => [source.id, source.label]))),
    aggregates,
    sampling: decision,
    openFindingCount: snapshot.findings.filter(finding => finding.status === 'open').length,
    correctionCount: snapshot.corrections.length,
  };
}

async function cycle() {
  const capturedAt = new Date().toISOString();
  const results = await Promise.all(config.sources.map(async source => {
    try {
      const captured = await capture(source, capturedAt);
      let reading: Reading | null = null;
      try { reading = await recognize(captured.imagePath); } catch (error) { console.error(`[${source.id}] recognition: ${String(error)}`); }
      const frame: ObservationFrame = { id: captured.id, source: source.id, capturedAt, imagePath: captured.imagePath, reading };
      return frame;
    } catch (error) {
      console.error(`[${source.id}] capture: ${String(error)}`);
      return { id: `${source.id}-${capturedAt.replace(/[^0-9]/g, '')}`, source: source.id, capturedAt, imagePath: '', reading: null } satisfies ObservationFrame;
    }
  }));
  for (const frame of results) store.addFrame(frame);
  const snapshot = store.snapshot();
  await persist(statePath, snapshot);
  await persist(aggregationPath, aggregateSnapshot());
  await persist(resolve(statePath, '..', 'review-queue.json'), { generatedAt: new Date().toISOString(), findings: snapshot.findings.filter(finding => finding.status === 'open'),
    frames: snapshot.frames.filter(frame => snapshot.findings.some(finding => finding.status === 'open' && finding.frameId === frame.id)) });
  console.log(`captured ${results.length}; open findings ${snapshot.findings.filter(finding => finding.status === 'open').length}`);
}

await cycle();
if (!once) {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const loop = async () => {
    while (!stopped) {
      const latest = aggregateSnapshot().sampling.intervalSeconds;
      await new Promise<void>(resolveTimer => { timer = setTimeout(resolveTimer, latest * 1000); });
      if (stopped) break;
      await cycle().catch(error => console.error(String(error)));
    }
  };
  process.once('SIGINT', () => { stopped = true; if (timer) clearTimeout(timer); process.exit(0); });
  void loop();
}
