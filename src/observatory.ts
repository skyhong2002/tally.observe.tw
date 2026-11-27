import type { LiveSnapshot } from './live-monitor.ts';

export type Year = '2020' | '2022' | '2026';
export type Reading = {
  source: string;
  time: string;
  votes: Record<string, number>;
  evidence?: string;
  evidenceLabel?: string;
  screenClock?: string;
  capturedAt?: string;
};
export type Slot = { time: string; readings: Reading[] };
export type Result = { votes: Record<string, number>; url: string };
export type Contest = { id: string; label: string; choices: string[]; slots: Slot[]; latest?: Reading[]; official?: Result };
export type Edition = {
  year: Year;
  date: string;
  sourceNames: Record<string, string>;
  contests: Contest[];
  status: string;
  timeLabel: string;
  sources?: LiveSnapshot['sources'];
};

export type PresidentArchive = {
  electionDate: string;
  sources: { id: string; name: string }[];
  official: Result;
  slots: { time: string; archiveUrl: string; readings: { sourceId: string; recordedAt: string; votes: Record<string, number> }[] }[];
};
export type Official2020 = {
  counties: Record<string, Record<string, number>>;
  districts: { name: string; candidates: { name: string; votes: number }[] }[];
  parties: { name: string; votes: number }[];
};

export const taipeiTime = (timestamp: string) => new Date(Date.parse(timestamp) + 8 * 3600_000).toISOString().slice(11, 19);

export function make2020(archive: PresidentArchive, official: Official2020): Edition {
  function result(id: string, label: string, votes: Result['votes'], url: string): Contest {
    return { id, label, choices: Object.keys(votes), official: { votes, url }, slots: [] };
  }
  const president = result('president', '總統・全臺', archive.official.votes, archive.official.url);
  president.slots = archive.slots.map(slot => ({
    time: slot.time,
    readings: slot.readings.map(row => ({ source: row.sourceId, time: row.recordedAt, votes: row.votes, evidence: slot.archiveUrl, evidenceLabel: '原始登錄' })),
  }));
  const legislature = 'https://web.cec.gov.tw/central/article/30477';
  return {
    year: '2020', date: archive.electionDate, timeLabel: '登錄時間', status: '歷史回放・每十分鐘一格',
    sourceNames: Object.fromEntries(archive.sources.map(source => [source.id, source.name])),
    contests: [president,
      ...Object.entries(official.counties).map(([county, votes]) => result(county, `總統・${county}`, votes, archive.official.url)),
      ...official.districts.map(district => result(district.name, `立委・${district.name}`, Object.fromEntries(district.candidates.map(c => [c.name, c.votes])), legislature)),
      result('party', '全國不分區・政黨票', Object.fromEntries(official.parties.map(party => [party.name, party.votes])), legislature),
    ],
  };
}

export function make2022(snapshot: LiveSnapshot | undefined, official: Result): Edition {
  const slots: Slot[] = Array.from({ length: 6 }, (_, index) => ({ time: `16:${index}0`, readings: [] }));
  const choices = ['陳時中', '黃珊珊', '蔣萬安'];
  const reading = (item: LiveSnapshot['latest'][number]): Reading => ({
    source: item.source, time: item.screenClock!, votes: item.votes, capturedAt: item.capturedAt,
    evidence: item.videoId ? `https://www.youtube.com/watch?v=${encodeURIComponent(item.videoId)}&t=${item.offsetSeconds ?? 0}s` : undefined,
    evidenceLabel: '原始回放',
  });
  const withinHour = (item: LiveSnapshot['latest'][number]) => /^16:[0-5]\d(?::[0-5]\d)?$/.test(item.screenClock ?? '');
  for (const entry of snapshot?.samples.filter(withinHour) ?? []) {
    const bucket = Number(entry.screenClock!.slice(3, 4));
    slots[bucket].readings.push(reading(entry));
  }
  return {
    year: '2022', date: '2022-11-26', timeLabel: '畫面鐘',
    status: snapshot ? `${snapshot.sources.every(source => source.state === 'stopped') ? '演練已結束' : Date.now() - Date.parse(snapshot.generatedAt) > 20_000 ? '演練資料更新延遲' : '即時演練'}・每 5 秒截圖・${snapshot.recognizer === 'gpt-6-luna' ? 'GPT-6 Luna 讀圖待複核' : '舊版 OCR 待複核'}・更新於 ${taipeiTime(snapshot.generatedAt)}`
      : '等候即時演練・每 5 秒截圖',
    sourceNames: Object.fromEntries(snapshot?.sources.map(source => [source.id, source.name]) ?? []), sources: snapshot?.sources,
    contests: [{ id: 'taipei-mayor', label: '臺北市長・畫面主要三位候選人', choices, official, slots,
      latest: snapshot?.latest.filter(withinHour).map(reading) ?? [] }],
  };
}

