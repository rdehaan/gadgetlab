// The GadgetLab command-line checker (spec §9). Milestone 0 provides the entry
// point only; `check` arrives in milestone 1.
import { VERSION, FORMAT_VERSION } from '@gadgetlab/core';
import { CLINGO_VERSION, CLINGO_WASM_VERSION } from '@gadgetlab/engine';

const USAGE = `Usage: gadgetlab check <project.gdg> [--only <name>] [--json]
       gadgetlab --version`;

export function main(argv: string[]): number {
  const [command] = argv;
  if (command === '--version' || command === '-v') {
    console.log(
      `gadgetlab ${VERSION} (format ${FORMAT_VERSION}, clingo-wasm ${CLINGO_WASM_VERSION}, clingo ${CLINGO_VERSION})`,
    );
    return 0;
  }
  if (command === 'check') {
    console.error('gadgetlab check: not implemented until milestone 1.');
    return 2;
  }
  console.error(USAGE);
  return command === undefined || command === '--help' || command === '-h' ? 0 : 2;
}

process.exitCode = main(process.argv.slice(2));
