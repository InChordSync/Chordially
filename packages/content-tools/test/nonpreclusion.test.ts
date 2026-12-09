import { describe, expect, it } from 'vitest';
import { renderBlock } from '../src';

/** NP-S3 (SAD 12.12.6): content blocks do not assume they live inside a lesson. */
describe('non-preclusion: rendering blocks outside a lesson', () => {
  it('NP-S3: a fixture block list renders inside a non-lesson (stimulus) container', () => {
    const stimulus = {
      kind: 'stimulus',
      id: 'S1',
      blocks: ['A passage with $x^2$.', '- first\n- second', '1. one\n2. two'],
    };
    const html = stimulus.blocks.map(renderBlock);
    expect(html[0]).toContain('<p>');
    expect(html[1]).toContain('<ul>');
    expect(html[2]).toContain('<ol>');
    expect(html.join('')).not.toMatch(/lesson/i);
  });
});
