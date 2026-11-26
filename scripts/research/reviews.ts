// Append-only review log. OCR output is a proposal; only reviews turn a frame into confirmed evidence.
// Every decision keeps reviewer identity, time and the value it replaced (correction trail).
//
// CLI:
//   node scripts/research/reviews.ts queue [--limit 20]                     list pending OCR proposals with frame paths + links
//   node scripts/research/reviews.ts add --frame ID --action confirm-panel --race RACE_ID \
//        --votes '蔣萬安=176712,陳時中=164185' --label 台北市 --reviewer human:NAME [--clock 16:59:57] [--note ...]
//   node scripts/research/reviews.ts import decisions.json --reviewer model:claude-opus-5-5
//   actions: confirm-panel | reject | set-clock | not-a-panel
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Frame, Population } from '../../src/capture-research.ts';

export type ReviewAction = 'confirm-panel' | 'reject' | 'set-clock' | 'not-a-panel';
export type Review = {
  id: string;
  frameId: string;
  at: string;
  reviewer: string;            // 'human:<name>' or 'model:<model-id>' — model reviews are never presented as human
  action: ReviewAction;
  raceId?: string;
  votes?: Record<string, number>;
  panelLabel?: string;         // tally panel label as written on screen
  screenClock?: string;
  note?: string;
  previous?: unknown;          // value before this decision (filled by applyReviews consumers / import)
};

export function validateReview(review: Review, population: Population): void {
  if (!/^[\w-]+\/[\w-]{11}\/\d+$/.test(review.frameId)) throw new Error(`Bad frame id ${review.frameId}`);
  if (!/^(human|model):\S+$/.test(review.reviewer)) throw new Error('reviewer must be human:<name> or model:<id>');
  if (!['confirm-panel', 'reject', 'set-clock', 'not-a-panel'].includes(review.action)) throw new Error(`Bad action ${review.action}`);
  if (review.screenClock !== undefined && !/^(?:[01]\d|2[0-4]):[0-5]\d(?::[0-5]\d)?$/.test(review.screenClock)) throw new Error(`Bad clock ${review.screenClock}`);
  if (review.action === 'set-clock' && !review.screenClock) throw new Error('set-clock needs --clock');
  if (review.action === 'confirm-panel' || review.action === 'reject') {
    const race = population.races.find(r => r.id === review.raceId);
    if (!race) throw new Error(`Unknown race ${review.raceId}`);
    if (review.action === 'confirm-panel') {
      if (!review.panelLabel?.trim()) throw new Error('confirm-panel needs the on-screen panel label');
      for (const [name, value] of Object.entries(review.votes ?? {})) {
        if (!race.candidates.some(c => c.name === name)) throw new Error(`${name} is not a candidate in ${race.id}`);
        if (!Number.isSafeInteger(value) || value < 0) throw new Error(`Bad vote count for ${name}`);
      }
    } else if (review.votes) throw new Error('reject must not carry votes');
  }
  if ((review.action === 'reject' || review.action === 'not-a-panel') && !review.note?.trim()) throw new Error(`${review.action} needs a note`);
}

export function applyReviews(frames: Frame[], reviews: Review[]): Frame[] {
  const byId = new Map(frames.map(frame => [frame.id, frame]));
  for (const review of [...reviews].sort((a, b) => a.at.localeCompare(b.at))) {
    const frame = byId.get(review.frameId);
    if (!frame) continue;
    (frame as Frame & { reviewIds?: string[] }).reviewIds = [...((frame as Frame & { reviewIds?: string[] }).reviewIds ?? []), review.id];
    if (review.screenClock) { frame.screenClock = review.screenClock; frame.screenClockBasis = 'reviewed'; frame.timeBasis = 'screen-clock'; frame.flags = frame.flags.filter(f => f !== 'clock-mismatch'); }
    if (review.action === 'not-a-panel') {
      for (const race of frame.races) if (race.status === 'panel-detected') { race.status = 'rejected'; delete race.votes; delete race.votesBasis; }
      frame.flags.push('reviewed-no-panel');
      continue;
    }
    if (review.action !== 'confirm-panel' && review.action !== 'reject') continue;
    let race = frame.races.find(r => r.raceId === review.raceId);
    if (!race) { race = { raceId: review.raceId!, status: 'rejected', evidence: ['added-by-review'] }; frame.races.push(race); }
    if (review.action === 'reject') { race.status = 'rejected'; delete race.votes; delete race.votesBasis; }
    else {
      race.status = 'confirmed-panel';
      race.votes = review.votes && Object.keys(review.votes).length ? review.votes : undefined;
      race.votesBasis = race.votes ? 'reviewed' : undefined;
      if (!race.votes) delete race.votes;
      if (!race.votesBasis) delete race.votesBasis;
      (race as typeof race & { panelLabel?: string; reviewer?: string }).panelLabel = review.panelLabel;
      (race as typeof race & { reviewer?: string }).reviewer = review.reviewer;
    }
  }
  return frames;
}

