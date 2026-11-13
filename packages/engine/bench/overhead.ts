// Measures per-call overhead of the engine in Node (spec §12, milestone 0).
// Run with: pnpm --filter @gadgetlab/engine bench
import { availableParallelism } from 'node:os';
import { createNodeEngine, createNodePool } from '../src/node';
import { measureOverhead, formatReport } from '../src/measure';

const calls = Number(process.argv[2] ?? 500);
const report = await measureOverhead({
  createEngine: createNodeEngine,
  createPool: (n) => createNodePool(n),
  poolSize: Math.min(4, Math.max(1, availableParallelism() - 1)),
  calls,
});
console.log(formatReport(report, `Node ${process.version}, ${availableParallelism()} hardware threads`));
process.exit(0);
