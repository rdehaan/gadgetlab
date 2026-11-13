// Fingerprints and the result cache (spec §9, "Check scheduler").
//
// A fingerprint is a SHA-256 hash of everything a check's outcome depends on:
// the assembled programs, the solve options and constants, the formula or
// table, the relevant limits, and the engine version. It is computed with the
// Web Crypto API, available in browsers and in Node. A stored result whose
// fingerprint differs from the current one is Stale; an unchanged check is
// never re-run.

/** Serialises a value as JSON with object keys sorted, so equal inputs hash equally. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : v,
  );
}

/** `sha256:<hex>` of the canonical JSON of `inputs`. */
export async function fingerprint(inputs: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(inputs));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  return `sha256:${hex}`;
}

/** Results stored by fingerprint. The UI keeps one in IndexedDB; the CLI in memory. */
export interface ResultCache<T> {
  get(fingerprint: string): T | undefined | Promise<T | undefined>;
  set(fingerprint: string, value: T): void | Promise<void>;
}

export class MemoryCache<T> implements ResultCache<T> {
  private readonly map = new Map<string, T>();
  get(fingerprint: string): T | undefined {
    return this.map.get(fingerprint);
  }
  set(fingerprint: string, value: T): void {
    this.map.set(fingerprint, value);
  }
  get size(): number {
    return this.map.size;
  }
}

/** True if a stored result no longer matches the current inputs. */
export function isStale(stored: { fingerprint?: string }, current: string): boolean {
  return stored.fingerprint !== current;
}