function parseVotesArg(text: string | undefined): Record<string, number> | undefined {
  if (!text) return undefined;
  return Object.fromEntries(text.split(',').filter(Boolean).map(pair => {
    const [name, value] = pair.split('=');
    if (!/^\d+$/.test(value ?? '')) throw new Error(`Votes must be plain integers: ${pair}`);
    return [name.trim(), Number(value)];
  }));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { argMap, readJson } = await import('./tools.ts');
  const { flags, positional } = argMap(process.argv.slice(2));
  const data = flags.get('data') ?? 'data/research/2022';
  const file = join(data, 'reviews.json');
  const population = readJson<Population>(join(data, 'population.json'));
  const store: { schema: 'tally-reviews/1'; reviews: Review[] } = existsSync(file) ? readJson(file) : { schema: 'tally-reviews/1', reviews: [] };
  const save = () => { const tmp = `${file}.${process.pid}.tmp`; writeFileSync(tmp, `${JSON.stringify(store, null, 1)}\n`); renameSync(tmp, file); };
  const nextId = () => `r${String(store.reviews.length + 1).padStart(5, '0')}`;
  const [command] = positional;
  if (command === 'queue') {
    const queue = JSON.parse(readFileSync(join(flags.get('dir') ?? 'scratch/research/2022', 'review-queue.json'), 'utf8')) as { id: string; file: string; slot?: string; screenClock?: string; races: { raceId: string; votes?: Record<string, number> }[] }[];
    const done = new Set(store.reviews.map(r => r.frameId));
    for (const item of queue.filter(q => !done.has(q.id)).slice(0, Number(flags.get('limit') ?? 20))) {
      const [, videoId, offset] = item.id.split('/');
      console.log(`${item.id}\t${item.screenClock ?? '?'}\t${item.file}\thttps://www.youtube.com/watch?v=${videoId}&t=${offset}s`);
      for (const race of item.races) console.log(`   ${race.raceId}\t${JSON.stringify(race.votes ?? {})}`);
    }
  } else if (command === 'add' || command === 'import') {
    const reviewer = flags.get('reviewer') ?? '';
    const incoming: Omit<Review, 'id' | 'at'>[] = command === 'add'
      ? [{ frameId: flags.get('frame')!, reviewer, action: flags.get('action') as ReviewAction, raceId: flags.get('race'), votes: parseVotesArg(flags.get('votes')), panelLabel: flags.get('label'), screenClock: flags.get('clock'), note: flags.get('note') }]
      : (JSON.parse(readFileSync(positional[1], 'utf8')) as Omit<Review, 'id' | 'at'>[]).map(r => ({ ...r, reviewer: r.reviewer ?? reviewer }));
    const at = new Date().toISOString();
    const accepted: Review[] = [];
    for (const item of incoming) {
      const review = Object.fromEntries(Object.entries({ id: nextId(), at, ...item }).filter(([, v]) => v !== undefined)) as Review;
      validateReview(review, population);
      const prior = store.reviews.filter(r => r.frameId === review.frameId && r.raceId === review.raceId).at(-1);
      if (prior) review.previous = { reviewId: prior.id, action: prior.action, votes: prior.votes, screenClock: prior.screenClock };
      store.reviews.push(review);
      accepted.push(review);
    }
    save();
    console.log(`recorded ${accepted.length} review(s) -> ${file}`);
  } else {
    console.error('Usage: reviews.ts queue|add|import ...');
    process.exit(1);
  }
}
