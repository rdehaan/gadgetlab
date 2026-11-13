// Node entry point: each engine runs clingo in its own worker thread.
import { Worker } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createClient, type ClingoWorker } from 'clingo-wasm/dist/client.js';
import { ClingoEngine } from './clingo-engine';
import { EnginePool, defaultPoolSize } from './pool';

const workerUrl = new URL(import.meta.resolve('clingo-wasm/dist/run.worker.node.js'));
/** In Node, emscripten reads the wasm file from a file-system path. */
const wasmPath = fileURLToPath(import.meta.resolve('clingo-wasm/dist/clingo.wasm'));

function spawn(): ClingoWorker {
  const worker = new Worker(workerUrl);
  return {
    postMessage: (message) => worker.postMessage(message),
    onReply: (handler) => void worker.on('message', handler),
    onError: (handler) => void worker.on('error', handler),
    terminate: () => worker.terminate(),
    ref: () => worker.ref(),
    unref: () => worker.unref(),
  };
}

export function createNodeEngine(): ClingoEngine {
  return new ClingoEngine({ createClient: () => createClient(spawn), wasmUrl: wasmPath });
}

export function createNodePool(size = defaultPoolSize(availableParallelism())): EnginePool {
  return new EnginePool(Array.from({ length: size }, createNodeEngine));
}
