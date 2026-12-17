// The object-store ports over R2 (T0.8d, D-107; T0.8c, D-108): what a module needs of a bucket, and no
// more. There is no delete and no overwrite here: the erasure ledger may only grow, and a backup is
// written once. A module that only reads a bucket gets the reader, which cannot write. Structural types
// keep Node tooling type-checking, as with D1.

interface Listing {
  readonly objects: readonly { readonly key: string; readonly size: number }[];
  readonly truncated: boolean;
  readonly cursor?: string;
}

interface ListLike {
  list(options: { readonly prefix: string; readonly cursor?: string }): Promise<Listing>;
}

/** The parts of an R2 bucket binding the store uses. */
export interface R2Like extends ListLike {
  /** Resolves to null when the condition did not hold. */
  put(
    key: string,
    value: string | Uint8Array,
    options: { readonly onlyIf: Headers; readonly customMetadata?: Record<string, string> },
  ): Promise<unknown>;
}

/** The parts of an R2 bucket binding the reader uses. */
export interface R2ReadLike extends ListLike {
  get(key: string): Promise<{
    readonly body: ReadableStream;
    readonly size: number;
    readonly customMetadata?: Record<string, string>;
  } | null>;
}

export interface ObjectStore {
  /** Writes the object unless the key exists. Returns false, and changes nothing, if it does. */
  putIfAbsent(
    key: string,
    body: string | Uint8Array,
    metadata?: Readonly<Record<string, string>>,
  ): Promise<boolean>;
  /** Every key under the prefix. Throws instead of returning a part of them. */
  listKeys(prefix: string): Promise<string[]>;
}

export interface StoredObject {
  readonly key: string;
  readonly size: number;
}

export interface OpenObject {
  readonly size: number;
  readonly metadata: Readonly<Record<string, string>>;
  readonly body: ReadableStream;
}

export interface ObjectReader {
  /** Every object under the prefix. Throws instead of returning a part of them. */
  list(prefix: string): Promise<StoredObject[]>;
  /** The object as a stream, or null when there is none. */
  open(key: string): Promise<OpenObject | null>;
}

/** For apps built outside a request path, such as the contract build: every call throws. */
export const UNAVAILABLE_OBJECT_READER: ObjectReader = {
  list: () => Promise.reject(new Error('No bucket in this context.')),
  open: () => Promise.reject(new Error('No bucket in this context.')),
};

/** Up to 1,000 keys a page: enough for 100,000 entries, and a bound on a run that goes wrong. */
const MAX_PAGES = 100;

async function listAll(bucket: ListLike, prefix: string): Promise<StoredObject[]> {
  const found: StoredObject[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const listed = await bucket.list({ prefix, ...(cursor === undefined ? {} : { cursor }) });
    for (const { key, size } of listed.objects) found.push({ key, size });
    if (!listed.truncated) return found;
    if (listed.cursor === undefined) throw new Error('A truncated listing had no cursor.');
    cursor = listed.cursor;
  }
  throw new Error('The bucket holds more keys than one run may list.');
}

export function createObjectStore(bucket: R2Like): ObjectStore {
  return {
    async putIfAbsent(key, body, metadata) {
      const onlyIf = new Headers({ 'If-None-Match': '*' });
      const options =
        metadata === undefined ? { onlyIf } : { onlyIf, customMetadata: { ...metadata } };
      return (await bucket.put(key, body, options)) !== null;
    },
    listKeys: async (prefix) => (await listAll(bucket, prefix)).map(({ key }) => key),
  };
}

export function createObjectReader(bucket: R2ReadLike): ObjectReader {
  return {
    list: (prefix) => listAll(bucket, prefix),
    async open(key) {
      const object = await bucket.get(key);
      if (object === null) return null;
      return { size: object.size, metadata: object.customMetadata ?? {}, body: object.body };
    },
  };
}
