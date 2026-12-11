import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { strings } from '../platform/i18n/strings.ts';
import { SKELETON_DELAY_MS, Skeleton } from './skeleton.tsx';

describe('Skeleton', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows nothing for fast loads, then the placeholder and one loading line (design §6)', () => {
    vi.useFakeTimers();
    render(<Skeleton />);
    expect(screen.queryByText(strings.shell.loading)).toBeNull();
    act(() => vi.advanceTimersByTime(SKELETON_DELAY_MS));
    expect(screen.getByRole('status').textContent).toBe(strings.shell.loading);
  });

  it('can show at once', () => {
    render(<Skeleton delayMs={0} />);
    expect(screen.getByText(strings.shell.loading)).toBeTruthy();
  });
});
