import React, { useEffect, useSyncExternalStore } from 'react';
import { Mic } from 'lucide-react';
import { getShadowing, getSpeakDrill, setPracticeFlag, subscribePracticeConfig } from '../utils/storage';
import { matches, refreshShortcuts, useShortcuts, formatCombo } from '../utils/shortcuts';
import { useT } from '../utils/i18n';
import { Btn } from './ui';
import { stopWhisperDaemonIfUnused } from './SettingsPages';

function toggleShadow() {
  const on = !getShadowing();
  setPracticeFlag('shadowing', on);
  refreshShortcuts();
  stopWhisperDaemonIfUnused(on, getSpeakDrill());
}

// Use the same preference as Settings so changing study views keeps the mode.
// Enabling only exposes the controls. The microphone still needs a separate action.
export function ShadowToggle({ blocked = false }: { blocked?: boolean }) {
  const on = useSyncExternalStore(subscribePracticeConfig, getShadowing, getShadowing);
  const keys = useShortcuts();
  const t = useT();
  useEffect(() => {
    if (blocked) return;
    const handler = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229 ||
          !matches(event, 'dict.shadowToggle')) return;
      if (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable=true],[role=dialog]')) return;
      if (document.querySelector('[aria-modal=true]')) return;
      event.preventDefault();
      toggleShadow();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [blocked]);
  const label = t('keys.shadowToggle');
  return (
    <Btn type="button" size="sm" square flat={!on} tone={on ? 'accent-soft' : 'white'}
      title={label + ' (' + formatCombo(keys['dict.shadowToggle']) + ')'} aria-label={label}
      aria-pressed={on} disabled={blocked} onClick={event => { event.currentTarget.blur(); toggleShadow(); }}>
      <Mic size={17} />
    </Btn>
  );
}
