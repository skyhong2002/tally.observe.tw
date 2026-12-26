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

/** Count clear seats in a tied district. Leave the area neutral if the unresolved seats could erase the lead. */
export function councilPartyLead(districts: {
  rows: readonly CandidateRow[]; seats: number; candidates: Record<string, { party: string; no?: number }>;
}[]) {
  const counts = new Map<string, number>();
  let total = 0, unresolved = 0;
  for (const { rows, seats, candidates } of districts) {
    if (!seats || !rows[seats - 1]?.votes) continue;
    const winners = markWinners(rows, seats).filter(row => row.elected);
    total += seats;
    unresolved += seats - winners.length;
    for (const row of winners) {
      const party = row.officialParty ?? candidates[row.name]?.party
        ?? Object.values(candidates).find(candidate => row.no !== undefined && candidate.no === row.no)?.party ?? '';
      counts.set(party, (counts.get(party) ?? 0) + 1);
    }
  }
  const [first, second] = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  if (!first) return;
  const gap = first[1] - (second?.[1] ?? 0);
  if (gap <= unresolved) return;
  return { party: first[0], margin: gap / total / 2 };
}
