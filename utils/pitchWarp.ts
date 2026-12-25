// Reference and recording positions are fractions of their own clips. The
// caller must supply measured reference spans; duration guesses are not anchors.
type Span = { left: number; right: number };
type Reference = Span & { text: string };
type Heard = { word: string; start?: number; end?: number };
type PCM = { original: Float32Array; mine: Float32Array }; // 16 kHz mono
type Point = { x: number; p: number | null };
type Pair = Span & { ref: number; mine: number; dtw: boolean };
type Knot = [number, number];

export type PitchWarp = {
  pairs: Pair[]; // left/right are in recording time
  matched: number;
  missing: number[]; // reference indices not in any optimal alignment
  uncertain: number[]; // reference indices ambiguous or missing reliable times
  extra: number[]; // indices into the original ASR result
  originalToMine: (x: number) => number | null;
  mineToOriginal: (x: number) => number | null;
};

// Don't accept inflection guesses or partial words for a time mapping, even
// when they count as a match for the separate transcript feedback feature.
const fold = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]/gu, '');

function usable(spans: Span[]) {
  const valid = spans.map(
    ({ left, right }) => Number.isFinite(left) && Number.isFinite(right) && 0 <= left && left < right && right <= 1,
  );
  // Reject all participants in overlaps or reversed timestamps.
  let lastEnd = 0,
    nextStart = 1;
  const clean = valid.slice();
  for (let i = 0; i < spans.length; i++) {
    const j = spans.length - i - 1;
    if (valid[i]) {
      if (spans[i].left < lastEnd) clean[i] = false;
      lastEnd = Math.max(lastEnd, spans[i].right);
    }
    if (valid[j]) {
      if (spans[j].right > nextStart) clean[j] = false;
      nextStart = Math.min(nextStart, spans[j].left);
    }
  }
  return clean;
}

// A match must occur at the same rank in every longest common subsequence.
// "go go home" vs "go home" has one certain anchor ("home"), not two.
function anchors(a: string[], b: string[]) {
  const m = a.length,
    n = b.length;
  const missing: number[] = [],
    extra: number[] = [],
    uncertain: number[] = [];
  const hits: Knot[] = [];
  if (!m || !n || m > 1024 || n > 1024) {
    return { hits, missing, extra, uncertain: a.map((_, i) => i) };
  }
  const prefix = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = 0; i < m; i++)
    for (let j = 0; j < n; j++) {
      prefix[i + 1][j + 1] = a[i] && a[i] === b[j] ? 1 + prefix[i][j] : Math.max(prefix[i][j + 1], prefix[i + 1][j]);
    }
  const ranks: (Knot | null)[] = new Array(prefix[m][n]);
  const possible = new Set<number>(),
    heard = new Set<number>();
  let suffix = new Uint16Array(n + 1);
  for (let i = m - 1; i >= 0; i--) {
    const row = new Uint16Array(n + 1);
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] && a[i] === b[j]) {
        row[j] = 1 + suffix[j + 1];
        const rank = prefix[i][j];
        if (rank + row[j] === ranks.length) {
          possible.add(i);
          heard.add(j);
          ranks[rank] = ranks[rank] === undefined ? [i, j] : null;
        }
      } else row[j] = Math.max(suffix[j], row[j + 1]);
    }
    suffix = row;
  }
  for (const hit of ranks) if (hit) hits.push(hit);
  const certain = new Set(hits.map((h) => h[0]));
  a.forEach((_, i) => {
    if (certain.has(i)) return;
    if (possible.has(i)) uncertain.push(i);
    else missing.push(i);
  });
  b.forEach((word, j) => {
    if (word && !heard.has(j)) extra.push(j);
  });
  return { hits, missing, extra, uncertain };
}

// Short-time envelope of the spectrum. Pool Goertzel bins into broad bands
// and normalize so absolute gain and individual harmonics don't drive DTW.
const WINDOW = 400; // 25 ms
const taper = Float32Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WINDOW - 1)));
const coeff = Float32Array.from({ length: 36 }, (_, i) => 2 * Math.cos((2 * Math.PI * (200 + 160 * i)) / 16000));
function spectrum(samples: Float32Array, offset: number) {
  const frame = new Float32Array(WINDOW);
  let power = 0;
  for (let i = 0; i < WINDOW; i++) {
    frame[i] = samples[offset + i] * taper[i];
    power += frame[i] * frame[i];
  }
  if (!(power > 0.0003)) return null;
  const bands = new Float32Array(12);
  for (let i = 0; i < coeff.length; i++) {
    const c = coeff[i];
    let a = 0,
      b = 0;
    for (let k = 0; k < WINDOW; k++) {
      const next = frame[k] + c * a - b;
      b = a;
      a = next;
    }
    bands[Math.floor(i / 3)] += Math.max(0, a * a + b * b - c * a * b);
  }
  let norm = 0;
  for (let k = 0; k < bands.length; k++) {
    bands[k] = Math.log1p((5 * bands[k]) / power);
    norm += bands[k] ** 2;
  }
  if (!norm) return null;
  const scale = Math.sqrt(norm);
  for (let k = 0; k < bands.length; k++) bands[k] /= scale;
  return bands;
}

function features(pcm: Float32Array, span: Span, n: number) {
  const offset = span.left * pcm.length;
  const range = (span.right - span.left) * pcm.length - WINDOW;
  return Array.from({ length: n + 1 }, (_, i) => spectrum(pcm, Math.round(offset + (range * i) / n)));
}

