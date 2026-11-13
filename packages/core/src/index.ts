// GadgetLab core: parsers, project model, lint, program assembly and checks.
// DOM-free; it receives an AspEngine by injection and never imports clingo
// (spec §9).

/** The project file format version this build reads (spec §3). */
export const FORMAT_VERSION = 1;

/** The app version; kept in step with the release tag. */
export const VERSION = '0.0.0';

export * from './source';
export * from './term';
export * from './statements';
export * from './model';
export * from './schema';
export { parseFile, type ParsedFile } from './parser';
export * from './project';
export * from './lint';
export * from './assemble';
export * from './limits';
export * from './relation';
export * from './check';
