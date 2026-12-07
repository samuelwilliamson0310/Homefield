/** Team-color helpers that keep text readable on any team's colors. */

export function hexToRgb(hex: string | undefined): [number, number, number] | undefined {
  if (!hex) return undefined;
  const h = hex.replace('#', '').trim();
  if (!/^[0-9a-f]{6}$/i.test(h)) return undefined;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function luminance(hex: string | undefined): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0.5;
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** A team color usable as an accent on the current background (avoids near-black on dark, near-white on light). */
export function accentFor(primary: string | undefined, alternate: string | undefined, dark: boolean): string {
  const ok = (c: string | undefined) => {
    if (!hexToRgb(c)) return false;
    const l = luminance(c);
    return dark ? l > 0.035 : l < 0.75;
  };
  if (ok(primary)) return `#${primary}`;
  if (ok(alternate)) return `#${alternate}`;
  return 'var(--accent)';
}

export function textOn(hex: string | undefined): string {
  return luminance(hex) > 0.45 ? '#0b0f17' : '#ffffff';
}

/**
 * A team color to use as a fill under white text (game headers, card washes).
 * Skips near-black (vanishes on a black UI) and near-white (unreadable) colors.
 */
export function fillFor(primary: string | undefined, alternate: string | undefined, fallback = '#3a3a3c'): string {
  const ok = (c: string | undefined) => {
    if (!hexToRgb(c)) return false;
    const l = luminance(c);
    return l > 0.012 && l < 0.6;
  };
  if (ok(primary)) return `#${primary}`;
  if (ok(alternate)) return `#${alternate}`;
  return fallback;
}
