// The example projects bundled with the app, the gallery that describes them
// (`examples/gallery.json`, validated by core), and the library files they
// include. A relative include of a bundled library file resolves from here
// when the project has no URL or folder of its own (see includes.ts).
import { parseGallery, type GalleryEntry } from '@gadgetlab/core';
import galleryJson from '../../../../examples/gallery.json';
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

const stdFiles = import.meta.glob('../../../../library/std/*.gdg', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** The standard library (M15) by include target, such as `std:sat3`. */
export const STD_LIBRARY: ReadonlyMap<string, string> = new Map(
  Object.entries(stdFiles).map(([path, text]) => [
    `std:${path.replace(/^.*\//, '').replace(/\.gdg$/, '')}`,
    text,
  ]),
);

export const EXAMPLES = Object.entries(exampleFiles).map(([path, text]) => {
  const file = path.replace(/^.*\//, '');
  const first = /^%\s*(.+)$/m.exec(text)?.[1];
  return { file, text, title: first ?? file };
});

/** Bundled library files by their path relative to an example, such as `lib/x.gdg`. */
export const LIBRARY: ReadonlyMap<string, string> = new Map(
  Object.entries(libraryFiles).map(([path, text]) => [path.replace(/^.*\/examples\//, ''), text]),
);

/** The gallery, in the order of `gallery.json`, with the text of each example. */
export const GALLERY: (GalleryEntry & { text: string })[] = parseGallery(galleryJson).map((g) => ({
  ...g,
  text: EXAMPLES.find((e) => e.file === g.file)?.text ?? '',
}));
