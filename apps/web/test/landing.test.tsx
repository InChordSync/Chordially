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
      'Built for any subject, not only mathematics',
      'Subject, unit, lesson, questions',
      'Everything here is in the app today',
      'Good to know',
    ])
      expect(screen.getByRole('heading', { name: h })).toBeInTheDocument();
    expect(screen.getByRole('contentinfo')).toBeInTheDocument();
    expect(document.title).toMatch(/Chordially/);
  });

  it('describes only what exists: every screenshot has text, other subjects are labelled demonstration, nothing is invented', () => {
    render(<Landing />);
    for (const img of screen.getAllByRole('img')) {
      expect(img.getAttribute('alt')?.length).toBeGreaterThan(10);
      expect(img.getAttribute('src')).toMatch(/^\/landing\/.+\.jpg$/);
    }
    const subjects = within(screen.getByRole('list', { name: 'Subjects' }));
    expect(subjects.getAllByRole('listitem')).toHaveLength(5);
    expect(subjects.getAllByText('Demonstration')).toHaveLength(4);
    expect(subjects.getAllByText('Available now')).toHaveLength(1);
    expect(
      screen.queryByText(/pricing|free forever|AI tutor|testimonial|trusted by/i),
    ).not.toBeInTheDocument();
  });

  it('answers the questions in disclosures that work without scripts', () => {
    render(<Landing />);
    const faq = document.querySelectorAll('.lp-faq details');
    expect(faq.length).toBeGreaterThanOrEqual(5);
    const first = faq[0] as HTMLElement;
    expect(within(first).getByText(/What can I learn/)).toBeInTheDocument();
  });
});
