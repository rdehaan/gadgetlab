// Browser entry point: each engine runs clingo in its own web worker, and the
// wasm file is served from the app's own origin (spec §9, "Solver").
import { createClient, type ClingoWorker } from 'clingo-wasm/dist/client.js';
import type { Replies } from 'clingo-wasm/dist/protocol.js';
import wasmUrl from 'clingo-wasm/dist/clingo.wasm?url';
import { ClingoEngine } from './clingo-engine';
import { EnginePool, defaultPoolSize } from './pool';

function spawn(): ClingoWorker {
  // keep this call a literal: Vite only bundles workers it detects statically
  const worker = new Worker(new URL('./clingo.worker.ts', import.meta.url), { type: 'module' });
  return {
    postMessage: (message) => worker.postMessage(message),
    onReply: (handler) => {
      worker.onmessage = (event: MessageEvent<Replies>) => handler(event.data);
    },
    onError: (handler) =>
      worker.addEventListener('error', (event) => handler(event.message || event)),
    terminate: () => worker.terminate(),
  };
}

/** The absolute URL of the self-hosted wasm file. */
export const clingoWasmUrl = new URL(wasmUrl, location.href).href;

export function createWebEngine(): ClingoEngine {
  return new ClingoEngine({ createClient: () => createClient(spawn), wasmUrl: clingoWasmUrl });
}

export function createWebPool(size = defaultPoolSize(navigator.hardwareConcurrency || 1)): EnginePool {
  return new EnginePool(Array.from({ length: size }, createWebEngine));
}
