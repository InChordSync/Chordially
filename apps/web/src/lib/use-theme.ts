import { useMemo } from 'react';
import { useApp } from '../state';
import { themeFor } from './subject-theme';

/** A subject's visual identity: its hue and drawing, from the theme registry (a fallback covers any subject). */
export function useTheme(subjectId: string) {
  const { subjects } = useApp();
  return useMemo(() => {
    const ids = [...new Set(subjects.map((s) => s.subjectId))];
    return themeFor(subjectId, Math.max(0, ids.indexOf(subjectId)));
  }, [subjects, subjectId]);
}
