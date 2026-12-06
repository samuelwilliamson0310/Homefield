import type { ComponentChildren } from 'preact';
import { errorText } from './Freshness';
import { IconRefresh } from '../icons';

export function Section({ title, sub, action, children, id }: { title: ComponentChildren; sub?: ComponentChildren; action?: ComponentChildren; children: ComponentChildren; id?: string }) {
  return (
    <section class="section" aria-labelledby={id}>
      <div class="section__head">
        <h2 class="section__title" id={id}>
          {title}
        </h2>
        {action ?? (sub ? <span class="section__sub">{sub}</span> : null)}
      </div>
      {children}
    </section>
  );
}

export function Empty({ title, children }: { title: string; children?: ComponentChildren }) {
  return (
    <div class="empty">
      <b>{title}</b>
      {children ? <div>{children}</div> : null}
    </div>
  );
}

export function ErrorState({ error, onRetry, what = 'data' }: { error: unknown; onRetry?: () => void; what?: string }) {
  return (
    <div class="empty empty--error" role="alert">
      <b>Couldn’t load {what}</b>
      <div>{errorText(error)}. No information is shown rather than guessing.</div>
      {onRetry ? (
        <button class="btn btn--sm" onClick={onRetry}>
          <IconRefresh /> Try again
        </button>
      ) : null}
    </div>
  );
}

export function SkeletonCards({ count = 4, height = 92 }: { count?: number; height?: number }) {
  return (
    <div class="grid-games" aria-busy="true" aria-label="Loading">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} class="skel" style={{ height }} />
      ))}
    </div>
  );
}
