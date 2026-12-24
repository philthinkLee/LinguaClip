import React, { useState } from 'react';
import { preferences, saveLearning, type Learning } from '../utils/lookupLearning';
import { useLang } from '../utils/i18n';

export function LookupOptions({ onSaved }: { onSaved: () => void }) {
  const [p, set] = useState(preferences);
  const zh = useLang() === 'zh';
  const change = (patch: Partial<Learning>) => {
    const next = { ...p, ...patch };
    saveLearning(next); set(next); onSaved();
  };
  const select = (name: 'repeats'|'gap'|'rate'|'count', label: string, opts: number[]) => (
    <label className="flex justify-between items-center">{label}
      <select className="rounded bg-paper px-2 py-1" value={p[name]} onChange={e => change({ [name]: Number(e.target.value) })}>
        {opts.map(n => <option key={n} value={n}>{n || (zh ? '沿用上方设置' : 'Follow above')}</option>)}
      </select>
    </label>
  );
  return <div className="space-y-2 text-sm py-3 border-t border-line">
    <h4 className="font-semibold">{zh ? '查词与精听' : 'Word lookup & listening'}</h4>
    <label className="block"><input type="checkbox" checked={p.auto} onChange={e => change({ auto: e.target.checked })} /> {zh ? '自动生成英语联想词' : 'Automatically suggest related English words'}</label>
    <p className="text-xs text-mute">{zh ? '使用查词 AI，发送单词和当前句，可能按量计费。关闭后仅手动生成。' : 'Sends the word and sentence to your lookup AI. Charges may apply. Turn off for manual use.'}</p>
    {select('count', zh ? '每类最多显示' : 'Words per group', [2,3,4,5])}
    {select('repeats', zh ? '切换到标准发音前播放原声次数' : 'Original plays before standard voice', [0,1,2,3,5])}
    <label className="block"><input type="checkbox" checked={p.autoplay} onChange={e => change({ autoplay: e.target.checked })} /> {zh ? '查词时自动连播原声' : 'Autoplay original clips'}</label>
    {select('gap', zh ? '连播间隔 (ms)' : 'Repeat interval (ms)', [200,400,800])}
    {select('rate', zh ? '原声速度' : 'Clip speed', [0.75,0.9,1])}
  </div>;
}
