import { readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { validate, statusNames } from '../src/replay.ts';
import type { Observation, Replay, Status } from '../src/replay.ts';

const [file, ...args] = process.argv.slice(2);
if (!file || args.some(arg => arg !== '--replace')) throw new Error('Usage: npm run record -- path/to/replay.json [--replace]');
const replay: Replay = JSON.parse(readFileSync(file, 'utf8'));
validate(replay);
const terminal = createInterface({ input: process.stdin, output: process.stdout });
const ask = async (label: string) => (await terminal.question(`${label}: `)).trim();

try {
  const source = await ask(`來源 (${replay.sources.map(item => item.id).join('/')})`);
  const targetInput = await ask('目標時間 (HH:MM)');
  const target = `${targetInput}:00`;
  const status = await ask(`狀態 (${Object.keys(statusNames).filter(key => key !== 'pending').join('/')})`) as Status;
  const screenTime = await ask('畫面時間 (HH:MM 或 HH:MM:SS，未確認留空)');
  const offset = await ask('影片位置 (秒，未知留空)');
  const panelLabel = await ask('票數欄選區原文 (未出現留空)');
  const note = await ask('備註 (缺漏時必填)');
  if (offset && !/^\d+$/.test(offset)) throw new Error('影片位置須為非負整秒');
  const entry: Observation = { source, target, status, screenTime: screenTime || undefined, offsetSeconds: offset ? Number(offset) : undefined, panelLabel: panelLabel || undefined, note: note || undefined };
  if (status === 'observed') {
    entry.votes = {};
    for (const candidate of replay.candidates) {
      const input = await ask(`${candidate} (未顯示留空)`);
      if (input && !/^\d+$/.test(input)) throw new Error('請輸入不含逗號的非負整數');
      if (input) entry.votes[candidate] = Number(input);
    }
  }
  const existing = replay.observations.findIndex(item => item.source === source && item.target === target);
  if (existing >= 0 && !args.includes('--replace')) throw new Error('取樣已存在；若要更正，使用 --replace');
  if (existing === -1) replay.observations.push(entry);
  else replay.observations[existing] = entry;
  validate(replay);
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(replay, null, 2)}\n`, { flag: 'wx' });
  try { renameSync(temp, file); } catch (error) { unlinkSync(temp); throw error; }
  console.log(`已記錄 ${source} / ${target}`);
} finally {
  terminal.close();
}
