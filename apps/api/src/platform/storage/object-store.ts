// The object-store port over R2 (T0.8d, D-107): what a module needs of a bucket, and no more. There is
// no delete and no overwrite here: the erasure ledger may only grow. Structural types keep Node
// tooling type-checking, as with D1.

/** The parts of an R2 bucket binding this port uses. */
export interface R2Like {
  /** Resolves to null when the condition did not hold. */
  put(key: string, value: string, options: { readonly onlyIf: Headers }): Promise<unknown>;
  list(options: { readonly prefix: string; readonly cursor?: string }): Promise<{
    readonly objects: readonly { readonly key: string }[];
    readonly truncated: boolean;
    readonly cursor?: string;
  }>;
}

export interface ObjectStore {
  /** Writes the object unless the key exists. Returns false, and changes nothing, if it does. */
  putIfAbsent(key: string, body: string): Promise<boolean>;
  /** Every key under the prefix. Throws instead of returning a part of them. */
  listKeys(prefix: string): Promise<string[]>;
}

/** Up to 1,000 keys a page: enough for 100,000 entries, and a bound on a run that goes wrong. */
const MAX_PAGES = 100;

export function createObjectStore(bucket: R2Like): ObjectStore {
  return {
    async putIfAbsent(key, body) {
      const onlyIf = new Headers({ 'If-None-Match': '*' });
      return (await bucket.put(key, body, { onlyIf })) !== null;
    },
    async listKeys(prefix) {
      const keys: string[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const listed = await bucket.list({ prefix, ...(cursor === undefined ? {} : { cursor }) });
        for (const { key } of listed.objects) keys.push(key);
        if (!listed.truncated) return keys;
        if (listed.cursor === undefined) throw new Error('A truncated listing had no cursor.');
        cursor = listed.cursor;
      }
      throw new Error('The bucket holds more keys than one run may list.');
    },
  };
}
