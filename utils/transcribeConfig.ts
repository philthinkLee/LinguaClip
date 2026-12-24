import { readSettings, writeSettings } from './labCredentials';
import { AI_PRESETS, getAIConfig, isBadKey, normalizeBaseUrl, providerOf } from './aiConfig';
import { IS_WINDOWS } from './platform';

// Settings → Transcription: how "make subtitles" runs. On this machine with one
// of two model sizes, or on a cloud service with the user's own key: Groq
// (mode 'cloud', the first cloud option, kept for saved settings), Alibaba
// Cloud Bailian, or a custom OpenAI-compatible transcription endpoint.
// Stored on this machine only, like the AI key.

// Keep the text-only list in sync with the Rust file transcription adapter.
export function textOnlyAsr(model: string): boolean {
  const name = model.trim().split('/').pop() ?? '';
  return !name.startsWith('gpt-4o-transcribe-diarize') &&
    ['gpt-transcribe', 'gpt-4o-transcribe', 'gpt-4o-mini-transcribe'].some(prefix => name.startsWith(prefix));
}

export type TranscribeMode = 'local' | 'cloud' | 'bailian' | 'custom';
export type LocalModel = 'standard' | 'light';
// gpu: Windows only — run whisper on the graphics card (Vulkan) instead of the CPU;
// gpuName: which card ('' = automatic, a discrete one first; src-tauri/src/gpus.rs).
// splitLong: cut over-long lines of subtitles the user brings on a new import (utils/splitLong.ts).
export type TranscribeConfig = {
  mode: TranscribeMode;
  localModel: LocalModel;
  gpu: boolean;
  gpuName: string;
  groqKey: string;
  bailianKey: string;
  customUrl: string;
  customKey: string;
  // Reference the AI credential only at the explicitly selected address.
  aiProfile?: 'openai' | 'custom';
  customModel: string;
  splitLong: boolean;
};

export const CLOUD = {
  cloud: { name: 'transcribe.cloud', engine: 'groq', keyField: 'groqKey', keysUrl: 'https://console.groq.com/keys', placeholder: 'gsk_…' },
  bailian: { name: 'transcribe.bailian', engine: 'bailian', keyField: 'bailianKey', keysUrl: 'https://bailian.console.aliyun.com/?tab=model#/api-key', placeholder: 'sk-…' },
} as const;

const STORAGE_KEY = 'linguaclip_transcribe_config';
const DEFAULTS: TranscribeConfig = {
  mode: 'local',
  localModel: 'standard',
  gpu: false,
  gpuName: '',
  groqKey: '',
  bailianKey: '',
  customUrl: '',
  customKey: '',
  customModel: 'whisper-1',
  splitLong: true,
};

export function getTranscribeConfig(): TranscribeConfig {
  try {
    const stored = JSON.parse(readSettings(STORAGE_KEY) || '{}');
    const str = (v: unknown) => (typeof v === 'string' ? v : '');
    const mode: TranscribeMode = stored.mode === 'cloud' || stored.mode === 'bailian' || stored.mode === 'custom'
      ? stored.mode
      : 'local';
    return {
      mode,
      localModel: stored.localModel === 'light' ? 'light' : 'standard',
      gpu: stored.gpu === true,
      gpuName: str(stored.gpuName),
      groqKey: str(stored.groqKey),
      bailianKey: str(stored.bailianKey),
      customUrl: str(stored.customUrl),
      customKey: stored.aiProfile ? '' : str(stored.customKey),
      aiProfile: stored.aiProfile === 'openai' || stored.aiProfile === 'custom' ? stored.aiProfile : undefined,
      customModel: str(stored.customModel) || 'whisper-1',
      splitLong: stored.splitLong !== false,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveTranscribeConfig(config: TranscribeConfig): void {
  try { writeSettings(STORAGE_KEY, JSON.stringify(config.aiProfile ? { ...config, customKey: '' } : config)); } catch { /* localStorage unavailable */ }
}

export function validAsrUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return !u.username && !u.password && !u.search && !u.hash &&
      (u.protocol === 'https:' || (u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)));
  } catch { return false; }
}

