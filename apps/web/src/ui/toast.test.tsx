import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TOAST_MS, ToastProvider, useToast } from './toast.tsx';

function Trigger({ text }: { readonly text: string }) {
  const show = useToast();
  return (
    <button type="button" onClick={() => show(text)}>
      show
    </button>
  );
}

describe('Toast', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps an empty status region in the page, fills it, and empties it after 4 s', () => {
    render(
      <ToastProvider>
        <Trigger text="done" />
      </ToastProvider>,
    );
    const region = screen.getByRole('status');
    expect(region.textContent).toBe('');
    act(() => screen.getByRole('button').click());
    expect(region.textContent).toBe('done');
    act(() => vi.advanceTimersByTime(TOAST_MS - 1));
    expect(region.textContent).toBe('done');
    act(() => vi.advanceTimersByTime(1));
    expect(region.textContent).toBe('');
  });

  it('restarts the timer when the same text is shown again', () => {
    render(
      <ToastProvider>
        <Trigger text="done" />
      </ToastProvider>,
    );
    act(() => screen.getByRole('button').click());
    act(() => vi.advanceTimersByTime(TOAST_MS - 100));
    act(() => screen.getByRole('button').click());
    act(() => vi.advanceTimersByTime(TOAST_MS - 100));
    expect(screen.getByRole('status').textContent).toBe('done');
  });

  it('refuses to be used outside its provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<Trigger text="x" />)).toThrow('useToast outside ToastProvider');
  });
});
