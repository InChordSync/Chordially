import { ICON_PATHS } from './icon-paths';
import type { IconName } from './icon-paths';

/** One icon family (1.6px rounded line, 24px grid). The path data is a static constant, never user input. */
export function Icon({
  name,
  size,
  className = '',
}: {
  name: IconName;
  size?: 'sm';
  className?: string;
}) {
  return (
    <svg
      className={`ico ${size === 'sm' ? 'sm' : ''} ${className}`.trim()}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      dangerouslySetInnerHTML={{ __html: ICON_PATHS[name] }}
    />
  );
}

export const LogoMark = () => (
  <svg viewBox="2 2 60 60" aria-hidden="true">
    <path d="M3.14 29.11L54.31 13.47A29.0 29.0 0 0 0 3.14 29.11Z" fill="var(--brand-1)" />
    <path
      d="M3.00 32.50L56.32 16.20A29.0 29.0 0 0 1 61.00 31.50L7.68 47.80A29.0 29.0 0 0 1 3.00 32.50Z"
      fill="var(--brand-2)"
    />
    <path d="M9.69 50.53L60.86 34.89A29.0 29.0 0 0 1 9.69 50.53Z" fill="var(--brand-3)" />
  </svg>
);
