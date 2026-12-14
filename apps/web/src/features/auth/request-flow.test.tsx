import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCountdown } from './request-flow.ts';

afterEach(() => {
  vi.useRealTimers();
});

describe('useCountdown (T0.7b: a deadline, not a tick count)', () => {
  it('counts down each second and ends with `over`', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useCountdown());
    act(() => result.current.start(2));
    expect(result.current.remaining).toBe(2);
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current.remaining).toBe(1);
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current.remaining).toBe(0);
    expect(result.current.over).toBe(true);
    act(() => result.current.reset());
    expect(result.current.over).toBe(false);
  });

  it('reads the clock, so a throttled phone or a sleeping tab never stretches the wait', () => {
    vi.useFakeTimers();
    let clock = 1_000_000;
    const now = () => clock;
    const { result } = renderHook(() => useCountdown(now));
    act(() => result.current.start(600));
    // The tab slept for five minutes: one timer tick, but the clock moved 300 s.
    clock += 300_000;
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current.remaining).toBe(300);
  });

  it('catches up at once when the page becomes visible again', () => {
    vi.useFakeTimers();
    let clock = 0;
    const { result } = renderHook(() => useCountdown(() => clock));
    act(() => result.current.start(60));
    clock += 61_000;
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(result.current.remaining).toBe(0);
    expect(result.current.over).toBe(true);
  });

  it('rounds a fractional wait up and never starts below one second', () => {
    const { result } = renderHook(() => useCountdown(() => 0));
    act(() => result.current.start(0.2));
    expect(result.current.remaining).toBe(1);
    act(() => result.current.start(2.1));
    expect(result.current.remaining).toBe(3);
  });
});
