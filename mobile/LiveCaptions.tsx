import React, { useEffect, useRef, useState } from 'react';
import { chat, visionChat, type ChatOptions } from '../utils/aiClient';
import { aiRouter } from '../utils/aiConfig';
import { writeSrt, type Cue } from './cleanup';
import { captureCaptions } from './liveAudio';
import { transcriptionKey, webProvider } from './transcribe';
import { btnSmall, btnSoft, errText } from './ui';

export function LiveCaptions({ video }: { video: string }) {
  const [lines, setLines] = useState<Cue[]>([]);
  const [translations, setTranslations] = useState<string[]>([]);
  const [mode, setMode] = useState('original');
  const [target, setTarget] = useState('中文');
  const [status, setStatus] = useState('idle');
  const [message, setMessage] = useState('');
  const [translationError, setTranslationError] = useState('');
  const session = useRef<AbortController | null>(null);
  const stop = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => { session.current?.abort(); }, []);
  async function start(source: 'mic' | 'tab') {
    if (session.current) return;
    if (!transcriptionKey()) { setMessage('先在设置 → 转录中填写 API Key。'); return; }
    const controller = new AbortController();
    session.current = controller;
    setStatus('starting'); setMessage('');
    try {
      stop.current = await captureCaptions(source, controller.signal,
        batch => setLines(prev => [...prev, ...batch]),
        () => { if (!controller.signal.aborted) setStatus('finishing'); },
        error => {
          if (controller.signal.aborted) return;
          session.current = null; setStatus('idle');
          if (error) setMessage(errText(error));
        });
      if (!controller.signal.aborted) {
        setLines([]); setTranslations([]); setTranslationError(''); setStatus('recording');
      }
    } catch (e) {
      if (!controller.signal.aborted) { session.current = null; setStatus('idle'); setMessage(String(e instanceof Error ? e.message : e)); }
    }
  }

  const startIndex = translations.length;
  const batch = JSON.stringify(lines.slice(startIndex, startIndex + 1).map(line => line.text));
  useEffect(() => {
    if (mode !== 'both' || batch === '[]' || translationError) return;
    const ctrl = new AbortController();
    const options: ChatOptions = { feature: 'translate', signal: ctrl.signal, json: true, background: true,
      messages: [{ role: 'system', content: '逐句翻译成' + target + '。只返回 JSON 对象，lines 是等长字符串数组。' },
        { role: 'user', content: batch }] };
    const openai = webProvider() === 'openai';
    const request = aiRouter('translate') ? chat(options) : visionChat({ ...options, endpoint: {
      protocol: 'openai', apiKey: transcriptionKey(),
      baseUrl: openai ? 'https://api.openai.com/v1' : 'https://api.groq.com/openai/v1',
      model: openai ? 'gpt-4o-mini' : 'llama-3.3-70b-versatile',
    } });
    void request.then(result => {
      const next: unknown = JSON.parse(result.content).lines;
      if (!Array.isArray(next) || next.length !== JSON.parse(batch).length || !next.every(x => typeof x === 'string' && x.trim())) throw new Error();
      if (!ctrl.signal.aborted) setTranslations(prev => [...prev, ...next]);
    }).catch(() => { if (!ctrl.signal.aborted) setTranslationError('翻译失败。请检查设置 → AI 的翻译模型、密钥和额度。'); });
    return () => ctrl.abort();
  }, [batch, mode, target, translationError, startIndex]);

  const documentLines = lines.map((line, i) => ({ ...line, text: mode === 'both' && translations[i] ? line.text + '\n' + translations[i] : line.text }));
  function save(format: 'txt' | 'srt') {
    const text = format === 'srt' ? writeSrt(documentLines) : documentLines.map(line => line.text).join('\n\n');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = video + '.' + format; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  return <section className="flex flex-col gap-2" aria-label="实时字幕">
    <h2 className="font-medium">实时字幕</h2>
    <p className="text-sm text-mute">可先在原站登录播放，再共享该标签页的音频。手机无法共享时，可用麦克风收听外放。浏览器约每 6 秒将音频直接发送给所选 API，按用量计费。</p>
    {status === 'idle' ? <div className="flex flex-wrap gap-2">
      {navigator.mediaDevices?.getDisplayMedia && <button className={btnSmall} onClick={() => start('tab')}>共享标签页音频</button>}
      <button className={btnSoft} onClick={() => start('mic')}>使用麦克风</button>
    </div> : <button className={btnSmall} disabled={status !== 'recording'} onClick={() => stop.current?.()}>
      {status === 'recording' ? '停止并完成字幕' : status === 'starting' ? '等待授权…' : '正在生成最后一段…'}</button>}
    <label>字幕显示 <select value={mode} onChange={e => setMode(e.target.value)}>
      <option value="original">原文</option><option value="both">双语</option><option value="hidden">隐藏</option></select></label>
    {mode === 'both' && <label>翻译为 <select value={target} onChange={e => { setTarget(e.target.value); setTranslations([]); setTranslationError(''); }}>
      <option>中文</option><option>English</option></select>（优先用设置中的 AI 模型，未配置时用转录服务的密钥）</label>}
    {message && <p role="alert">{message}</p>}
    {mode === 'both' && translationError && <p role="alert">{translationError} <button onClick={() => setTranslationError('')}>重试</button></p>}
    {mode !== 'hidden' && <div aria-live="polite" className="max-h-52 overflow-auto whitespace-pre-line">{documentLines.slice(-3).map((line,i) => <p key={i}>{line.text}</p>)}</div>}
    {!!lines.length && <div className="flex gap-2">{(['srt','txt'] as const).map(fmt => <button className={btnSoft} key={fmt}
      disabled={mode === 'both' && translations.length !== lines.length} onClick={() => save(fmt)}>导出 {fmt.toUpperCase()}</button>)}</div>}
    <small>时间戳从本次采集开始计算。再次开始或离开页面前，请导出字幕。</small>
  </section>;
}
