// Public cleaned archive. All minutes are offsets from archive.start, inclusive.
export type Series = { t: number[]; votes: Record<string, number[]>; via?: string[] };
export type Race = {
  id: string; city: string; office: string; url?: string;
  candidates: { name: string; no?: number; party?: string }[];
  cec?: Series; median?: Series; channels: Record<string, Series>;
};
export type Archive = {
  start: string; lastMinute: number; screenEnd: number; sourceNames: Record<string, string>; races: Race[];
};
export type TimingRow = {
  id: string; label: string; kind: 'cec' | 'median' | 'screen' | 'api';
  first: number | null; last: number | null; count: number;
  gaps: [number, number][]; // inclusive missing minutes between first and last
  hit: number | null; votes: number | null; previous: number | null; // previous valid minute before hit
  delta: number | null; // CEC hit minus this hit, positive = earlier
  peak: number | null; // highest valid reading, including zero
  drops: number; // number of observed decreases
};
