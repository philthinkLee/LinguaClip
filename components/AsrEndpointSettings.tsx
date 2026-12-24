import React, { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { AI_PRESETS, normalizeBaseUrl } from '../utils/aiConfig';
import { textOnlyAsr, asrProfile, cloudKeyMissing, engineArgs, type TranscribeConfig } from '../utils/transcribeConfig';
import { formatImportError } from '../utils/importError';
import { useT } from '../utils/i18n';
import { Btn, Field, inputCls } from './ui';

export function AsrEndpointSettings({ config, update }: {
  config: TranscribeConfig;
  update: (patch: Partial<TranscribeConfig>) => void;
}) {
  const t = useT();
  const openai = asrProfile('openai');
  const custom = asrProfile('custom');
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const estimated = textOnlyAsr(config.customModel);
  const missing = cloudKeyMissing(config);
  const linked = !!config.aiProfile;
  const address = normalizeBaseUrl(config.customUrl);
  const change = (patch: Partial<TranscribeConfig>) => { setResult(''); update(patch); };
  // Never retain an independent credential when changing the destination.
  function destination(customUrl: string, aiProfile?: TranscribeConfig['aiProfile']) {
    change({ customUrl, aiProfile, customKey: !aiProfile && normalizeBaseUrl(customUrl) === address ? config.customKey : '' });
  }

  async function probe() {
    if (!file || missing || busy) return;
    const args = engineArgs(config);
    setBusy(true);
    setResult('');
    try {
      const words = await invoke<boolean>('test_asr_file', {
        apiKey: args.apiKey, asrUrl: config.customUrl, asrModel: config.customModel,
        extension: file.name.split('.').pop()?.toLowerCase(),
        audio: Array.from(new Uint8Array(await file.arrayBuffer())),
      });
      setResult(t(words ? 'transcribe.hasWords' : estimated ? 'transcribe.hasText' : 'transcribe.hasLines'));
    } catch (e) {
      setResult(formatImportError(String(e)));
    } finally { setBusy(false); }
  }

  return <fieldset disabled={busy} className="space-y-3 py-3 min-w-0">
    <div className="flex flex-wrap gap-2">
      <Btn type="button" flat size="sm" onClick={() => destination(AI_PRESETS.openai.baseUrl)}>OpenAI</Btn>
      <Btn type="button" flat size="sm" disabled={!openai}
        onClick={() => openai && destination(openai.baseUrl, 'openai')}>{t('transcribe.linkAi')} · OpenAI</Btn>
      <Btn type="button" flat size="sm" disabled={!custom}
        onClick={() => custom && destination(custom.baseUrl, 'custom')}>{t('transcribe.linkAi')} · {t('transcribe.customProfile')}</Btn>
      <Btn type="button" flat size="sm" onClick={() => destination(config.customUrl)}>{t('transcribe.separate')}</Btn>
    </div>
    <Field label={t('settingsAI.baseUrl')} hint={t('settingsAI.baseUrlHint')}>
      <input className={inputCls} readOnly={linked} value={config.customUrl} placeholder={AI_PRESETS.openai.baseUrl}
        onChange={e => destination(e.target.value)} />
    </Field>
    {linked
      ? <p className="text-sm text-mute">{t('transcribe.bound')}</p>
      : <Field label="API Key">
        <input className={inputCls} type="password" autoComplete="off" value={config.customKey}
          onChange={e => change({ customKey: e.target.value })} />
      </Field>}
    <div className="flex flex-wrap gap-1.5">
      {['gpt-transcribe', 'gpt-4o-transcribe', 'gpt-4o-mini-transcribe', 'gpt-4o-transcribe-diarize', 'whisper-1'].map(model =>
        <button key={model} type="button" aria-pressed={model === config.customModel}
          className="px-2 py-1 text-xs rounded border border-line hover:bg-accent-soft aria-pressed:text-accent aria-pressed:bg-accent-soft"
          onClick={() => change({ customModel: model })}>{model}</button>)}
    </div>
    <Field label={t('transcribe.asrModel')} hint={t(estimated ? 'transcribe.estimated' : 'transcribe.asrHint')}>
      <input className={inputCls} value={config.customModel} placeholder="whisper-1"
        onChange={e => change({ customModel: e.target.value })} />
    </Field>
    {missing && <p role="status" className="text-sm text-accent">{t('transcribe.invalid')}</p>}
    <p className="text-sm text-mute">{t('transcribe.probeHint')}</p>
    <div className="flex gap-2 items-center flex-wrap">
      <input type="file" className="max-w-full text-sm" accept=".wav,.mp3,.m4a" aria-label={t('transcribe.sample')}
        onChange={e => {
          const f = e.target.files?.[0];
          const valid = f && f.size > 0 && f.size <= 1048576 && /\.(wav|m4a|mp3)$/i.test(f.name);
          setFile(valid ? f : undefined);
          setResult(f && !valid ? t('transcribe.sample') : '');
        }} />
      <Btn type="button" size="sm" disabled={busy || missing || !file} onClick={probe}>{busy ? '…' : t('transcribe.probe')}</Btn>
    </div>
    {result && <p role="status" className="text-sm break-words">{result}</p>}
  </fieldset>;
}
