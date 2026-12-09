import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { initials } from '../src/shell/AccountMenu';
import { CodeInput } from '../src/ui/CodeInput';
import { EmptyState, ErrorState, LoadingRows } from '../src/ui/States';
import { Icon } from '../src/ui/Icon';

function Harness({ onChange = () => {} }: { onChange?: (v: string) => void }) {
  const [v, setV] = useState('');
  return (
    <>
      <CodeInput
        value={v}
        onChange={(x) => {
          setV(x);
          onChange(x);
        }}
      />
      <output aria-label="value">{v}</output>
    </>
  );
}
const boxes = () => screen.getAllByRole('textbox');

describe('CodeInput', () => {
  it('renders six labelled digit boxes in one group', () => {
    render(<Harness />);
    expect(screen.getByRole('group', { name: 'Verification code' })).toBeInTheDocument();
    expect(boxes()).toHaveLength(6);
    expect(boxes()[0]).toHaveAttribute('aria-label', 'Digit 1 of 6');
    expect(boxes()[0]).toHaveAttribute('autocomplete', 'one-time-code');
  });
  it('advances as digits are typed and ignores non-digits', async () => {
    const ui = userEvent.setup();
    render(<Harness />);
    await ui.click(boxes()[0] as HTMLElement);
    await ui.keyboard('4a8');
    expect(screen.getByLabelText('value')).toHaveTextContent('48');
    expect(boxes()[2]).toHaveFocus();
  });
  it('fills all six from a pasted code, stripping spaces', () => {
    render(<Harness />);
    fireEvent.paste(boxes()[0] as HTMLElement, { clipboardData: { getData: () => '482 193' } });
    expect(screen.getByLabelText('value')).toHaveTextContent('482193');
    expect(boxes()[5]).toHaveFocus();
  });
  it('backspace on an empty box steps back and removes the previous digit', async () => {
    const ui = userEvent.setup();
    render(<Harness />);
    await ui.click(boxes()[0] as HTMLElement);
    await ui.keyboard('12');
    await ui.keyboard('{Backspace}');
    expect(screen.getByLabelText('value')).toHaveTextContent('1');
  });
  it('marks every box invalid when asked', () => {
    render(<CodeInput value="" onChange={vi.fn()} invalid />);
    boxes().forEach((b) => expect(b).toHaveAttribute('aria-invalid', 'true'));
  });
});

describe('states', () => {
  it('EmptyState explains and offers an action', () => {
    render(
      <EmptyState title="Nothing here" action={<button>Do it</button>}>
        Because reasons.
      </EmptyState>,
    );
    expect(screen.getByRole('heading', { name: 'Nothing here' })).toBeInTheDocument();
    expect(screen.getByText('Because reasons.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Do it' })).toBeInTheDocument();
  });
  it('ErrorState is an alert with a retry that calls back', async () => {
    const retry = vi.fn();
    render(<ErrorState title="Broke" detail="Details" onRetry={retry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Broke');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledOnce();
  });
  it('LoadingRows announces loading politely', () => {
    render(<LoadingRows rows={3} />);
    expect(screen.getByRole('status', { name: 'Loading' }).children).toHaveLength(3);
  });
});

describe('Icon and helpers', () => {
  it('icons are decorative and carry the shared size class', () => {
    const { container } = render(<Icon name="grid" size="sm" />);
    const svg = container.querySelector('svg') as SVGElement;
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveClass('ico', 'sm');
    expect(svg.querySelectorAll('rect')).toHaveLength(4);
  });
  it('initials come from the email local part', () => {
    expect(initials('jamila@chordially.test')).toBe('JA');
    expect(initials('@x')).toBe('··');
  });
});
