import React, { useState, useSyncExternalStore } from 'react';
import { Languages } from 'lucide-react';
import { useCachedTrans } from '../hooks/useCachedTrans';
import { getTransJob, prepareTrans, subscribeTrans } from '../pro/transPrep';
import { aiRouter } from '../utils/aiConfig';
import { useLang, useT } from '../utils/i18n';

// Mounted only while Display options is open. Inspecting the cache and switching
// bilingual display never initiates a translation, even for a partially filled file.
export function WatchTranslation({ id, texts, enable }: {
  id: string; texts: string[]; enable: () => void;
}) {
  const t = useT();
  const to = useLang();
  const hasSource = !!id && texts.some(line => line.trim());
  const { lines, loaded } = useCachedTrans(id, texts, hasSource);
  const job = useSyncExternalStore(subscribeTrans, () => getTransJob(id));
  const busy = !!job && !job.cancelled;
  const [failure, setFailure] = useState<{ id: string; texts: string[]; to: string }>();
  const failed = failure?.id === id && failure.texts === texts && failure.to === to;
  const filled = lines?.filter(Boolean).length ?? 0;
  const complete = hasSource && filled === texts.length;
  const configured = !!aiRouter('translate');
  const disabled = !hasSource || !loaded || busy || complete || !configured;
  const label = !hasSource ? t('watch.dualEmpty') : !loaded ? t('watch.dualCheck')
    : busy ? t('reader.translating') : complete ? t('watch.dualDone')
    : filled ? t('watch.dualFill') : t('watch.dualGenerate');
  const generate = async () => {
    if (disabled) return;
    setFailure(undefined);
    enable();
    try {
      const out = await prepareTrans(id, texts, to);
      if (out.some(line => !line)) setFailure({ id, texts, to });
    } catch {
      setFailure({ id, texts, to });
    }
  };
  return (
    <div className="px-2.5 pb-2">
      <button type="button" disabled={disabled} onClick={e => { e.currentTarget.blur(); void generate(); }}
        className="w-full flex items-center gap-1.5 px-2 py-2 rounded-lg bg-accent/10 text-accent text-xs font-medium hover:bg-accent/20 disabled:bg-shade disabled:text-mute">
        <Languages size={14} className="shrink-0" />
        <span className="text-left flex-1">{label}</span>
        {loaded && <span className="tabular-nums">{filled}/{texts.length}</span>}
      </button>
      {hasSource && loaded && !complete && !busy && (!configured || failed) &&
        <p role="status" className="mt-1 text-xs text-mute">{t(!configured ? 'watch.dualConfig' : 'watch.dualFailed')}</p>}
    </div>
  );
}
