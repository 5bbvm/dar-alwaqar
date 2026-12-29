// Reading a list of people page by page while a name is typed: the lists and the choice of a parent.
import { useEffect, useRef, useState } from 'react';
import type { PeopleList } from './people-api.ts';

/** Typing sends one search, once it pauses. */
export const SEARCH_DELAY_MS = 300;
/** As long as the API takes. */
export const SEARCH_MAX_LENGTH = 200;

export type ListedPerson = PeopleList['people'][number];

/** The pages as one list. Someone who moved between two pages while reading shows once. */
export function rows(pages: readonly PeopleList[]): ListedPerson[] {
  const people = new Map<string, ListedPerson>();
  for (const page of pages) for (const person of page.people) people.set(person.personId, person);
  return [...people.values()];
}

/** The offset counts what the server sent, whether or not a row was a repeat. */
export function nextOffset(pages: readonly PeopleList[]): number | undefined {
  const sent = pages.reduce((sum, page) => sum + page.people.length, 0);
  const last = pages.at(-1);
  return last === undefined || last.people.length === 0 || sent >= last.total ? undefined : sent;
}

export function useDelayed(value: string): string {
  const [delayed, setDelayed] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDelayed(value), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return delayed;
}

/**
 * Loads the next page and moves the focus to its first row that takes it, because the button goes with the
 * last page. `selector` finds every row's control, in order; `list` names the list and the search shown.
 */
export function useContinued(list: string, length: number, selector: string, read: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const [continued, setContinued] = useState<{
    list: string;
    from: number;
    button: Element | null;
  } | null>(null);
  useEffect(() => {
    if (continued === null || (continued.list === list && length <= continued.from)) return;
    setContinued(null);
    if (continued.list !== list) return;
    // Only for someone still waiting there: whoever moved on, to the search for example, stays. When the
    // button is gone, the focus is on whatever holds the list: the page, or the dialog around it.
    const { activeElement } = document;
    const waiting = activeElement === continued.button || activeElement?.contains(ref.current);
    if (activeElement !== null && !waiting) return;
    const controls = [...(ref.current?.querySelectorAll<HTMLElement>(selector) ?? [])];
    controls.find((one, index) => index >= continued.from && !one.matches(':disabled'))?.focus();
  }, [continued, list, length, selector]);
  const loadMore = (): void => {
    const { activeElement } = document;
    setContinued({
      list,
      from: length,
      button: activeElement instanceof HTMLButtonElement ? activeElement : null,
    });
    read();
  };
  return { ref, loadMore };
}
