// The app's single engine pool. Its size can be set with `?engines=N` in the
// query string (1–8); the default follows spec §9.
import { createWebEngine, createWebPool } from '@gadgetlab/engine/web';
import { defaultPoolSize, type EnginePool } from '@gadgetlab/engine';

function requestedSize(): number {
  const raw = new URLSearchParams(location.search).get('engines');
  const n = raw === null ? NaN : Number(raw);
  if (Number.isInteger(n) && n >= 1 && n <= 8) return n;
  return defaultPoolSize(navigator.hardwareConcurrency || 1);
}

let pool: EnginePool | undefined;

export function getPool(): EnginePool {
  pool ??= createWebPool(requestedSize());
  return pool;
}

export { createWebEngine, createWebPool };
