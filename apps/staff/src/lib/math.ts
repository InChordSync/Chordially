import katex from 'katex';

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ESC[c] as string);

/** Same normalisation the content build applies, so the preview agrees with the released pack. */
const normalise = (tex: string) => tex.replace(/▢/g, '\\square ').replace(/−/g, '-');

function emphasis(escaped: string): string {
  return escaped
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
}

export interface Rendered {
  html: string;
  /** The first notation problem, in words an author can act on. Null when everything rendered. */
  error: string | null;
}

/**
 * A browser preview of authored text: `$...$` inline maths, `$$...$$` display maths, `**bold**` and `*italic*`.
 * This mirrors the build's inline renderer for preview only. The server and the release build stay authoritative.
 */
export function renderMath(text: string): Rendered {
  let error: string | null = null;
  const parts: string[] = [];
  let last = 0;
  const re = /\$\$([^$]+)\$\$|\$([^$]+)\$/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    parts.push(emphasis(escapeHtml(text.slice(last, m.index))));
    const display = m[1] !== undefined;
    const tex = (display ? (m[1] as string) : (m[2] as string)).trim();
    try {
      parts.push(
        katex.renderToString(normalise(tex), {
          throwOnError: true,
          strict: 'error',
          displayMode: display,
          output: 'htmlAndMathml',
        }),
      );
    } catch (e) {
      error ??= `Maths error in "${tex.slice(0, 40)}": ${
        e instanceof Error ? e.message.replace(/^KaTeX parse error:\s*/, '') : 'cannot be rendered'
      }`;
      parts.push(`<span class="math-bad">${escapeHtml(m[0])}</span>`);
    }
    last = m.index + m[0].length;
  }
  parts.push(emphasis(escapeHtml(text.slice(last))));
  if ((text.replace(/\$\$/g, '').match(/\$/g) ?? []).length % 2 !== 0)
    error ??= 'A $ sign is not closed. Maths goes between a pair of $ signs.';
  return { html: parts.join(''), error };
}

/** True when `pos` sits inside an open `$...$` region of `text`. */
export function inMath(text: string, pos: number): boolean {
  return (text.slice(0, pos).replace(/\$\$/g, '').match(/\$/g) ?? []).length % 2 === 1;
}

export interface Edit {
  value: string;
  /** Selection to restore after the edit. */
  start: number;
  end: number;
}

/** Wraps the selection (or inserts `before`+`after`) and keeps the caret useful. */
export function wrapSelection(
  value: string,
  start: number,
  end: number,
  before: string,
  after: string,
  placeholder = '',
): Edit {
  const chosen = value.slice(start, end) || placeholder;
  const next = value.slice(0, start) + before + chosen + after + value.slice(end);
  const from = start + before.length;
  return { value: next, start: from, end: from + chosen.length };
}

/**
 * Inserts a TeX snippet. Outside `$...$` it opens its own pair so the author never has to think about delimiters;
 * inside, it inserts the bare snippet.
 */
export function insertTex(
  value: string,
  start: number,
  end: number,
  before: string,
  after: string,
  placeholder: string,
): Edit {
  if (inMath(value, start)) return wrapSelection(value, start, end, before, after, placeholder);
  return wrapSelection(value, start, end, `$${before}`, `${after}$`, placeholder);
}

export interface Tool {
  id: string;
  label: string;
  title: string;
  run: (value: string, start: number, end: number) => Edit;
}

export const SYMBOLS = [
  '±',
  '×',
  '÷',
  '≤',
  '≥',
  '≠',
  '≈',
  '√',
  'π',
  'θ',
  'α',
  'β',
  'Δ',
  '∞',
] as const;
const SYMBOL_TEX: Record<string, string> = {
  '±': '\\pm ',
  '×': '\\times ',
  '÷': '\\div ',
  '≤': '\\le ',
  '≥': '\\ge ',
  '≠': '\\ne ',
  '≈': '\\approx ',
  '√': '\\sqrt{}',
  π: '\\pi ',
  θ: '\\theta ',
  α: '\\alpha ',
  β: '\\beta ',
  Δ: '\\Delta ',
  '∞': '\\infty ',
};

export const insertSymbol = (value: string, start: number, end: number, sym: string): Edit =>
  insertTex(value, start, end, SYMBOL_TEX[sym] ?? sym, '', '');

export const TOOLS: Tool[] = [
  {
    id: 'bold',
    label: 'Bold',
    title: 'Bold',
    run: (v, s, e) => wrapSelection(v, s, e, '**', '**', 'bold'),
  },
  {
    id: 'italic',
    label: 'Italic',
    title: 'Italic',
    run: (v, s, e) => wrapSelection(v, s, e, '*', '*', 'italic'),
  },
  {
    id: 'inline',
    label: '$x$',
    title: 'Inline maths',
    run: (v, s, e) => wrapSelection(v, s, e, '$', '$', 'x'),
  },
  {
    id: 'display',
    label: '$$',
    title: 'Display maths',
    run: (v, s, e) => wrapSelection(v, s, e, '$$', '$$', 'x'),
  },
  {
    id: 'fraction',
    label: 'a/b',
    title: 'Fraction',
    run: (v, s, e) => insertTex(v, s, e, '\\frac{', '}{b}', 'a'),
  },
  {
    id: 'power',
    label: 'x²',
    title: 'Power',
    run: (v, s, e) => insertTex(v, s, e, '^{', '}', '2'),
  },
  {
    id: 'sqrt',
    label: '√',
    title: 'Square root',
    run: (v, s, e) => insertTex(v, s, e, '\\sqrt{', '}', 'x'),
  },
];
