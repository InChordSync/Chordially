/**
 * Renders HTML produced by our own content build (escaped text plus KaTeX output). Never pass
 * user-entered or network-supplied text here: the pack's integrity is verified by its manifest hash.
 */
export function Html({
  html,
  className,
  as: Tag = 'div',
}: {
  html: string;
  className?: string;
  as?: 'div' | 'span';
}) {
  return <Tag className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}
