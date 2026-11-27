import test from 'node:test';
import assert from 'node:assert/strict';
import { LunaRequestLimiter, readFrameWithLuna, resolveVisionReading } from '../scripts/research/luna-vision.ts';
import type { Race } from '../src/capture-research.ts';

const race = { id: 'taipei', kind: 'mayor', city: '臺北市', candidates: [{ name: '甲' }, { name: '乙' }, { name: '丙' }] } as Race;
const panel = { city: '台北市', locality: null, office: 'mayor', district: null, referendum: null,
  votes: [{ name: '甲', votes: 0 }, { name: '乙', votes: null }, { name: '丙', votes: 14 }] };
const reading = { clock: '16:04', panels: [panel] };

test('Luna vision preserves visible zero and rejects ambiguous or different contests', () => {
  const result = resolveVisionReading(reading, [race]);
  assert.equal(result.screenClock, '16:04');
  assert.deepEqual(result.panels[0].votes, { 甲: 0, 丙: 14 });
  assert.deepEqual(resolveVisionReading({ ...reading, panels: [panel, panel] }, [race]).panels, []);
  assert.deepEqual(resolveVisionReading(reading, [{ ...race, city: '新北市' }]).panels, []);
});

test('sends the whole image and strict JSON schema to CLIProxyAPI and checks resolved model', async () => {
  const gateway = { responses: 'http://localhost:8317/v1/responses', key: 'mock' };
  const mock: typeof fetch = async (url, options) => {
    assert.equal(url, gateway.responses);
    const body = JSON.parse(String(options?.body));
    assert.equal(body.model, 'gpt-6-luna');
    assert.equal(body.store, false);
    assert.equal(body.text.format.strict, true);
    assert.equal(body.input[0].content[1].image_url, 'data:image/jpeg;base64,AAECAw==');
    return Response.json({ model: 'gpt-6-luna', status: 'completed', output: [{ content: [{ type: 'output_text', text: JSON.stringify(reading) }] }] });
  };
  const bytes = Buffer.from([0, 1, 2, 3]);
  const result = await readFrameWithLuna(bytes, gateway, [race], mock);
  assert.deepEqual(result.panels[0].votes, { 甲: 0, 丙: 14 });
  await assert.rejects(readFrameWithLuna(bytes, gateway, [race], async () =>
    Response.json({ model: 'different-model', status: 'completed', output: [{ content: [{ type: 'output_text', text: '{}' }] }] })), /complete JSON/);
});

test('matches all local offices by official subject and refuses an ambiguous village', () => {
  const local = { ...race, kind: 'local', city: '花蓮縣', townships: ['秀林鄉', '景美村', '秀林鄉景美村'] } as Race;
  const races = [{ ...local, id: 'village', subject: 'V1' }, { ...local, id: 'township', subject: 'D1', townships: ['秀林鄉'] },
    { ...local, id: 'duplicate', subject: 'V1', townships: ['景美村', '新城鄉景美村'] }];
  const announcement = { ...panel, city: '花蓮', office: 'local', localOffice: 'village-leader', locality: '花蓮縣秀林鄉景美村' };
  assert.deepEqual(resolveVisionReading({ clock: null, panels: [announcement] }, races).panels.map(result => result.raceId), ['village']);
  assert.deepEqual(resolveVisionReading({ clock: null, panels: [{ ...announcement, locality: '景美村' }] }, races).panels, []);
});

test('recognizes the constitutional referendum as separate national data', () => {
  const referendum = { ...race, id: 'referendum', kind: 'referendum', areaCode: '01', candidates: [{ name: '同意' }, { name: '不同意' }] } as Race;
  const referendumPanel = { ...panel, city: null, office: 'referendum', referendum: 1, votes: [{ name: '同意', votes: 429 }] };
  assert.deepEqual(resolveVisionReading({ clock: null, panels: [referendumPanel] }, [race, referendum]).panels[0]?.votes, { 同意: 429 });
});

test('limits concurrent Luna requests and spaces their starts', async () => {
  const limiter = new LunaRequestLimiter({ maxConcurrent: 2, minIntervalMs: 10 });
  let active = 0;
  let peak = 0;
  const starts: number[] = [];
  const results = await Promise.all(Array.from({ length: 6 }, (_, index) => limiter.run(async () => {
    starts.push(Date.now());
    active++;
    peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 15));
    active--;
    return index;
  })));
  assert.deepEqual(results, [0, 1, 2, 3, 4, 5]);
  assert.ok(peak <= 2);
  assert.ok(starts.slice(1).every((start, index) => start - starts[index] >= 8));
});
