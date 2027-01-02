// A parent's children (T3.3): one copy for the three pages, read when the app opens, when one of them opens and when
// the app comes back to the front. A read that fails takes nothing away: what was there stays, with the failure.
import { useCallback, useEffect, useState } from 'react';
import { failureMessage } from '../../features/shell/failure.tsx';
import type { RoleLayoutProps, ShellMessage } from '../../features/shell/types.ts';
import type { ApiResult, Schemas } from '../../platform/api/client.ts';

export type Requests = Pick<RoleLayoutProps['api'], 'request'>;
type Family = Schemas['Children'];
export type Child = Family['children'][number];
export type Entry = Schemas['RecordEntry'];

const readFamily = (api: Requests): Promise<ApiResult<Family>> =>
  api.request<Family>((client, init) => client.GET('/api/parent/children', init));

export const readRecord = (
  api: Requests,
  studentId: string,
  before?: string,
): Promise<ApiResult<Schemas['ChildRecord']>> =>
  api.request<Schemas['ChildRecord']>((client, init) =>
    client.GET('/api/parent/children/{studentId}/history', {
      ...init,
      params: { path: { studentId }, query: before === undefined ? {} : { before } },
    }),
  );

export interface FamilyState {
  /** Null before the first answer. */
  readonly family: Family | null;
  readonly failure: ShellMessage | null;
  /** The child that is shown: the one chosen, or the first. Null without children. */
  readonly child: Child | null;
  readonly choose: (studentId: string) => void;
  readonly reload: () => void;
}

/** `page`: the path, so that each page opens with what is true now; null on a page without children. */
export function useFamily(api: Requests, page: string | null): FamilyState {
  const [{ family, failure }, setHeld] = useState<Pick<FamilyState, 'family' | 'failure'>>({
    family: null,
    failure: null,
  });
  const [chosen, choose] = useState<string | null>(null);
  const [latest] = useState({ current: 0 });

  const read = useCallback(async (): Promise<void> => {
    latest.current += 1;
    const mine = latest.current;
    const result = await readFamily(api);
    if (mine !== latest.current) return;
    setHeld((before) =>
      result.ok
        ? { family: result.data, failure: null }
        : { ...before, failure: failureMessage(result.failure) },
    );
  }, [api, latest]);

  useEffect(() => {
    if (page !== null) void read();
  }, [read, page]);
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === 'visible') void read();
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [read]);

  const children = family?.children ?? [];
  return {
    family,
    failure,
    child: children.find(({ studentId }) => studentId === chosen) ?? children[0] ?? null,
    choose,
    reload: () => {
      setHeld((before) => ({ ...before, failure: null }));
      void read();
    },
  };
}
