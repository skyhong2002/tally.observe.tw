import test from 'node:test';
import assert from 'node:assert/strict';
import { readFrameWithLuna, resolveVisionReading } from '../scripts/research/luna-vision.ts';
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
  const result = await readFrameWithLuna(bytes, gateway, [race], undefined, mock);
  assert.deepEqual(result.panels[0].votes, { 甲: 0, 丙: 14 });
  await assert.rejects(readFrameWithLuna(bytes, gateway, [race], undefined, async () =>
    Response.json({ model: 'different-model', status: 'completed', output: [{ content: [{ type: 'output_text', text: '{}' }] }] })), /complete JSON/);
});
