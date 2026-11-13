import { describe, expect, it } from 'vitest';
import { lint, loadProject, normalisePath, resolveInclude } from '../src/index';

function loader(files: Record<string, string>) {
  const calls: string[] = [];
  const load = async (path: string) => {
    calls.push(path);
    const text = files[path];
    if (text === undefined) throw new Error('not found');
    return text;
  };
  return { load, calls };
}

describe('include resolution', () => {
  it('resolves relative paths against the including file', () => {
    expect(resolveInclude('examples/main.gdg', 'lib/col3.gdg')).toBe('examples/lib/col3.gdg');
    expect(resolveInclude('examples/main.gdg', '../shared/x.gdg')).toBe('shared/x.gdg');
    expect(resolveInclude('main.gdg', './x.gdg')).toBe('x.gdg');
    expect(resolveInclude('https://example.org/a/b.gdg', 'c.gdg')).toBe(
      'https://example.org/a/c.gdg',
    );
    expect(resolveInclude('a.gdg', 'https://example.org/lib.gdg')).toBe(
      'https://example.org/lib.gdg',
    );
    expect(normalisePath('../a/./b/../c')).toBe('../a/c');
  });

  it('rejects other schemes and absolute paths', () => {
    expect(() => resolveInclude('a.gdg', 'http://example.org/x.gdg')).toThrow(/https/);
    expect(() => resolveInclude('a.gdg', '/etc/x.gdg')).toThrow(/absolute/);
  });
});

describe('loadProject', () => {
  it('loads nested includes once, tolerates cycles, and marks included blocks read-only', async () => {
    const { load, calls } = loader({
      'p/main.gdg':
        'gadgetlab 1\ninclude "lib/a.gdg".\ninclude "lib/b.gdg".\nproblem m { instance { } witness { } encoding { } }',
      'p/lib/a.gdg':
        'gadgetlab 1\ninclude "b.gdg".\nproblem a { instance { } witness { } encoding { } }',
      'p/lib/b.gdg':
        'gadgetlab 1\ninclude "../main.gdg".\nproblem b { instance { } witness { } encoding { } }',
    });
    const p = await loadProject('p/main.gdg', load);
    expect(calls).toEqual(['p/main.gdg', 'p/lib/a.gdg', 'p/lib/b.gdg']);
    expect(p.diagnostics).toEqual([]);
    expect(p.blocks.map((b) => [b.name, b.readOnly])).toEqual([
      ['m', false],
      ['a', true],
      ['b', true],
    ]);
    expect(p.files.map((f) => f.name)).toEqual(['p/main.gdg', 'p/lib/a.gdg', 'p/lib/b.gdg']);
  });

  it('reports a missing include at the include statement', async () => {
    const { load } = loader({ 'main.gdg': 'gadgetlab 1\ninclude "missing.gdg".\n' });
    const p = await loadProject('main.gdg', load);
    expect(p.diagnostics).toMatchObject([
      {
        severity: 'error',
        file: 'main.gdg',
        line: 2,
        message: 'cannot load include `missing.gdg`: not found',
      },
    ]);
  });

  it('reports a name clash between files', async () => {
    const { load } = loader({
      'main.gdg':
        'gadgetlab 1\ninclude "lib.gdg".\nproblem x { instance { } witness { } encoding { } }',
      'lib.gdg': 'gadgetlab 1\nproblem x { instance { } witness { } encoding { } }',
    });
    const p = await loadProject('main.gdg', load);
    const clash = lint(p).filter((d) => d.code === 'L04');
    expect(clash).toHaveLength(1);
    expect(clash[0]!.file).toBe('lib.gdg');
    expect(clash[0]!.message).toMatch(
      /duplicate block name `x`; also defined as a problem at main\.gdg:3:9/,
    );
  });

  it('fails when the root file cannot be read', async () => {
    await expect(loadProject('nope.gdg', loader({}).load)).rejects.toThrow('not found');
  });
});
