// Lists that are read page by page, the newest first (T3.1, T3.3).
export interface Paged<Row> {
  readonly rows: readonly Row[];
  /** `before` for the next page; null on the last one. */
  readonly next: string | null;
}

/** The newest page on top of the older rows that are on screen, so that nobody loses their place. */
export function onTop<Row>(
  newest: Paged<Row>,
  held: Paged<Row> | null,
  idOf: (row: Row) => string,
): Paged<Row> {
  const last = newest.rows.at(-1);
  if (held === null || newest.next === null || last === undefined) return newest;
  const at = held.rows.findIndex((row) => idOf(row) === idOf(last));
  const below = at === -1 ? [] : held.rows.slice(at + 1);
  return below.length === 0 ? newest : { rows: [...newest.rows, ...below], next: held.next };
}
