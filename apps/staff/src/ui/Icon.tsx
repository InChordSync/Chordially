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
  <svg viewBox="0 0 32 32" aria-hidden="true">
    <rect width="32" height="32" rx="8" fill="#635BFF" />
    <path
      d="M7.5 8.5C10 26 22 26 24.5 8.5"
      fill="none"
      stroke="#fff"
      strokeWidth="2.8"
      strokeLinecap="round"
    />
    <path d="M11 16.2h10" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" opacity=".7" />
  </svg>
);
