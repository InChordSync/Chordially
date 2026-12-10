import { describe, expect, it } from 'vitest';
import { inMath, insertSymbol, insertTex, renderMath, TOOLS, wrapSelection } from '../src/lib/math';

describe('renderMath', () => {
  it('renders $...$ and $$...$$ with KaTeX and escapes everything else', () => {
    const r = renderMath('Solve $x^2=4$ <b>now</b> and $$\\frac{a}{b}$$');
    expect(r.error).toBeNull();
    expect(r.html).toContain('katex');
    expect(r.html).toContain('&lt;b&gt;now&lt;/b&gt;');
    expect(r.html).not.toContain('<b>now</b>');
  });
  it('applies bold and italic', () => {
    expect(renderMath('**big** and *small*').html).toBe('<strong>big</strong> and <em>small</em>');
  });
  it('reports bad notation in words and keeps the author text visible', () => {
    const r = renderMath('Try $\\frac{1}{$ here');
    expect(r.error).toMatch(/Maths error/);
    expect(r.html).toContain('math-bad');
  });
  it('reports an unclosed $ sign', () => {
    expect(renderMath('cost is $5').error).toMatch(/not closed/);
  });
  it('is quiet for plain text', () => {
    expect(renderMath('no maths here')).toEqual({ html: 'no maths here', error: null });
  });
});

describe('editing helpers', () => {
  it('knows whether the caret is inside a maths region', () => {
    expect(inMath('a $x', 4)).toBe(true);
    expect(inMath('a $x$ b', 7)).toBe(false);
    expect(inMath('$$x$$ y', 7)).toBe(false);
  });
  it('wraps a selection and selects it again', () => {
    const e = wrapSelection('say hi now', 4, 6, '**', '**');
    expect(e.value).toBe('say **hi** now');
    expect(e.value.slice(e.start, e.end)).toBe('hi');
  });
  it('opens its own $ pair when a structure is inserted outside maths', () => {
    expect(insertTex('', 0, 0, '\\frac{', '}{b}', 'a').value).toBe('$\\frac{a}{b}$');
  });
  it('inserts the bare snippet inside maths', () => {
    const e = insertTex('$x$', 2, 2, '^{', '}', '2');
    expect(e.value).toBe('$x^{2}$');
  });
  it('inserts symbols as TeX', () => {
    expect(insertSymbol('', 0, 0, '≤').value).toBe('$\\le $');
  });
  it('exposes the approved toolbar set', () => {
    expect(TOOLS.map((t) => t.id)).toEqual([
      'bold',
      'italic',
      'inline',
      'display',
      'fraction',
      'power',
      'sqrt',
    ]);
  });
});
