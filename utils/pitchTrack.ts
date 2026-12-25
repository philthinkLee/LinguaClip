import { useSyncExternalStore } from 'react';

type Preference = 'generate' | 'show';
const key = (name: Preference) => 'linguaclip_pitch_' + name;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};
export function pitchEnabled(name: Preference) {
  try { return localStorage.getItem(key(name)) === '1'; } catch { return false; }
}
export function usePitchSetting(name: Preference) {
  return useSyncExternalStore(subscribe, () => pitchEnabled(name));
}
export function setPitch(name: Preference, value: boolean) {
  localStorage.setItem(key(name), value ? '1' : '0');
  listeners.forEach(fn => fn());
}

export type PitchWord = { text: string; start: number; end: number; stress: number };
export type PitchTrack = {
  stepMs: 50; hz: number[]; source?: 'ai' | 'local'; words?: PitchWord[]; revision?: string;
};

export const pitchTokens = (text: string) =>
  text.match(/[\p{L}\p{M}\p{N}]+(?:['’\-][\p{L}\p{M}\p{N}]+)*/gu) ?? [];

export function parseTrack(text: string | null): PitchTrack | null {
  if (!text) return null;
  try {
    const t = JSON.parse(text);
    if (t?.stepMs !== 50 || !Array.isArray(t.hz) || !t.hz.length ||
        !t.hz.every((f: number) => Number.isFinite(f) && f >= 0 && f <= 600)) return null;
    if (t.source === 'ai' && (!Array.isArray(t.words) || !t.words.every((w: PitchWord) =>
      typeof w.text === 'string' && [w.start, w.end, w.stress].every(Number.isFinite) && w.end >= w.start))) return null;
    return t;
  } catch { return null; }
}

export function pitchRevision(lines: { text: string; startTime: number; endTime: number }[]) {
  let h = 0;
  for (const l of lines) {
    const s = [l.startTime, l.endTime, l.text].join('|');
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  }
  return String(h);
}

export const semitones = (hz: number, ref: number) => 12 * Math.log2(hz / ref);
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const median = (a: number[]) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)] || 0;

// Per-utterance voiced median makes different voice registers comparable.
export function contour(track: PitchTrack, start: number, end: number) {
  const step = track.stepMs / 1000;
  if (!(end > start)) return [];
  const begin = Math.max(0, Math.floor(start / step));
  const frames = track.hz.slice(begin, Math.ceil(end / step));
  const ref = track.source === 'ai' ? 180 : median(frames.filter(Boolean));
  return frames.map((f, i) => ({
    x: clamp(((begin + i + 0.5) * step - start) / (end - start)),
    p: f ? semitones(f, ref) : null,
  }));
}
export const pitchY = (p: number) => 20 - Math.max(-17, Math.min(17, p * 1.85));
export function curve(frames: ReturnType<typeof contour>) {
  return frames.map(({ x, p }, i) => p === null ? '' :
    (frames[i - 1]?.p != null ? 'L' : 'M') + (1000 * x).toFixed(1) + ' ' + pitchY(p).toFixed(1) + 'h0.1').join('');
}
export function pitchPath(track: PitchTrack, start: number, end: number) {
  return curve(contour(track, start, end));
}

export function rhythm(track: PitchTrack, start: number, end: number, tokens: string[], spans: [number, number][] | null) {
  const points = contour(track, start, end);
  const duration = end - start;
  const predicted = track.source === 'ai' ? track.words?.filter(w => (w.start + w.end) / 2 >= start && (w.start + w.end) / 2 < end) : null;
  const weights = tokens.map(s => Math.sqrt(s.length));
  const total = weights.reduce((a,b) => a+b, 0);
  let elapsed = 0;
  const words = tokens.map((text,i) => {
    const ai = predicted?.[i];
    const from = elapsed / total;
    elapsed += weights[i];
    const [a,b] = ai ? [(ai.start-start)/duration, (ai.end-start)/duration] : spans?.[i] ?? [from, elapsed/total];
    const left = clamp(a), right = Math.max(left, clamp(b));
    const voiced = points.filter(v => v.p != null && v.x >= left && v.x < right);
    const peak = voiced.reduce((best, v) => v.p > best.p ? v : best, voiced[0]);
    const delta = (voiced.at(-1)?.p ?? 0) - (voiced[0]?.p ?? 0);
    const stress = ai ? ai.stress >= .6 : !!peak && peak.p >= 2 && voiced.length >= 2;
    const arrow = delta >= 1.5 ? '↗' : delta <= -1.5 ? '↘' : '';
    return { text, left, right, peak, stress, arrow };
  });
  return { words, path: curve(points), approximate: !predicted && !spans };
}

// ShadowRecorder already holds 16 kHz mono PCM. No playback, upload or second mic stream.
export function recordedPitch(samples: Float32Array): PitchTrack {
  const hz: number[] = [];
  const buf = new Float32Array(200);
  for (let pos = 0; pos + 800 <= samples.length; pos += 800) {
    let mean = 0, energy = 0;
    for (let i = 0; i < 200; i++) {
      const j = pos + i * 4;
      mean += buf[i] = (samples[j]+samples[j+1]+samples[j+2]+samples[j+3])/4;
    }
    for (let i = 0; i < 200; i++) { buf[i] -= mean/200; energy += buf[i] ** 2; }
    let best = .53, freq = 0;
    if (energy > .0008) {
      for (let lag = 8; lag <= 62; lag++) {
        let dot = 0, power = 0;
        for (let i = lag; i < 200; i++) {
          const a = buf[i], b = buf[i-lag];
          dot += a*b; power += a*a+b*b;
        }
        const score = 2*dot/power - lag*.0015;
        if (score > best) { best = score; freq = 4000/lag; }
      }
    }
    hz.push(freq);
  }
  return { stepMs: 50, hz };
}
