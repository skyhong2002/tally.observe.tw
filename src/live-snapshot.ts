export type LiveReading = { source: string; raceId: string; capturedAt: string; screenClock?: string; replayClock?: string; videoId?: string; offsetSeconds?: number; framePath?: string; votes: Record<string, number>; decreased?: string[] };
export type LiveSnapshot = { election: string; recognizer?: string; mode: 'live' | 'replay'; generatedAt: string;
  /** Set when capture has ended and this snapshot is frozen as the archive (no staleness warnings). */
  archivedAt?: string; scheduledStart?: string; pending: number; deferred?: number;
  sources: { id: string; name: string; state: 'waiting' | 'connecting' | 'capturing' | 'gap' | 'stopped'; lastCapture?: string; reason?: string; frames: number; analyzed: number; errors: number }[];
  contests: { id: string; label: string; choices: string[] }[]; latest: LiveReading[]; samples: LiveReading[];
  analysis?: { model: string; requests: number; completed: number; errors: number; averageLatencyMs?: number; costBasis: string } };
