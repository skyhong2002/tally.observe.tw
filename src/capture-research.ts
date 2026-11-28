// Shared, browser-safe types and pure helpers for the multi-source tally research.
// Everything here must stay free of Node APIs so the static site can import it.

export type RaceKind = 'mayor' | 'council';
export type Race = {
  id: string;               // e.g. "2022-C1-63000" (head) or "2022-T1-T1-63000-01" (council district)
  kind: RaceKind | 'local' | 'referendum';
  subject: string;          // CEC subject id: C1 直轄市長, C2 縣市長, T1 直轄市議員, T2 縣市議員
  legislatorType: string;   // CEC legislator_type_id; "00" for heads, T1 區域, T2 平地原住民, T3 山地原住民
  legislatorDesc: string | null;
  themeId: string;
  themeName: string;
  voteDate: string;         // YYYY-MM-DD as published by CEC
  city: string;             // CEC area_name of the city/county, e.g. 臺北市
  cityCode: string;         // `${prv_code}_${city_code}`
  district: string | null;  // council electoral district label, e.g. 第01選舉區; null for heads
  areaCode: string;         // CEC area_code ("00" for heads)
  townships: string[];      // 鄉鎮市區 inside a council district (never used as a race label)
  seats: number;
  candidates: { no: number; name: string; party: string; rawName?: string }[];  // rawName: CEC spelling when it used @HEX@ codes
};

export type Population = {
  schema: 'tally-population/1';
  election: string;
  retrievedAt: string;
  sourceBase: string;
  themes: { subject: string; legislatorType: string; themeId: string; themeName: string; voteDate: string; url: string }[];
  rawFiles: { url: string; sha256: string; bytes: number }[];
  remarks: { themeId: string; remarks: string }[];
  races: Race[];
};

export type SourceKind = 'official-stream' | 'tv-news-stream' | 'online-media-stream' | 'media-website' | 'official-website';
export type AvailabilityTier = 'link-found' | 'playable' | 'programmatic' | 'sampled' | 'unavailable';
export type SourceVideo = {
  videoId: string;
  url: string;
  title: string;
  channel: string;
  channelId: string;
  uploadDate: string;           // YYYYMMDD from platform metadata
  liveStatus: string;           // was_live / not_live / is_live ...
  releaseTimestamp: number | null;  // platform-reported live start (UTC seconds); a hint only, never evidence
  durationSeconds: number;
  maxHeight: number | null;
  checkedAt: string;
  tier: AvailabilityTier;
  note?: string;
};
export type ResearchSource = {
  id: string;
  name: string;
  publisher: string;
  kind: SourceKind;
  videos: SourceVideo[];
  limitations: string[];
};

export type TimeBasis = 'screen-clock' | 'metadata-estimate' | 'none';
export type FrameRaceStatus =
  | 'panel-detected'        // OCR saw this race's label/candidates next to numbers (proposal only)
  | 'mention-only'          // names/labels without vote numbers (ticker, headline, winner list)
  | 'confirmed-panel'       // reviewer confirmed a vote panel for exactly this race
  | 'rejected';             // reviewer rejected the OCR proposal (wrong race, ad, % only, ...)

export type FrameRace = {
  raceId: string;
  status: FrameRaceStatus;
  evidence: string[];       // matched OCR tokens (label / names)
  votes?: Record<string, number>;          // proposals or reviewed values, keyed by candidate name
  votesBasis?: 'ocr-proposal' | 'vision-proposal' | 'reviewed';
};

export type Frame = {
  id: string;               // `${source}/${videoId}/${offset}`
  source: string;
  videoId: string;
  offsetSeconds: number;
  capturedAt: string;       // our UTC time when the frame was extracted
  screenClock?: string;     // as read on screen (HH:MM or HH:MM:SS)
  screenClockBasis?: 'ocr' | 'reviewed';
  estimatedTime?: string;   // Asia/Taipei HH:MM:SS from release timestamp + offset (hint)
  timeBasis: TimeBasis;
  slot?: string;            // grid target HH:MM:SS the frame was assigned to
  races: FrameRace[];
  flags: string[];          // e.g. 'no-text', 'clock-mismatch', 'ocr-failed'
  declaredSources?: string[]; // tally-source text printed on screen (e.g. 票數來源 自行計票); raw OCR text
};

