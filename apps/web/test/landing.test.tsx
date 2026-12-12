import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Landing } from '../src/views/Landing';

describe('Landing page', () => {
  it('has one h1, calls to action into the app, the sections and the footer', () => {
    render(<Landing />);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    const start = screen.getAllByRole('link', { name: /Start learning/ });
    expect(start.length).toBeGreaterThanOrEqual(2);
    for (const a of start) expect(a).toHaveAttribute('href', '/app/#/');
    expect(screen.getByRole('link', { name: 'See how it works' })).toHaveAttribute('href', '#how');
    for (const h of [
      'Everything here is in the app today',
      'Three steps, at your pace',
      'Good to know',
    ])
      expect(screen.getByRole('heading', { name: h })).toBeInTheDocument();
    expect(screen.getByRole('contentinfo')).toBeInTheDocument();
    expect(document.title).toMatch(/Chordially/);
  });

  it('describes only what exists: every screenshot has text for it and nothing promises other subjects', () => {
    render(<Landing />);
    for (const img of screen.getAllByRole('img')) {
      expect(img.getAttribute('alt')?.length).toBeGreaterThan(10);
      expect(img.getAttribute('src')).toMatch(/^\/landing\/.+\.jpg$/);
    }
    expect(screen.getAllByText(/More subjects/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/pricing|free forever|AI tutor/i)).not.toBeInTheDocument();
  });

  it('answers the questions in disclosures that work without scripts', () => {
    render(<Landing />);
    const faq = document.querySelectorAll('.lp-faq details');
    expect(faq.length).toBeGreaterThanOrEqual(5);
    const first = faq[0] as HTMLElement;
    expect(within(first).getByText(/What can I learn/)).toBeInTheDocument();
  });
});