// A parked profile is read only when it is not active. A deleted key or
// changed address must not fall back to an older copy of the same credential.
export function asrProfile(id: 'openai' | 'custom') {
  const ai = getAIConfig();
  const profile = providerOf(ai) === id ? ai : ai.profiles?.[id];
  const baseUrl = normalizeBaseUrl(profile?.baseUrl);
  if (!profile?.apiKey || isBadKey(profile.apiKey) || !validAsrUrl(baseUrl)) return null;
  if (id === 'openai' && baseUrl !== AI_PRESETS.openai.baseUrl) return null;
  return { baseUrl, apiKey: profile.apiKey };
}

export function asrCredential(config: TranscribeConfig): string {
  if (!validAsrUrl(config.customUrl)) return '';
  if (!config.aiProfile) return config.customKey.trim();
  const ai = asrProfile(config.aiProfile);
  return ai && ai.baseUrl === normalizeBaseUrl(config.customUrl) ? ai.apiKey : '';
}

const cloudKey = (config: TranscribeConfig): string => {
  if (config.mode === 'cloud') return config.groqKey.trim();
  if (config.mode === 'bailian') return config.bailianKey.trim();
  if (config.mode === 'custom') return asrCredential(config);
  return '';
};

// A cloud service picked but no usable key: the add-video dialog stops here
// instead of starting an import that can only fail.
export function cloudKeyMissing(config = getTranscribeConfig()): boolean {
  if (config.mode === 'local') return false;
  const key = cloudKey(config);
  if (!key || isBadKey(key)) return true;
  if (config.mode === 'custom' && (!validAsrUrl(config.customUrl) || !config.customModel.trim())) return true;
  return false;
}

// What start_import needs to know about the engine (src-tauri/src/import.rs).
// Keep the local model field empty for cloud modes so the tools probe still checks the installed Whisper tier.
export function engineArgs(config = getTranscribeConfig()) {
  if (config.mode === 'custom') {
    return { engine: 'custom', model: null, gpu: false, gpuName: null,
      apiKey: cloudKeyMissing(config) ? null : asrCredential(config), asrUrl: config.customUrl.trim(), asrModel: config.customModel.trim() };
  }
  if (config.mode === 'cloud' || config.mode === 'bailian') {
    return { engine: CLOUD[config.mode].engine, model: null, gpu: false, gpuName: null, apiKey: cloudKey(config) };
  }
  return { engine: 'local', model: config.localModel, gpu: IS_WINDOWS && config.gpu, gpuName: config.gpuName || null, apiKey: null };
}

export interface AndroidCloudArgs {
  provider: 'groq' | 'bailian' | 'custom';
  apiKey: string;
  baseUrl?: string;
  model?: string;
}

// Resolves the active cloud ASR provider on Android (defaults to whichever key is configured when mode='local').
export function androidCloudArgs(config = getTranscribeConfig()): AndroidCloudArgs | null {
  const ok = (k: string) => {
    const t = k.trim();
    return !!t && !isBadKey(t);
  };
  const mode = config.mode === 'local'
    ? (ok(config.groqKey) ? 'cloud' : ok(config.bailianKey) ? 'bailian' : (config.customUrl.trim() && ok(config.customKey)) ? 'custom' : 'cloud')
    : config.mode;
  if (mode === 'cloud') {
    return ok(config.groqKey) ? { provider: 'groq', apiKey: config.groqKey.trim() } : null;
  }
  if (mode === 'bailian') {
    return ok(config.bailianKey) ? { provider: 'bailian', apiKey: config.bailianKey.trim() } : null;
  }
  const baseUrl = config.customUrl.trim();
  if (!baseUrl || !ok(config.customKey)) return null;
  return {
    provider: 'custom',
    apiKey: config.customKey.trim(),
    baseUrl,
    model: config.customModel.trim() || 'whisper-1',
  };
}
