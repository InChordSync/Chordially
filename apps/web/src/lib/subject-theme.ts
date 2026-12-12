/**
 * How a subject looks: a hue and a small drawing. This is presentation only (navigation, data and components never
 * depend on a subject's id), keyed by id with a generic fallback so any subject a build lists is shown consistently.
 */
export type Hue = 'sage' | 'lav' | 'sky' | 'peach' | 'ochre';
export type Art = 'grid' | 'cross' | 'lines' | 'cells' | 'vector' | 'atom' | 'mark';
export interface SubjectTheme {
  hue: Hue;
  art: Art;
}

const KNOWN: Record<string, SubjectTheme> = {
  mathematics: { hue: 'lav', art: 'grid' },
  economics: { hue: 'peach', art: 'cross' },
  english: { hue: 'ochre', art: 'lines' },
  biology: { hue: 'sage', art: 'cells' },
  physics: { hue: 'sky', art: 'vector' },
  chemistry: { hue: 'sage', art: 'atom' },
};
const FALLBACK: Hue[] = ['sage', 'lav', 'sky', 'peach', 'ochre'];

export function themeFor(subjectId: string, position = 0): SubjectTheme {
  return KNOWN[subjectId] ?? { hue: FALLBACK[position % FALLBACK.length]!, art: 'mark' };
}
