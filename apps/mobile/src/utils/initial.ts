type Segmenter = new (locale?: string, options?: { granularity: "grapheme" }) => {
  segment(input: string): Iterable<{ segment: string }>
}

/**
 * First visible character of a name, uppercased. Splits on grapheme clusters
 * where `Intl.Segmenter` exists, otherwise on code points, so an emoji or a
 * supplementary-plane character is never cut in half. Empty names give "?".
 */
export function getInitial(name: string | null | undefined): string {
  const trimmed = (name ?? "").trim()
  if (!trimmed) return "?"
  const SegmenterCtor = (Intl as unknown as { Segmenter?: Segmenter }).Segmenter
  if (SegmenterCtor) {
    for (const part of new SegmenterCtor(undefined, { granularity: "grapheme" }).segment(trimmed)) {
      return part.segment.toUpperCase()
    }
  }
  return (Array.from(trimmed)[0] ?? "?").toUpperCase()
}
