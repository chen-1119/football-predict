import type { KeyboardEvent } from 'react';
import '../styles/match-task-tabs.css';

interface MatchTaskTabsProps<Key extends string> {
  tabs: readonly { key: Key; label: string }[];
  active: Key;
  onChange: (key: Key) => void;
  label: string;
  prefix: string;
}

/** The parent owns the single active panel so switching tasks never pushes history. */
export function MatchTaskTabs<Key extends string>({ tabs, active, onChange, label, prefix }: MatchTaskTabsProps<Key>) {
  function select(key: Key, button: HTMLButtonElement) {
    if (key === active) return;
    const list = button.parentElement;
    const panel = document.getElementById(prefix + '-panel');
    const scrolled = list && panel && panel.getBoundingClientRect().top < list.getBoundingClientRect().bottom - 1;
    onChange(key);
    if (scrolled) requestAnimationFrame(() => {
      if (panel.isConnected) panel.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = tabs.length - 1;
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? last
      : event.key === 'ArrowLeft' ? (index + last) % tabs.length
      : event.key === 'ArrowRight' ? (index + 1) % tabs.length : null;
    if (target === null) return;
    event.preventDefault();
    const button = event.currentTarget.parentElement?.querySelectorAll('button')[target];
    if (!button) return;
    button.focus({ preventScroll: true });
    select(tabs[target].key, button);
  }

  return <div className="match-task-tabs" role="tablist" aria-label={label}
    style={{ gridTemplateColumns: 'repeat(' + tabs.length + ', minmax(0,1fr))' }}>
    {tabs.map(({ key, label: text }, index) => (
      <button key={key} type="button" role="tab" id={prefix + '-tab-' + key}
        aria-controls={prefix + '-panel'} aria-selected={active === key} tabIndex={active === key ? 0 : -1}
        onClick={event => select(key, event.currentTarget)}
        onKeyDown={event => onKeyDown(event, index)}>
        {text}
      </button>
    ))}
  </div>;
}
