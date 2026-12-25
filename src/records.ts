export const RECORDS_STORAGE_KEY = 'asfalto_quente_records_v1';

export interface TrackRecord {
  bestTimeSec: number;
  bestPos: number;
  bestScore: number;
  racesFinished: number;
}

export type TrackRecordsMap = Record<string, TrackRecord>;

export interface RecordUpdateResult {
  previous: TrackRecord | null;
  current: TrackRecord;
  isNewBestTime: boolean;
  isNewBestPos: boolean;
  isNewBestScore: boolean;
  isFirstFinish: boolean;
}

function isValidTrackRecord(value: unknown): value is TrackRecord {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return (
    typeof rec.bestTimeSec === 'number' &&
    Number.isFinite(rec.bestTimeSec) &&
    rec.bestTimeSec > 0 &&
    typeof rec.bestPos === 'number' &&
    Number.isInteger(rec.bestPos) &&
    rec.bestPos >= 1 &&
    rec.bestPos <= 6 &&
    typeof rec.bestScore === 'number' &&
    Number.isFinite(rec.bestScore) &&
    rec.bestScore >= 0 &&
    typeof rec.racesFinished === 'number' &&
    Number.isInteger(rec.racesFinished) &&
    rec.racesFinished >= 1
  );
}

export function loadAllTrackRecords(): TrackRecordsMap {
  try {
    const raw = window.localStorage.getItem(RECORDS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: TrackRecordsMap = {};
    for (const [trackId, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (isValidTrackRecord(entry)) {
        result[trackId] = {
          bestTimeSec: entry.bestTimeSec,
          bestPos: entry.bestPos,
          bestScore: entry.bestScore,
          racesFinished: entry.racesFinished,
        };
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function getTrackRecord(trackId: string): TrackRecord | null {
  if (!trackId) return null;
  const records = loadAllTrackRecords();
  return records[trackId] ?? null;
}

export function saveRaceRecord(
  trackId: string,
  raceTimeSec: number,
  position: number,
  score: number
): RecordUpdateResult | null {
  if (
    !trackId ||
    !Number.isFinite(raceTimeSec) ||
    raceTimeSec <= 0 ||
    !Number.isFinite(position) ||
    position < 1 ||
    position > 6
  ) {
    return null;
  }

  const normalizedTime = Math.round(raceTimeSec * 100) / 100;
  const normalizedPos = Math.max(1, Math.min(6, Math.round(position)));
  const normalizedScore = Math.max(0, Math.round(Number.isFinite(score) ? score : 0));

  const records = loadAllTrackRecords();
  const previous = records[trackId] ?? null;
  const isFirstFinish = previous === null;
  const isNewBestTime = previous === null || normalizedTime < previous.bestTimeSec;
  const isNewBestPos = previous === null || normalizedPos < previous.bestPos;
  const isNewBestScore = previous === null || normalizedScore > previous.bestScore;

  const current: TrackRecord = {
    bestTimeSec: previous ? Math.min(previous.bestTimeSec, normalizedTime) : normalizedTime,
    bestPos: previous ? Math.min(previous.bestPos, normalizedPos) : normalizedPos,
    bestScore: previous ? Math.max(previous.bestScore, normalizedScore) : normalizedScore,
    racesFinished: (previous?.racesFinished ?? 0) + 1,
  };

  records[trackId] = current;
  try {
    window.localStorage.setItem(RECORDS_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage quota or privacy-mode errors so gameplay never breaks
  }

  return {
    previous,
    current,
    isNewBestTime,
    isNewBestPos,
    isNewBestScore,
    isFirstFinish,
  };
}
