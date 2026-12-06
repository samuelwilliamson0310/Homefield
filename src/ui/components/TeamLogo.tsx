import { useState } from 'preact/hooks';
import { isCorsImage, sizedImage } from '../../lib/images';
import { textOn } from '../../lib/color';
import { resolvedTheme } from '../theme';
import { settings } from '../../state/settings';

interface Props {
  team: { logo?: string; logoDark?: string; abbreviation: string; color?: string; displayName?: string };
  size?: number;
  /** Decorative when the team name is shown next to it. */
  decorative?: boolean;
}

export function TeamLogo({ team, size = 28, decorative = true }: Props) {
  const [failed, setFailed] = useState(false);
  const dark = resolvedTheme.value === 'dark';
  const src = (dark && team.logoDark) || team.logo;
  const px = settings.value.compactImages ? Math.min(160, Math.ceil(size * 2)) : 500;
  const url = sizedImage(src, px);
  if (!url || failed) {
    const bg = team.color ? `#${team.color}` : 'var(--bg-elev-3)';
    return (
      <span
        class="logo logo--mono"
        style={{ width: size, height: size, background: bg, color: textOn(team.color), fontSize: Math.max(9, size * 0.34) }}
        aria-hidden={decorative}
        aria-label={decorative ? undefined : team.displayName}
      >
        {team.abbreviation.slice(0, 3)}
      </span>
    );
  }
  return (
    <img
      class="logo"
      src={url}
      width={size}
      height={size}
      alt={decorative ? '' : `${team.displayName ?? team.abbreviation} logo`}
      loading="lazy"
      decoding="async"
      crossOrigin={isCorsImage(url) ? 'anonymous' : undefined}
      referrerpolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}
