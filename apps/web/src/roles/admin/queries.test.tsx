// The admin's reads (D-118): when they run, what they show, and that nothing outlives its screen.
import { useQueryClient } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../../platform/api/client.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { offline, ok, problem } from '../../testing/api.ts';
import { AdminQueries, useRead } from './queries.tsx';

type Read = () => Promise<ApiResult<string>>;

let reload: () => Promise<void> = async () => undefined;
let client: ReturnType<typeof useQueryClient> | undefined;

function Reader({ read, enabled }: { readonly read: Read; readonly enabled?: boolean }) {
  client = useQueryClient();
  const result = useRead('test', read, enabled);
  reload = result.reload;
  const { state } = result;
  if (state.status === 'loading') return <p>loading</p>;
  return <p>{state.status === 'ready' ? state.data : `failed: ${state.message.text}`}</p>;
}
const settle = () => act(async () => vi.advanceTimersByTimeAsync(10));
const shown = () => screen.getAllByText(/./).map((node) => node.textContent);

/** A read whose answers are given by hand, in any order. */
function manual() {
  const answers: ((result: ApiResult<string>) => void)[] = [];
  const read = vi.fn<Read>(() => new Promise((resolve) => answers.push(resolve)));
  return { read, answers };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the admin's reads (D-118)", () => {
  it('reads once for every screen that shares the key, also under StrictMode', async () => {
    vi.useFakeTimers();
    const read = vi.fn<Read>(async () => ok('one'));
    render(
      <StrictMode>
        <AdminQueries>
          <Reader read={read} />
          <Reader read={read} />
        </AdminQueries>
      </StrictMode>,
    );
    await settle();
    expect(shown()).toEqual(['one', 'one']);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('reads nothing before it is wanted', async () => {
    vi.useFakeTimers();
    const read = vi.fn<Read>(async () => ok('one'));
    render(
      <AdminQueries>
        <Reader read={read} enabled={false} />
      </AdminQueries>,
    );
    await settle();
    expect(shown()).toEqual(['loading']);
    expect(read).not.toHaveBeenCalled();
  });

  it('never reads by itself: not after a failure, on focus or on reconnect', async () => {
    vi.useFakeTimers();
    const read = vi.fn<Read>(async () => problem(503, 'service_busy'));
    render(
      <AdminQueries>
        <Reader read={read} />
      </AdminQueries>,
    );
    await settle();
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('offline'));
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(10 * 60_000);
    });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('says it is offline at once, instead of waiting for a connection', async () => {
    vi.useFakeTimers();
    window.dispatchEvent(new Event('offline'));
    render(
      <AdminQueries>
        <Reader read={async () => offline()} />
      </AdminQueries>,
    );
    await settle();
    expect(shown()).toEqual([`failed: ${strings.errors.offline}`]);
    window.dispatchEvent(new Event('online'));
  });

  it('keeps the data on screen while it reloads, and the skeleton after a failure', async () => {
    vi.useFakeTimers();
    const { read, answers } = manual();
    render(
      <AdminQueries>
        <Reader read={read} />
      </AdminQueries>,
    );
    await settle();
    answers[0]?.(ok('one'));
    await settle();
    void reload();
    await settle();
    expect(shown()).toEqual(['one']);
    answers[1]?.(offline());
    await settle();
    expect(shown()).toEqual([`failed: ${strings.errors.offline}`]);
    void reload();
    await settle();
    expect(shown()).toEqual(['loading']);
    answers[2]?.(ok('two'));
    await settle();
    expect(shown()).toEqual(['two']);
  });

  it('sends a new request for a reload during the first read, and drops the first answer', async () => {
    vi.useFakeTimers();
    const { read, answers } = manual();
    render(
      <AdminQueries>
        <Reader read={read} />
      </AdminQueries>,
    );
    await settle();
    void reload();
    await settle();
    expect(read).toHaveBeenCalledTimes(2);
    expect(shown()).toEqual(['loading']);
    answers[0]?.(ok('before the change'));
    await settle();
    expect(shown()).toEqual(['loading']);
    answers[1]?.(ok('after the change'));
    await settle();
    expect(shown()).toEqual(['after the change']);
  });

  it('drops a slow answer that arrives after a newer one', async () => {
    vi.useFakeTimers();
    const { read, answers } = manual();
    render(
      <AdminQueries>
        <Reader read={read} />
      </AdminQueries>,
    );
    await settle();
    answers[0]?.(ok('first'));
    await settle();
    void reload();
    await settle();
    void reload();
    await settle();
    answers[2]?.(ok('newest'));
    await settle();
    answers[1]?.(ok('slow'));
    await settle();
    expect(shown()).toEqual(['newest']);
  });

  it('keeps nothing once the screen is gone, also for an answer that arrives later', async () => {
    vi.useFakeTimers();
    const { read, answers } = manual();
    const view = render(
      <AdminQueries>
        <Reader read={read} />
      </AdminQueries>,
    );
    await settle();
    answers[0]?.(ok('one'));
    await settle();
    expect(client?.getQueryCache().getAll()).toHaveLength(1);
    void reload();
    await settle();
    view.unmount();
    answers[1]?.(ok('late'));
    await settle();
    expect(client?.getQueryCache().getAll()).toEqual([]);
  });
});