export const CLOCK_PATTERN = /(?<![\d:])([01]?\d|2[0-3])\s*[:：]\s*([0-5]\d)(?:\s*[:：]\s*([0-5]\d))?(?![\d:])/;

export function readClock(text: string): string | undefined {
  const match = CLOCK_PATTERN.exec(text);
  if (!match) return undefined;
  const parts = [match[1].padStart(2, '0'), match[2], match[3]].filter(Boolean);
  return parts.join(':');
}

// Parse a vote count as broadcast: "17萬6712", "1万1660", "235,123", "4925". Returns undefined when unsure.
export function parseVotes(raw: string): number | undefined {
  const text = raw.replace(/[\s,，]/g, '').replace(/万/g, '萬');
  let match = /^(\d{1,4})萬(\d{4})$/.exec(text);
  if (match) return Number(match[1]) * 10000 + Number(match[2]);
  match = /^(\d{1,4})萬$/.exec(text);
  if (match) return Number(match[1]) * 10000;
  if (/^\d{1,7}$/.test(text)) return Number(text);
  return undefined;
}

export function taipeiTime(utcSeconds: number): string {
  return new Date((utcSeconds + 8 * 3600) * 1000).toISOString().slice(11, 19);
}

export function clockSeconds(clock: string): number {
  const [h, m, s = 0] = clock.split(':').map(Number);
  return h * 3600 + m * 60 + s;
}

// Formats seconds since local midnight without wrapping, so election night can run past 24:00 (e.g. "24:05:00").
export function formatClock(total: number): string {
  const h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, s = total % 60;
  return [h, m, s].map(v => String(v).padStart(2, '0')).join(':');
}

// Clocks read before 06:00 belong to the same election night and are shifted past 24:00.
export function nightClock(clock: string): string {
  const [h, ...rest] = clock.split(':');
  return Number(h) < 6 ? [String(Number(h) + 24), ...rest].join(':') : clock;
}

export function gridTargets(start: string, end: string, step: number): string[] {
  const out: string[] = [];
  for (let t = clockSeconds(start); t <= clockSeconds(end); t += step) out.push(formatClock(t));
  return out;
}

// Slot assignment keeps the POC rule: a frame belongs to target T when its clock lies in [T-step/2, T+step/2).
// Minute-only clocks must fit the whole minute inside the window.
export function slotFor(clock: string, targets: string[], step: number): string | undefined {
  const minuteOnly = clock.split(':').length === 2;
  const value = clockSeconds(clock);
  return targets.find(target => {
    const delta = value - clockSeconds(target);
    return delta >= -step / 2 && delta + (minuteOnly ? 59 : 0) < step / 2;
  });
}

export function normalizePlace(text: string): string {
  return text.replace(/臺/g, '台');
}

export type Coverage = {
  schema: 'tally-coverage/1';
  generatedAt: string;
  window: { start: string; end: string; stepSeconds: number; timezone: string };
  denominators: { mayorRaces: number; mayorRacesOnElectionDay: number; councilDistricts: number; sources: number; slotsPerSource: number };
  bySource: {
    source: string;
    framesCaptured: number;
    framesWithClock: number;
    slotsWithFrames: number;
    mayorRacesDetected: number;
    mayorRacesConfirmed: number;
    councilDistrictsDetected: number;
    councilDistrictsConfirmed: number;
  }[];
  byRace: { raceId: string; kind: Race['kind']; sourcesDetected: string[]; sourcesConfirmed: string[]; slotsDetected: number; slotsConfirmed: number }[];
  totals: { mayorRacesDetectedAny: number; mayorRacesConfirmedAny: number; councilDistrictsDetectedAny: number; councilDistrictsConfirmedAny: number };
};
