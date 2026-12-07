import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { IconCheck, IconChevronDown } from '../icons';

/** Page header in the iOS large-title style. The top bar shows a compact copy once it scrolls away. */
export function LargeTitle({ title, eyebrow, action, children }: { title: ComponentChildren; eyebrow?: ComponentChildren; action?: ComponentChildren; children?: ComponentChildren }) {
  return (
    <header class="lt" data-large-title>
      {eyebrow ? <div class="lt__eyebrow">{eyebrow}</div> : null}
      <div class="lt__row">
        <h1 class="lt__title">{title}</h1>
        {action ? <div class="lt__action">{action}</div> : null}
      </div>
      {children}
    </header>
  );
}

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

/** iOS-style segmented control. */
export function Segmented<T extends string>({ value, options, onChange, label, compact }: { value: T; options: Array<SegmentOption<T>>; onChange: (v: T) => void; label: string; compact?: boolean }) {
  const idx = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div class={`seg ${compact ? 'seg--compact' : ''}`} role="group" aria-label={label} style={{ ['--n' as string]: options.length, ['--i' as string]: idx }}>
      <span class="seg__thumb" aria-hidden="true" />
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export interface MenuItem {
  id: string;
  label: string;
  icon?: ComponentChildren;
  /** Start a new group with a separator above this item. */
  divider?: boolean;
}

/** A title that opens a pull-down menu (like switching feeds in a scoreboard app). */
export function TitleMenu({ title, items, value, onSelect, label }: { title: string; items: MenuItem[]; value: string; onSelect: (id: string) => void; label: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  return (
    <div class="tmenu" ref={ref}>
      <button class="tmenu__btn" type="button" aria-haspopup="menu" aria-expanded={open} aria-label={`${label}: ${title}`} onClick={() => setOpen(!open)}>
        <span>{title}</span>
        <IconChevronDown class="tmenu__chev" aria-hidden />
      </button>
      {open ? (
        <div class="tmenu__pop" role="menu">
          {items.map((it) => (
            <button
              key={it.id}
              type="button"
              role="menuitemradio"
              aria-checked={it.id === value}
              class={`tmenu__item ${it.divider ? 'has-divider' : ''}`}
              onClick={() => {
                setOpen(false);
                onSelect(it.id);
              }}
            >
              <span class="tmenu__check">{it.id === value ? <IconCheck /> : null}</span>
              <span class="tmenu__label">{it.label}</span>
              {it.icon ? <span class="tmenu__icon">{it.icon}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
