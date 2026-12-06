import { computed, effect, signal } from '@preact/signals';
import { settings } from '../state/settings';

const systemDark = signal(typeof matchMedia === 'undefined' ? true : matchMedia('(prefers-color-scheme: dark)').matches);
if (typeof matchMedia !== 'undefined') {
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => (systemDark.value = e.matches));
}

export const resolvedTheme = computed<'dark' | 'light'>(() => {
  const t = settings.value.theme;
  return t === 'system' ? (systemDark.value ? 'dark' : 'light') : t;
});

export function installTheme(): void {
  effect(() => {
    const theme = resolvedTheme.value;
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    meta?.setAttribute('content', theme === 'dark' ? '#0a0d13' : '#f3f5f9');
  });
}
