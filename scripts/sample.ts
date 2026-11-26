import { readFileSync } from 'node:fs';
import { screenSeconds, seconds, targets, timestamp, validate } from '../src/replay.ts';
import type { Replay } from '../src/replay.ts';

const [id, anchorTime, anchorOffset, file = 'data/replay.json'] = process.argv.slice(2);
if (!id || !anchorTime || !/^\d+$/.test(anchorOffset ?? '') || !Number.isSafeInteger(Number(anchorOffset))) {
  throw new Error('Usage: npm run sample -- SOURCE SCREEN_CLOCK VIDEO_SECONDS [path/to/replay.json]');
}
const replay: Replay = JSON.parse(readFileSync(file, 'utf8'));
validate(replay);
const source = replay.sources.find(candidate => candidate.id === id);
if (!source) throw new Error(`Unknown source: ${id}`);
const anchor = screenSeconds(anchorTime);
console.log('以下連結僅為此來源的定位提示；逐格核對時鐘，遇剪輯跳段重新對齊。');
for (const target of targets(replay)) {
  const offset = Number(anchorOffset) + seconds(target) - anchor;
  const entry = replay.observations.find(item => item.source === id && item.target === target);
  console.log(`${target}\t${entry?.status ?? 'pending'}\t${offset >= 0 ? timestamp(source, offset) : '早於影片起點'}`);
}
