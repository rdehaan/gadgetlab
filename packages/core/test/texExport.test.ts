// Write-ups (milestone 18): TikZ figures, relation tables and the summary of
// checked lemmas, from the worked example.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createNodePool } from '@gadgetlab/engine/node';
import {
  buildOverlay,
  buildScene,
  checkProject,
  getBlock,
  groundFacts,
  layoutOf,
  lemmaSummaryTex,
  projectTex,
  propertyFormulas,
  relationTable,
  relationTex,
  sceneTikz,
  texEscape,
  viewOf,
} from '../src/index';
import { example } from './helpers';

const pool = createNodePool();
afterAll(() => pool.dispose());

describe('texEscape', () => {
  it('escapes the special characters', () => {
    expect(texEscape('a_b & 50% {x} ~ ^ \\ #1 $')).toBe(
      'a\\_b \\& 50\\% \\{x\\} \\textasciitilde{} \\textasciicircum{} \\textbackslash{} \\#1 \\$',
    );
  });
});

describe('TikZ figures', () => {
  it('draw the OR gadget with its shapes, ports and links', async () => {
    const p = example('sat3_to_col3');
    const or2 = getBlock(p, 'or2', 'gadget')!;
    const problem = getBlock(p, 'col3', 'problem')!;
    const g = await groundFacts(p, or2, pool);
    const scene = buildScene(
      problem,
      viewOf(problem),
      g.facts,
      or2.ports.map((x) => x.key),
      layoutOf(or2),
    );
    const tikz = sceneTikz(scene, { title: 'or2' });
    expect(tikz).toContain('\\begin{tikzpicture}');
    expect(tikz).toContain('\\end{tikzpicture}');
    // eight nodes, the six ports doubled, and eight undirected edges
    expect(tikz.match(/\\node\[gl vertex/g)).toHaveLength(8);
    expect(tikz.match(/gl port/g)!.length).toBe(1 + 6);
    expect(tikz.match(/\\draw\[gl link\]/g)).toHaveLength(8);
    expect(tikz).not.toContain('->');
    // a witness: fills from the palette, with colours defined before the picture
    const witness = [
      'col(a,r)',
      'col(b,g)',
      'col(out,r)',
      'col(x,b)',
      'col(y,r)',
      'col(t,r)',
      'col(f,g)',
      'col(base,b)',
    ];
    const painted = sceneTikz(scene, { overlay: buildOverlay(viewOf(problem), witness) });
    expect(painted).toMatch(/\\definecolor\{glcolour1\}\{HTML\}\{[0-9A-F]{6}\}/);
    expect(painted).toContain('fill=glcolour');
  });

  it('use the given positions, and the layout block first', () => {
    const scene = {
      elements: [
        {
          id: 'a',
          term: { t: 'fun', name: 'a', args: [], neg: false },
          kinds: [],
          shape: 'circle',
          attrs: [],
          port: false,
          pos: { x: 60, y: 120 },
        },
        {
          id: 'b_1',
          term: { t: 'fun', name: 'b_1', args: [], neg: false },
          kinds: [],
          shape: 'square',
          attrs: [],
          port: true,
        },
      ],
      links: [
        {
          fact: 'arc(a,b_1)',
          pred: 'arc',
          from: 'a',
          to: 'b_1',
          directed: true,
          label: '',
          locked: false,
        },
      ],
      hypers: [],
      others: [],
      paint: { vertices: {}, links: [], rest: [] },
    } as unknown as Parameters<typeof sceneTikz>[0];
    const tikz = sceneTikz(scene, { positions: new Map([['b_1', { x: 120, y: 0 }]]) });
    expect(tikz).toContain('at (1,-2) {a}');
    expect(tikz).toContain('rectangle, gl port] (gl1) at (2,0) {b\\_1}');
    expect(tikz).toContain('\\draw[gl link, ->] (gl0) -- (gl1);');
  });
});

describe('LaTeX tables and the summary', () => {
  it('write a relation table and what was checked', async () => {
    const p = example('sat3_to_col3');
    const report = await checkProject(p, pool, { tests: false });
    const varg = report.objects.find((o) => o.name === 'varg')!;
    const tex = relationTex(relationTable(varg.relation!));
    expect(tex).toContain('\\begin{tabular}{l l l l l}');
    expect(tex).toContain('pos & neg & t & f & base \\\\');
    expect(tex).toContain('tt & ff & tt & ff & bb \\\\');
    expect(tex.match(/\\\\$/gm)).toHaveLength(3);
    const summary = lemmaSummaryTex(report.objects, { formulas: propertyFormulas(p.blocks) });
    expect(summary).toContain('\\item \\textbf{or2\\_iff} (property)');
    expect(summary).toContain('checked exhaustively for this finite object');
    expect(summary).toContain('\\textbf{or2\\_spec} (contract): the relation equals the contract');
    expect(summary).toContain(
      '\\textbf{clause3} (refinement): its abstract and concrete relations agree',
    );
    // tests were left out of this check, so they are not in the summary, and it says so
    expect(summary).not.toContain('tested on');
    expect(summary).toMatch(/2 objects were not checked and are left out/);
  }, 120_000);

  it('say tested on n instances for a test, never more', () => {
    const tex = lemmaSummaryTex([
      { name: 't', kind: 'test', status: 'tested', test: { summary: { decided: 512 } } } as never,
      { name: 'p', kind: 'property', status: 'refuted' } as never,
    ]);
    expect(tex).toContain(
      'Tested on 512 instances with no counterexample (bounded evidence, not a proof)',
    );
    expect(tex).toContain('Refuted: a counterexample was found');
  });
});

const hasLatex = spawnSync('pdflatex', ['--version']).status === 0;

describe('the whole write-up', () => {
  it('has a file per gadget, the summary, and a document that inputs them', async () => {
    const p = example('sat3_to_col3');
    const report = await checkProject(p, pool, { tests: false });
    const files = await projectTex(p, report, pool);
    expect(files.map((f) => f.file)).toEqual([
      'palette.tex',
      'varg.tex',
      'or2.tex',
      'clause3.tex',
      'summary.tex',
      'writeup.tex',
    ]);
    // a composite has its table but no figure
    expect(files.find((f) => f.file === 'clause3.tex')!.text).not.toContain('tikzpicture');
    expect(files.find((f) => f.file === 'or2.tex')!.text).toContain('tikzpicture');
    const doc = files.find((f) => f.file === 'writeup.tex')!.text;
    expect(doc).toContain('\\input{or2.tex}');
    expect(doc).toContain('\\input{summary.tex}');
    // with a LaTeX installation, the document compiles (skipped without one)
    if (hasLatex) {
      const dir = mkdtempSync(join(tmpdir(), 'gadgetlab-tex-'));
      for (const f of files) writeFileSync(join(dir, f.file), f.text);
      execFileSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', 'writeup.tex'], {
        cwd: dir,
        stdio: 'pipe',
      });
    }
  }, 120_000);
});
