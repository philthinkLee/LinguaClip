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

export type PitchTrack = { stepMs: number; hz: number[] };
export function parseTrack(text: string | null): PitchTrack | null {
  if (!text) return null;
  try {
    const t = JSON.parse(text);
    return t?.stepMs === 50 && Array.isArray(t.hz) &&
      t.hz.every((f: number) => Number.isInteger(f) && f >= 0 && f <= 600) ? t : null;
  } catch { return null; }
}

// Times in seconds. Use a logarithmic scale, keep gaps in voicing and
// avoid stretching small fluctuations to fill the whole vertical range.
export function pitchPath(track: PitchTrack, start: number, end: number) {
  if (!(end > start)) return '';
  const step = track.stepMs / 1000;
  const begin = Math.max(0, Math.floor(start / step));
  const frames = track.hz.slice(begin, Math.ceil(end / step));
  const voiced = frames.filter(Boolean).sort((a, b) => a - b);
  if (!voiced.length) return '';
  const mid = voiced[Math.floor(voiced.length / 2)];
  return frames.map((f, i) => {
    if (!f) return '';
    const x = Math.max(0, Math.min(1000, 1000 * ((begin + i + 0.5) * step - start) / (end - start)));
    const y = 20 - Math.max(-17, Math.min(17, Math.log2(f / mid) * 27));
    return (frames[i - 1] ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1) + 'h0.1';
  }).join('');
}
