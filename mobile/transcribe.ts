// Groq transcription straight from the browser (docs/mobile-web.md「转录」): a file
// from the phone goes up as is, a podcast episode as its link. Every failure is
// thrown as an Error whose message is a code (same codes as the desktop's
// src-tauri/src/groq.rs, plus file:toolarge / cloud:nokey); the screen translates it.
import { getTranscribeConfig } from '../utils/transcribeConfig';
import type { GroqResp } from './cleanup';

const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/audio/transcriptions';
const MODEL = 'whisper-large-v3-turbo';
// Groq's free tier, for an upload and for a link alike (measured 10-10).
export const MAX_BYTES = 26214400;

// Settings → Groq key. Read the field itself: cloudKey() is empty while mode is 'local'.
export const webProvider = () => localStorage.getItem('linguaclip_web_stt') === 'openai' ? 'openai' : 'groq';
let sessionKey = '';
export const getOpenAIKey = () => sessionKey;
export function setOpenAIKey(value: string) { sessionKey = value.trim(); }
export const transcriptionKey = () => webProvider() === 'openai' ? sessionKey : getTranscribeConfig().groqKey.trim();

// anchor.fm play links carry the real address, URL-encoded, at the end.
export function anchorUrl(url: string): string | null {
  const m = url.match(/anchor\.fm\/s\/[^/]+\/podcast\/play\/\d+\/(https?%3A.+)$/);
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch { return null; }
}

// Groq does not follow redirects and podcast links usually redirect: where the
// link ends up, or the link itself when the browser cannot tell.
export async function resolveUrl(url: string, signal: AbortSignal): Promise<string> {
  const anchor = anchorUrl(url);
  if (anchor) return anchor;
  try {
    const r = await fetch(url, { headers: { Range: 'bytes=0-0' }, signal });
    r.body?.cancel().catch(() => {});
    return r.url || url;
  } catch (err) {
    if (signal.aborted) throw err;
    return url;
  }
}

// Groq could not fetch the episode's address (a redirect the phone could not see through):
// only the desktop app, which downloads it first, can do this one.
export const NO_MEDIA = 'cloud:nomedia';

function httpError(status: number, body: string): string {
  let msg = body.slice(0, 200);
  try { msg = JSON.parse(body)?.error?.message ?? msg; } catch { /* not json */ }
  if (status === 413 || /too large|size limit/i.test(msg)) return 'cloud:toolarge';
  if (/retrieve media|media_fetch|fetch media/i.test(`${msg} ${body.slice(0, 500)}`)) return NO_MEDIA;
  if (status === 401) return 'cloud:key';
  if (status === 429) return `cloud:quota:${msg}`;
  if (status === 403) return `cloud:denied:${msg}`;
  return `cloud:HTTP ${status} ${msg}`;
}

export type Source = { file: Blob; name: string } | { url: string };

// One request, one answer. An abort rejects with the AbortError itself.
export async function transcribe(source: Source, lang: string, signal: AbortSignal, live = false): Promise<GroqResp> {
  const openai = webProvider() === 'openai';
  const key = transcriptionKey();
  if (openai && !globalThis.isSecureContext) throw new Error('cloud:请使用 HTTPS 或 localhost 连接');
  if (!key) throw new Error('cloud:nokey');
  if ('file' in source && source.file.size > MAX_BYTES) throw new Error('file:toolarge');
  const body = new FormData();
  if ('file' in source) body.append('file', source.file, source.name);
  else if (openai) {
    const media = await fetch(anchorUrl(source.url) ?? source.url, { signal });
    if (!media.ok) throw new Error(NO_MEDIA);
    if (Number(media.headers.get('content-length')) > MAX_BYTES) throw new Error('file:toolarge');
    const file = await media.blob();
    if (file.size > MAX_BYTES) throw new Error('file:toolarge');
    const ext = /\.(m4a|mp3|wav|ogg|flac|webm|mp4)$/i.exec(new URL(media.url).pathname)?.[1];
    body.append('file', file, 'episode.' + (ext ?? (file.type.includes('mp4') ? 'm4a' : 'mp3')));
  } else body.append('url', await resolveUrl(source.url, signal));
  body.append('model', openai ? 'whisper-1' : MODEL);
  body.append('response_format', 'verbose_json');
  body.append('timestamp_granularities[]', 'word');
  body.append('timestamp_granularities[]', 'segment');
  body.append('temperature', '0');
  if (lang && lang !== 'auto') body.append('language', lang);
  let res: Response;
  let text: string;
  try {
    const endpoint = openai ? (live ? 'https://api.openai.com/v1/audio/transcriptions' : '/api/transcribe') : GROQ_ENDPOINT;
    res = await fetch(endpoint, { method: 'POST', headers: { ...(openai && !live ? { 'X-LinguaClip': 'web' } : {}), Authorization: `Bearer ${key}` }, body, signal });
    text = await res.text();
  } catch (err) {
    if (signal.aborted) throw err;
    throw new Error(`cloud:network:${err instanceof Error ? err.message : String(err)}`);
  }
  if (!res.ok) throw new Error(httpError(res.status, text));
  try {
    return JSON.parse(text) as GroqResp;
  } catch {
    throw new Error('cloud:bad answer');
  }
}
