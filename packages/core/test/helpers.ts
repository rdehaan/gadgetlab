import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type { AspEngine, SolveRequest, SolveResult } from '@gadgetlab/engine/api';
import { isStdInclude, parseProject, stdLibraryFile, type Project } from '../src/index';

export const examplesDir = new URL('../../../examples/', import.meta.url);
export const libraryDir = new URL('../../../library/', import.meta.url);

/** Reads files from disk, and `std:` includes from the repository's library (M15). */
export function diskLoader(path: string): Promise<string> {
  return isStdInclude(path)
    ? readFile(new URL(stdLibraryFile(path), libraryDir), 'utf8')
    : readFile(path, 'utf8');
}

export function exampleText(name: string): string {
  return readFileSync(new URL(`${name}.gdg`, examplesDir), 'utf8');
}

export function example(name: string): Project {
  return parseProject(exampleText(name), `examples/${name}.gdg`);
}

/** A minimal project header plus the col3 problem of the worked example. */
export const COL3 = `gadgetlab 1
problem col3 {
  sorts    { color = {r, g, b}. }
  instance { node(elem). edge(elem, elem). }
  witness  { col(elem, color). }
  encoding {
    1 { col(N,C) : color(C) } 1 :- node(N).
    :- edge(X,Y), col(X,C), col(Y,C).
  }
  observe {
    state(P,tt) :- port(P), col(P,C), col(t,C).
    state(P,ff) :- port(P), col(P,C), col(f,C).
    state(P,bb) :- port(P), col(P,C), col(base,C).
  }
}
`;

/** A scripted engine: core logic is testable without clingo. */
export function fakeEngine(reply: Partial<SolveResult>): AspEngine & { seen: SolveRequest[] } {
  const seen: SolveRequest[] = [];
  return {
    version: 'fake',
    seen,
    async solve(req) {
      seen.push(req);
      return {
        status: 'sat',
        models: [],
        exhausted: true,
        diagnostics: [],
        stats: { groundMs: 0, solveMs: 0, atoms: 0, rules: 0 },
        ...reply,
      };
    },
  };
}
