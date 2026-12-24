import type { Word } from './resegment';
import { locateTiming, type LineTimes } from './wordLocation';
import { PLAY_FROM_LEAD_SEC, playSpan } from './wordTimes';
import { lineFrom } from './lineLead';

// Keep the unpadded anchor separate so seeking repeatedly never accumulates lead-in.
export function playbackAnchor(line: LineTimes, word: string, at: number, words: Word[] | null) {
  const timing = locateTiming(line, word, words, at);
  if (!timing || !(line.endTime > line.startTime)) return null;
  const { from, to, exact, previous } = timing;
  const seconds = (ratio: number) => line.startTime + Math.max(0, Math.min(1, ratio)) * (line.endTime - line.startTime);
  const [a, b] = playSpan(line.startTime, line.endTime, from, to);
  const first = !/[\p{L}\p{N}]/u.test(line.text.slice(0, at));
  const floor = previous === undefined ? 0 : Math.min(seconds(previous), seconds(from));
  const start = first ? lineFrom(line.startTime) : Math.max(floor, seconds(from) - PLAY_FROM_LEAD_SEC);
  return { start, clip: first ? start : a, end: b, exact };
}

export const adjustStart = (at: number, delta: number, end: number) =>
  Math.max(0, Math.min(Math.round((at + delta) * 1000) / 1000, end - 0.02));
