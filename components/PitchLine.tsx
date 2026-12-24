import React, { useEffect, useMemo, useRef, useState } from 'react';
import { readCacheText } from '../utils/desktop';
import { useT } from '../utils/i18n';
import { parseTrack, pitchPath, usePitchSetting, type PitchTrack } from '../utils/pitchTrack';

export function usePitchTrack(id: string) {
  const show = usePitchSetting('show');
  const [data, setData] = useState<{ id: string; track: PitchTrack | null } | null>(null);
  useEffect(() => {
    if (!show) { setData(null); return; }
    let active = true;
    void readCacheText(id, 'pitch').then(text => {
      if (active) setData({ id, track: parseTrack(text) });
    });
    return () => { active = false; };
  }, [show, id]);
  return show && data?.id === id ? data.track : null;
}

export function PitchLine({ track, start, end, media }: {
  track: PitchTrack; start: number; end: number; media: React.RefObject<HTMLVideoElement | null>;
}) {
  const t = useT();
  const cursor = useRef<HTMLSpanElement>(null);
  const path = useMemo(() => pitchPath(track, start, end), [track, start, end]);
  useEffect(() => {
    const video = media.current;
    if (!video || !path) return;
    let frame = 0;
    const draw = () => {
      cancelAnimationFrame(frame);
      const fraction = (video.currentTime - start) / (end - start);
      if (cursor.current) cursor.current.style.left = Math.min(100, Math.max(0, fraction * 100)) + '%';
      if (!video.paused && !video.ended) frame = requestAnimationFrame(draw);
    };
    draw();
    video.addEventListener('play', draw);
    video.addEventListener('seeked', draw);
    return () => {
      cancelAnimationFrame(frame);
      video.removeEventListener('play', draw);
      video.removeEventListener('seeked', draw);
    };
  }, [path, media, start, end]);
  if (!path) return null;
  return (
    <div role="img" aria-label={t('pitch.title')} className="relative h-8 mb-1 mx-auto w-full min-w-24 max-w-2xl pointer-events-none">
      <svg className="absolute inset-0 w-full h-full" viewBox="0 0 1000 40" preserveAspectRatio="none">
        <path d="M0 20H1000" stroke="white" strokeOpacity=".25" vectorEffect="non-scaling-stroke" />
        <path d={path} fill="none" stroke="#67e8f9" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <span ref={cursor} className="absolute inset-y-0 w-0.5 bg-white rounded-full" />
    </div>
  );
}
