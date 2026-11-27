export type LiveReading = {
  source: string;
  raceId: string;
  capturedAt: string;
  screenClock?: string;
  replayClock?: string;
  videoId?: string;
  offsetSeconds?: number;
  sha256?: string;
  framePath?: string;
  votes: Record<string, number>;
  decreased?: string[];
};

export type LiveSnapshot = {
  election: string;
  recognizer?: 'gpt-6-luna' | 'legacy-ocr';
  mode: 'live' | 'replay';
  generatedAt: string;
  scheduledStart?: string;
  pending: number;
  deferred?: number;
  sources: {
    id: string;
    name: string;
    state: 'waiting' | 'connecting' | 'capturing' | 'gap' | 'stopped';
    lastCapture?: string;
    reason?: string;
    frames: number;
    analyzed: number;
    errors: number;
  }[];
  contests: { id: string; label: string; choices: string[] }[];
  latest: LiveReading[];
  samples: LiveReading[];
  analysis?: {
    model: string;
    requests: number;
    completed: number;
    errors: number;
    averageLatencyMs?: number;
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    estimatedCostUsd?: number;
    costBasis: string;
  };
};

// Each source must have a complete panel in the same 10-minute capture bucket.
export function compareLiveSamples(samples: LiveReading[], choices: string[], candidate: string) {
  const groups = new Map<string, Map<string, { reading: LiveReading; total: number }>>();
  if (!choices.includes(candidate)) return [];
  for (const reading of samples) {
    if (!choices.every(choice => Object.hasOwn(reading.votes, choice))) continue;
    const total = choices.reduce((sum, choice) => sum + reading.votes[choice], 0);
    const bucket = reading.capturedAt.slice(0, 15);
    if (total <= 0) continue;
    const group = groups.get(bucket) ?? new Map();
    const previous = group.get(reading.source);
    if (!previous || previous.reading.capturedAt < reading.capturedAt) group.set(reading.source, { reading, total });
    groups.set(bucket, group);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b)).flatMap(([bucket, readings]) => {
    if (readings.size < 2) return [];
    const group = [...readings.values()];
    const mean = group.reduce((sum, { total }) => sum + total, 0) / group.length;
    const max = Math.max(...group.map(({ total }) => total));
    return group.map(({ reading, total }) => ({
      at: `${bucket}0:00Z`, source: reading.source, ratio: total / mean, total, votes: reading.votes[candidate],
      share: reading.votes[candidate] / total, leads: total === max,
    }));
  });
}

export function isLiveFramePath(path: string) {
  return /^frames\/[\w-]+\/(?:stream-[a-zA-Z0-9]+\/\d{8}|[\dTZ-]+)\.jpg$/.test(path);
}