// Fixed endpoints. A (1,2) or (2,1) step is the largest allowed stretch.
// Use both positive step sizes so the path also has a unique inverse.
function refine(audio: PCM, ref: Span, mine: Span): Knot[] | null {
  const length = Math.min((ref.right - ref.left) * audio.original.length, (mine.right - mine.left) * audio.mine.length);
  const n = Math.min(64, Math.floor((length - WINDOW) / 320));
  if (n < 6) return null;
  const a = features(audio.original, ref, n),
    b = features(audio.mine, mine, n);
  if (a.filter(Boolean).length < n / 2 || b.filter(Boolean).length < n / 2) return null;
  const band = Math.floor(n * 0.2);
  const cost = Array.from({ length: n + 1 }, () => new Float64Array(n + 1).fill(Infinity));
  const prev = Array.from({ length: n + 1 }, () => new Int8Array(n + 1));
  cost[0][0] = 0;
  for (let i = 1; i <= n; i++)
    for (let j = Math.max(1, i - band); j <= Math.min(n, i + band); j++) {
      const x = a[i],
        y = b[j];
      let distance = x === y ? 0 : 0.6;
      if (x && y) {
        distance = 1;
        for (let k = 0; k < x.length; k++) distance -= x[k] * y[k];
      }
      cost[i][j] = cost[i - 1][j - 1] + distance;
      const long = distance * 1.5 + 0.06;
      if (i > 1 && cost[i - 2][j - 1] + long < cost[i][j]) {
        cost[i][j] = cost[i - 2][j - 1] + long;
        prev[i][j] = 1;
      }
      if (j > 1 && cost[i - 1][j - 2] + long < cost[i][j]) {
        cost[i][j] = cost[i - 1][j - 2] + long;
        prev[i][j] = -1;
      }
    }
  if (cost[n][n] / n > 0.38) return null;
  const path: Knot[] = [];
  for (let i = n, j = n; i > 0;) {
    path.push([i / n, j / n]);
    const step = prev[i][j];
    i -= step === 1 ? 2 : 1;
    j -= step === -1 ? 2 : 1;
  }
  path.push([0, 0]);
  return path.reverse();
}

function interpolate(path: Knot[] | null, x: number, source: 0 | 1) {
  if (!path) return x;
  for (let i = 1; i < path.length; i++) {
    const p = path[i - 1],
      q = path[i];
    if (x <= q[source]) {
      const t = (x - p[source]) / (q[source] - p[source]);
      return p[1 - source] + t * (q[1 - source] - p[1 - source]);
    }
  }
  return 1;
}

export function pitchWarp(reference: Reference[], recognized: Heard[], durationSec: number, audio?: PCM): PitchWarp {
  const heard: (Span & { key: string; index: number })[] = [];
  const validDuration = Number.isFinite(durationSec) && durationSec > 0;
  recognized.forEach(({ word, start, end }, index) => {
    const left = validDuration && Number.isFinite(start) ? start / durationSec : NaN;
    // Some ASR formats round the last word's end to the nearest centisecond.
    const right =
      validDuration && Number.isFinite(end) && end <= durationSec + 0.01 ? Math.min(1, end / durationSec) : NaN;
    // A phrase with one segment timestamp provides no individual word edges.
    if (typeof word !== 'string' || /\S\s+\S/.test(word.trim())) return;
    const key = fold(word);
    if (!key) return;
    const last = heard.at(-1);
    if (last && /^['’](s|t|ll|d|ve|re|m)\b/i.test(word.trim()) && left >= last.right && right > left) {
      last.key += key;
      last.right = right;
    } else heard.push({ left, right, key, index });
  });
  const { hits, missing, uncertain, extra } = anchors(
    reference.map((w) => fold(w.text)),
    heard.map((w) => w.key),
  );
  const validRef = usable(reference),
    validMine = usable(heard);
  const pairs: Pair[] = [],
    paths: (Knot[] | null)[] = [];
  for (const [i, j] of hits) {
    if (!validRef[i] || !validMine[j]) {
      uncertain.push(i);
      continue;
    }
    const { left, right, index } = heard[j];
    const path = audio ? refine(audio, reference[i], heard[j]) : null;
    pairs.push({ ref: i, mine: index, left, right, dtw: !!path });
    paths.push(path);
  }
  const project = (x: number, source: 0 | 1) => {
    if (!Number.isFinite(x)) return null;
    for (let k = pairs.length - 1; k >= 0; k--) {
      const pair = pairs[k],
        ref = reference[pair.ref];
      const from = source ? pair : ref,
        to = source ? ref : pair;
      if (x < from.left) continue;
      if (x > from.right) return null;
      const t = interpolate(paths[k], (x - from.left) / (from.right - from.left), source);
      return to.left + t * (to.right - to.left);
    }
    return null;
  };
  return {
    matched: pairs.length,
    pairs,
    missing,
    uncertain: uncertain.sort((a, b) => a - b),
    extra: extra.map((j) => heard[j].index),
    originalToMine: (x) => project(x, 0),
    mineToOriginal: (x) => project(x, 1),
  };
}

// Insert a pen-up between words even when no sampled frame fell into a gap.
export function warpMineFrames(warp: PitchWarp, frames: Point[]): Point[] {
  const out: Point[] = [];
  let i = 0,
    last = -1;
  for (const f of frames) {
    while (i + 1 < warp.pairs.length && f.x >= warp.pairs[i + 1].left) i++;
    const x = warp.mineToOriginal(f.x);
    if (x === null) continue;
    if (last !== i && last !== -1) out.push({ x, p: null });
    out.push({ x, p: f.p });
    last = i;
  }
  return out;
}
