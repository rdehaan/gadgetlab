// A small promise wrapper around IndexedDB: one database, a few object
// stores, get/put/delete/getAll. Every call fails soft: when IndexedDB is
// unavailable (private windows, blocked storage) reads return nothing and
// writes are dropped, and the app keeps working without persistence.

const DB_NAME = 'gadgetlab';
const DB_VERSION = 2;
export type StoreName = 'projects' | 'results' | 'meta' | 'handles' | 'includes';
const STORES: StoreName[] = ['projects', 'results', 'meta', 'handles', 'includes'];

let dbp: Promise<IDBDatabase | undefined> | undefined;

function open(): Promise<IDBDatabase | undefined> {
  dbp ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        for (const s of STORES)
          if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(undefined);
      req.onblocked = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
  return dbp;
}

function run<T>(
  store: StoreName,
  mode: IDBTransactionMode,
  f: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T | undefined> {
  return open().then(
    (db) =>
      new Promise<T | undefined>((resolve) => {
        if (!db) return resolve(undefined);
        try {
          const tx = db.transaction(store, mode);
          const req = f(tx.objectStore(store));
          tx.oncomplete = () => resolve(req.result);
          tx.onerror = () => resolve(undefined);
          tx.onabort = () => resolve(undefined);
        } catch {
          resolve(undefined);
        }
      }),
  );
}

export function idbGet<T>(store: StoreName, key: string): Promise<T | undefined> {
  return run<T>(store, 'readonly', (s) => s.get(key) as IDBRequest<T>);
}

export async function idbPut(store: StoreName, key: string, value: unknown): Promise<void> {
  await run(store, 'readwrite', (s) => s.put(value, key));
}

export async function idbDelete(store: StoreName, key: string): Promise<void> {
  await run(store, 'readwrite', (s) => s.delete(key));
}

export async function idbAll<T>(store: StoreName): Promise<T[]> {
  return (await run<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>)) ?? [];
}
