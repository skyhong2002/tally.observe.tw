import type { CandidateRow } from './live-board.ts';

export type CouncilRow = CandidateRow & { elected: boolean };

/**
 * Mark the top `seats` candidates (by median votes, as `summarizeRace` sorted them) as inside the winning line.
 * Nobody is marked before any votes are shown, or when seats are unknown.
 */
export function markWinners(rows: readonly CandidateRow[], seats: number): CouncilRow[] {
  const cutoff = rows[seats - 1]?.votes;
  const tied = cutoff && cutoff === rows[seats]?.votes;
  return rows.map((row, index) => ({ ...row, elected: index < seats && (row.votes ?? 0) > 0 && !(tied && row.votes === cutoff) }));
}
