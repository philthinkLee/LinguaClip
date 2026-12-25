import type { Subtitle } from '../types';
import type { Word } from '../utils/resegment';
import { pitchTokens } from '../utils/pitchTrack';
import { lineFrom } from '../utils/lineLead';
import { WORD_LEAD_SEC, reliableSpans } from '../utils/wordTimes';

// The pitch chart tokenizes the original text; ReaderLine's tokenizer may group
// punctuation and contractions differently. Join by UTF-16 ranges, never spelling.
export function readerTimeline(text: string, timed?: Word[]) {
  const tokens = pitchTokens(text);
  const spans = reliableSpans(tokens, timed);
  const weights = tokens.map(w => Math.sqrt(w.length));
  const total = weights.reduce((a, b) => a + b, 0);
  let off = 0, elapsed = 0;
  return tokens.map((word, i) => {
    const at = text.indexOf(word, off);
    off = at + word.length;
    const left = elapsed / total;
    elapsed += weights[i];
    const [a, b] = spans?.[i] ?? [left, elapsed / total];
    return { word, at, end: off, left: Math.max(0, Math.min(1, a)), right: Math.max(0, Math.min(1, b)) };
  });
}
export type ReaderTimeline = ReturnType<typeof readerTimeline>;

export function readerWordAtTime(line: Subtitle, words: ReaderTimeline, now: number) {
  const fraction = (now - line.startTime) / (line.endTime - line.startTime);
  if (!Number.isFinite(fraction) || fraction < 0 || fraction >= 1) return -1;
  return words.findIndex(w => fraction >= w.left && fraction < w.right);
}

export function readerFrom(line: Subtitle, words: ReaderTimeline, i: number) {
  if (i <= 0 || !words[i]) return lineFrom(line.startTime);
  const dur = line.endTime - line.startTime;
  const at = words[i].left * dur, floor = Math.min(at, words[i - 1].right * dur);
  return line.startTime + Math.max(floor, at - WORD_LEAD_SEC);
}