export function make2026(snapshot: LiveSnapshot): Edition {
  const sourceNames = Object.fromEntries(snapshot.sources.map(source => [source.id, source.name]));
  const scheduled = snapshot.scheduledStart && Date.parse(snapshot.scheduledStart) > Date.now();
  const status = scheduled ? `預定 ${taipeiTime(snapshot.scheduledStart!)} 開始採集`
    : `${Date.now() - Date.parse(snapshot.generatedAt) > 45_000 ? '資料更新延遲・' : ''}${snapshot.recognizer === 'gpt-6-luna' ? 'GPT-6 Luna・' : ''}快照更新於 ${taipeiTime(snapshot.generatedAt)}・待辨識 ${snapshot.pending} 張`;
  const reading = (item: LiveSnapshot['latest'][number]): Reading => {
    const video = item.videoId ? new URL('https://www.youtube.com/watch') : undefined;
    if (video) {
      video.searchParams.set('v', item.videoId!);
      if (item.offsetSeconds !== undefined) video.searchParams.set('t', `${item.offsetSeconds}s`);
    }
    return { source: item.source, time: taipeiTime(item.capturedAt), screenClock: item.screenClock, votes: item.votes,
      evidence: video?.href, evidenceLabel: '原始影片', capturedAt: item.capturedAt };
  };
  return {
    year: '2026', date: snapshot.election, status, sourceNames, sources: snapshot.sources, timeLabel: '擷取時間',
    contests: snapshot.contests.map(contest => {
      const buckets = new Map<number, Reading[]>();
      for (const item of snapshot.samples) {
        if (item.raceId !== contest.id) continue;
        const bucket = Math.floor(Date.parse(item.capturedAt) / 600_000) * 600_000;
        if (!Number.isFinite(bucket)) continue;
        const rows = buckets.get(bucket) ?? [];
        rows.push(reading(item));
        buckets.set(bucket, rows);
      }
      const times = [...buckets.keys()];
      const slots: Slot[] = [];
      for (let stamp = Math.min(...times), end = Math.max(...times); stamp <= end; stamp += 600_000) {
        slots.push({ time: taipeiTime(new Date(stamp).toISOString()).slice(0, 5), readings: buckets.get(stamp) ?? [] });
      }
      return { ...contest, slots,
        latest: snapshot.latest.filter(item => item.raceId === contest.id).map(reading) };
    }),
  };
}

export function completeTotal(reading: Reading, choices: string[]) {
  if (!choices.every(choice => Object.hasOwn(reading.votes, choice))) return undefined;
  return choices.reduce((total, choice) => total + reading.votes[choice], 0);
}

export function chartPoints(slots: Slot[], choices: string[], choice: string, metric: 'votes' | 'share' | 'total') {
  return slots.flatMap(slot => slot.readings.flatMap(reading => {
    const votes = Object.hasOwn(reading.votes, choice) ? reading.votes[choice] : undefined;
    const total = completeTotal(reading, choices);
    const value = metric === 'total' ? total : metric === 'votes' ? votes : total && votes !== undefined ? votes / total : undefined;
    return value === undefined ? [] : [{ time: slot.time, source: reading.source, value }];
  }));
}
