// Reading a list of people page by page while a name is typed: the lists and the choice of a parent.
import { useEffect, useState } from 'react';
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
