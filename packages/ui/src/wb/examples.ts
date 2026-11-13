// The example projects bundled with the app, and the library files they
// include. A relative include of a bundled library file resolves from here;
// includes from a folder or a URL are managed from milestone 8 on.
const exampleFiles = import.meta.glob('../../../../examples/*.gdg', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const libraryFiles = import.meta.glob('../../../../examples/lib/*.gdg', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

export const EXAMPLES = Object.entries(exampleFiles).map(([path, text]) => {
  const file = path.replace(/^.*\//, '');
  const first = /^%\s*(.+)$/m.exec(text)?.[1];
  return { file, text, title: first ?? file };
});

/** Bundled library files by their path relative to an example, such as `lib/x.gdg`. */
export const LIBRARY: ReadonlyMap<string, string> = new Map(
  Object.entries(libraryFiles).map(([path, text]) => [path.replace(/^.*\/examples\//, ''), text]),
);
