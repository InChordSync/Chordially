import katex from 'katex';

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ESCAPES[c] as string);

/** Renders TeX at build time so the offline app needs no maths engine, only KaTeX's CSS. */
export function renderTex(tex: string, display = false): string {
  const clean = tex.replace(/\u25A2/g, '\\square ').replace(/\u2212/g, '-');
  return katex.renderToString(clean, {
    throwOnError: true,
    strict: 'error',
    displayMode: display,
    output: 'htmlAndMathml',
  });
}

/** Inline text: escapes HTML, renders $...$ as maths, and **bold** / *italic*. */
export function renderInline(text: string): string {
  const parts: string[] = [];
  let last = 0;
  const re = /\$\$([^$]+)\$\$|\$([^$]+)\$/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    parts.push(emphasis(escapeHtml(text.slice(last, m.index))));
    parts.push(
      m[1] !== undefined ? renderTex(m[1].trim(), true) : renderTex((m[2] as string).trim()),
    );
    last = m.index + m[0].length;
  }
  parts.push(emphasis(escapeHtml(text.slice(last))));
  if ((text.match(/\$/g) ?? []).length % 2 !== 0 && !re.test(text)) {
    throw new Error(`Unbalanced $ in: ${text.slice(0, 60)}`);
  }
  return parts.join('');
}

function emphasis(escaped: string): string {
  return escaped
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
}

/** Block text: paragraphs, "- " bullet lists and "1. " numbered lists, with inline rendering. */
export function renderBlock(text: string): string {
  const out: string[] = [];
  let list: { tag: 'ul' | 'ol'; items: string[] } | null = null;
  const flush = () => {
    if (list)
      out.push(`<${list.tag}>${list.items.map((i) => `<li>${i}</li>`).join('')}</${list.tag}>`);
    list = null;
  };
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      flush();
      continue;
    }
    const bullet = /^\s*[-•]\s+(.*)$/.exec(line);
    const number = /^\s*\d+\.\s+(.*)$/.exec(line);
    const item = bullet ?? number;
    if (item) {
      const tag = bullet ? 'ul' : 'ol';
      if (list && list.tag !== tag) flush();
      list ??= { tag, items: [] };
      list.items.push(renderInline(item[1] as string));
    } else {
      flush();
      out.push(`<p>${renderInline(line.trim())}</p>`);
    }
  }
  flush();
  return out.join('');
}
