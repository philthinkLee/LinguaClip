import React, { useState } from 'react';
import { useT } from '../utils/i18n';
import { parseSRT } from '../utils/srtParser';
import { openExternal } from './platform/desktop';
import { importFile } from './importAudio';
import { transcriptionKey } from './transcribe';
import { isAndroidNative } from './platform/androidBridge';
import { LiveCaptions } from './LiveCaptions';
import type { BilibiliVideo } from '../utils/videoUrl';
import { Header, btnSmall, btnSoft } from './ui';

export function YouTubePlayer({ id, onBack, onImported, bilibili }: { bilibili?: BilibiliVideo; id: string; onImported?: () => void; onBack: () => void }) {
  const t = useT();
  const [lines, setLines] = useState<ReturnType<typeof parseSRT>>([]);
  const [error, setError] = useState(false);
  const [cue, setCue] = useState({ index: -1, start: 0, revision: 0 });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const importTrack = async () => {
    if (!transcriptionKey()) { setMessage('请先在设置 → 转录中填写所选服务的 API Key。'); return; }
    setBusy(true);
    setMessage('');
    try {
      const res = await fetch('/api/youtube/' + encodeURIComponent(id), {
        method: 'POST', headers: { 'X-LinguaClip': 'web' },
      });
      if (!res.ok || !res.headers.get('content-type')?.startsWith('audio/')) {
        throw new Error('音轨下载失败（HTTP ' + res.status + '）。请检查视频可用性、时长和服务日志。');
      }
      await importFile(new File([await res.blob()], 'YouTube-' + id + '.m4a', { type: 'audio/mp4' }), 'auto');
      onImported?.();
    } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const load = async (file: File) => {
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error();
      const next = parseSRT(await file.text());
      if (!next.length) throw new Error();
      setLines(next);
      setCue(prev => ({ ...prev, index: -1 }));
      setError(false);
    } catch {
      setError(true);
    }
  };

  // 只加载固定来源的播放器。字幕留在设备上，重复点同一句也可重新播放。
  const platform = bilibili ? 'Bilibili' : 'YouTube';
  const original = bilibili
    ? bilibili.short ? 'https://b23.tv/' + id : 'https://www.bilibili.com/video/' + id + '/?p=' + bilibili.page
    : 'https://www.youtube.com/watch?v=' + id;
  const src = bilibili ? 'https://player.bilibili.com/player.html?' + new URLSearchParams({
    ...(id.startsWith('BV') ? { bvid: id } : { aid: id.slice(2) }), page: String(bilibili.page), autoplay: '0', t: String(cue.start)
  }) : 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(id)
    + '?playsinline=1' + (cue.revision ? '&autoplay=1&start=' + cue.start : '');
  return <>
    <Header title={platform} onBack={onBack} />
    <div className="sticky top-0 z-10 bg-black">
      {!bilibili?.short && <iframe key={cue.revision} title={platform} src={src} className="w-full aspect-video min-h-[200px] max-h-[50vh]"
        referrerPolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media; picture-in-picture" allowFullScreen />}
    </div>
    <div className="px-5 py-4 flex flex-col gap-3">
      {onImported && !isAndroidNative() && <LiveCaptions video={platform + '-' + id} />}
      {onImported && !isAndroidNative() && !bilibili && <button className={btnSmall} disabled={busy} onClick={importTrack}>
        {busy ? '正在下载音轨…' : '下载音轨并转录'}
      </button>}
      {message && <p role="alert">{message}</p>}
      <p className="text-sm text-mute">{bilibili ? '可在 Bilibili 原站登录播放，或导入已有 SRT。' : t('podcast.youtubeHint')}</p>
      <div className="flex flex-wrap gap-2">
        <label className={btnSmall + ' inline-flex items-center cursor-pointer focus-within:ring'}>
          {t('podcast.youtubeSrt')}
          <input type="file" accept=".srt" className="sr-only" onChange={e => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void load(file);
          }} />
        </label>
        <button className={btnSoft} onClick={() => void openExternal(original)}>
          {bilibili ? '在 Bilibili 打开' : t('podcast.youtubeOpen')}
        </button>
      </div>
      {error && <p role="alert">{t('podcast.youtubeSrtError')}</p>}
      {lines.map((line, index) => <button key={line.id} aria-current={cue.index === index}
        className={'text-left py-2 border-b border-line ' + (cue.index === index ? 'text-accent' : '')}
        onClick={() => setCue(prev => ({ index, start: Math.floor(line.startTime), revision: prev.revision + 1 }))}>
        {line.text}
      </button>)}
    </div>
  </>;
}
