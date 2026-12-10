/** Follows the operating system's light or dark setting. The approved tokens switch on `data-theme`. */
export function followSystemTheme(root: HTMLElement = document.documentElement): () => void {
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const apply = () => root.setAttribute('data-theme', mq.matches ? 'dark' : 'light');
  apply();
  mq.addEventListener('change', apply);
  return () => mq.removeEventListener('change', apply);
}
