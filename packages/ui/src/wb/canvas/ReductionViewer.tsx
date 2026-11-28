// The reduction viewer (spec §6, "Results"): a source instance on the left,
// its expansion on the right, with the gadget instances of the target as
// groups that collapse to one node. Both sides are read-only graph canvases;
// each can be explored (spec §4) as an instance of its problem.
// A reduction's tab picks a source `instance` block; a test's tab opens rows
// of its results table here.
import { useEffect, useMemo, useState } from 'react';
import {
  collapseGroups,
  exploreFacts,
  getBlock,
  groundFacts,
  isQuantified,
  noteMarkers,
  overlayAtoms,
  parseNotes,
  targetNoteMarkers,
  viewOf,
  type FactBlock,
  type GroundFact,
  type Problem,
  type Provenance,
  type Reduction,
} from '@gadgetlab/core';
import { engineFor, openHelp, useWb } from '../store';
import { GraphCanvas } from './Canvas';
import { FormulaView } from './FormulaView';
import { GridView } from './GridView';
import { select, type ExploreRunner } from './state';
import {
  closeViewer,
  collapseAll,
  overlays,
  saveAsInstance,
  setPaint,
  showInstanceBlock,
  toggleGroup,
  useViewer,
} from './viewer';

/** A block for a read-only canvas of facts that are not a block of the project. */
function pseudoBlock(name: string, problem: Problem): FactBlock {
  return {
    kind: 'instance',
    name,
    problem: { name: problem.name, span: problem.nameSpan },
    nameSpan: problem.nameSpan,
    span: problem.span,
    file: problem.file,
    readOnly: true,
    subs: [],
    statements: [],
  };
}

const answerText = (a: string | undefined) =>
  a === 'yes' ? 'yes-instance' : a === 'no' ? 'no-instance' : a === 'unknown' ? 'not decided' : '';

export function ReductionViewer({ tab, red }: { tab: string; red: Reduction }) {
  const project = useWb((s) => s.project);
  const shown = useViewer((s) => s.shown[tab]);
  const isTest = tab !== red.name;
  const instances = project.blocks.filter(
    (b) => b.kind === 'instance' && b.problem.name === red.source.name,
  );
  const r = shown?.result;
  const target = r?.target;
  const collapsed = useMemo(() => new Set(shown?.collapsed ?? []), [shown?.collapsed]);
  const drawn = useMemo(
    () =>
      target ? collapseGroups(target.problem, target.facts, target.groups, collapsed) : undefined,
    [target, collapsed],
  );
  const paint = useMemo(
    () => (shown ? overlays(shown) : { source: [], target: [], what: '' }),
    [shown],
  );
  const targetOverlay = useMemo(
    () => (target && drawn ? overlayAtoms(target.problem, paint.target, drawn.standsFor) : []),
    [target, drawn, paint],
  );
  // each element's group, for the coloured rings; a collapsed node belongs to its instance
  const groups = useMemo(() => {
    const m = new Map<string, Provenance>(target?.provenance ?? []);
    for (const g of collapsed) m.set(g, { path: [g], local: 'collapsed' });
    return m;
  }, [target, collapsed]);
  // M25: open notes on lines of the source instance block, or of a placed gadget, mark
  // their elements here as on the block's own canvas; the facts of those blocks are ground once
  const doc = useMemo(() => parseNotes(project), [project]);
  const sourceName = shown?.title.startsWith('instance ') ? shown.title.slice(9) : undefined;
  const [blockFacts, setBlockFacts] = useState<Map<string, GroundFact[]>>(() => new Map());
  useEffect(() => {
    const noted = (n: string) =>
      doc.threads.some(
        (t) => t.block === n && t.anchorLine !== undefined && t.status !== 'resolved',
      );
    const names = new Set<string>();
    if (sourceName && noted(sourceName)) names.add(sourceName);
    for (const g of target?.groups ?? []) if (noted(g.gadget)) names.add(g.gadget);
    let live = true;
    void Promise.all(
      [...names].map(async (n): Promise<[string, GroundFact[]]> => {
        const b = project.byName.get(n);
        if (b?.kind !== 'gadget' && b?.kind !== 'instance') return [n, []];
        const g = await groundFacts(project, b, engineFor('interactive'));
        return [n, g.facts];
      }),
    ).then((entries) => {
      if (live) setBlockFacts(new Map(entries));
    });
    return () => {
      live = false;
    };
  }, [project, doc, sourceName, target]);
  const sourceMarks = useMemo(
    () =>
      sourceName && blockFacts.has(sourceName)
        ? noteMarkers(project, doc, sourceName, blockFacts.get(sourceName)!)
        : undefined,
    [project, doc, sourceName, blockFacts],
  );
  const targetMarks = useMemo(
    () =>
      target
        ? targetNoteMarkers(
            project,
            doc,
            target.groups,
            target.provenance,
            (g) => blockFacts.get(g),
            collapsed,
          )
        : undefined,
    [project, doc, target, blockFacts, collapsed],
  );
  const shownSource = r?.source.problem;
  // a source with a formula view (M15) is drawn as a formula, unless the user asks for the graph
  const [sourceGraph, setSourceGraph] = useState(false);
  const sourceFormula = shownSource ? viewOf(shownSource).formula : undefined;
  const sourceBlock = useMemo(
    () => (shownSource ? pseudoBlock(`${tab} (source)`, shownSource) : undefined),
    [shownSource, tab],
  );
  const targetBlock = useMemo(
    () => (target ? pseudoBlock(`${tab} (target)`, target.problem) : undefined),
    [target, tab],
  );
  const sourceProblem = getBlock(project, red.source.name, 'problem');
  // explore mode on a side: its facts as an instance of its problem; not for quantified problems
  const sourceFacts = shown?.facts;
  const exploreSource = useMemo<ExploreRunner | undefined>(
    () =>
      shownSource && sourceFacts && !isQuantified(shownSource)
        ? (pins) =>
            exploreFacts(shownSource, sourceFacts, pins, engineFor('interactive'), {
              label: 'source instance',
              block: red.name,
            })
        : undefined,
    [shownSource, sourceFacts, red.name],
  );
  const exploreTarget = useMemo<ExploreRunner | undefined>(
    () =>
      target && !isQuantified(target.problem)
        ? (pins) =>
            exploreFacts(
              target.problem,
              target.facts.map((f) => f.key),
              pins,
              engineFor('interactive'),
              { label: `target instance: the expansion of ${red.name}`, block: red.name },
            )
        : undefined,
    [target, red.name],
  );

  return (
    <section className="cp rv" aria-label="Reduction viewer" data-testid="reduction-viewer">
      <div className="cp-head">
        <strong>
          {red.source.name} → {red.target.name}
        </strong>
        {!isTest && (
          <label className="small">
            Source instance{' '}
            <select
              data-testid="viewer-instance"
              value={shown?.title.startsWith('instance ') ? shown.title.slice(9) : ''}
              onChange={(e) =>
                e.target.value
                  ? void showInstanceBlock(tab, red.name, e.target.value)
                  : closeViewer(tab)
              }
            >
              <option value="">{instances.length ? 'choose…' : 'none in the project'}</option>
              {instances.map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {shown && (
          <span className="muted small" data-testid="viewer-title">
            {isTest ? shown.title : ''}
            {shown.busy ? ' · expanding…' : ''}
          </span>
        )}
        <span className="wb-spacer" />
        {shown && target && (
          <>
            <label className="wb-chip" title="Paint witnesses on both sides">
              <input
                type="checkbox"
                checked={shown.paint}
                onChange={(e) => setPaint(tab, e.target.checked)}
                data-testid="viewer-paint"
              />{' '}
              witnesses
            </label>
            <button
              data-testid="save-source"
              title="Write the source instance into the project as an instance block"
              onClick={() =>
                saveAsInstance(
                  tab,
                  red.source.name,
                  shown.facts,
                  `${tab}_instance`,
                  `saved from ${shown.title}`,
                )
              }
            >
              Save source
            </button>
            <button
              data-testid="save-target"
              title="Write the expanded target into the project as an instance block"
              onClick={() =>
                saveAsInstance(
                  tab,
                  red.target.name,
                  target.facts.map((f) => f.key),
                  `${tab}_image`,
                  `the image of ${shown.title} under ${red.name}`,
                )
              }
            >
              Save target
            </button>
          </>
        )}
        <button
          className="link"
          onClick={() => openHelp('guide/reductions', 'the-reduction-viewer')}
          title="Help on the reduction viewer"
          aria-label="Help on the reduction viewer"
        >
          ?
        </button>
      </div>
      {!shown ? (
        <p className="muted cp-none" data-testid="viewer-empty">
          {isTest
            ? 'Press View on a row of the instance table, in the results panel, to see that source instance and its image here. Run the test first if the table is empty.'
            : instances.length
              ? 'Choose a source instance to expand the reduction on it.'
              : `Write an instance block of ${red.source.name} to expand the reduction on it, or open a row of one of its tests.`}
        </p>
      ) : r && r.status !== 'ok' && !target ? (
        <p className="wb-banner small" data-testid="viewer-error">
          The reduction cannot be expanded on this instance: {r.message}
        </p>
      ) : null}
      {shown && r && sourceBlock && sourceProblem && (
        <div className="rv-body">
          <div className="rv-side" data-testid="viewer-source">
            <p className="rv-cap small">
              <strong>Source</strong> · {r.source.facts.length} facts
              {r.source.answer && (
                <span className={`rv-answer a-${r.source.answer}`} data-testid="source-answer">
                  {' '}
                  · {answerText(r.source.answer)}
                </span>
              )}
              {sourceFormula && (
                <>
                  {' '}
                  <button
                    className="link"
                    onClick={() => setSourceGraph(!sourceGraph)}
                    data-testid="viewer-source-mode"
                  >
                    {sourceGraph ? 'as a formula' : 'as a graph'}
                  </button>
                </>
              )}
            </p>
            {sourceFormula && !sourceGraph ? (
              <FormulaView
                key={`${tab}:source:${shown.title}`}
                block={undefined}
                problem={r.source.problem}
                facts={r.source.facts}
                editable={false}
                spec={sourceFormula}
                witness={paint.source.length ? paint.source : undefined}
                readOnlyTitle="The source formula, read-only"
              />
            ) : (
              <GraphCanvas
                key={`${tab}:source:${shown.title}`}
                block={sourceBlock}
                problem={r.source.problem}
                facts={r.source.facts}
                editable={false}
                viewKey={`${tab}:source:${shown.facts.join(' ')}`}
                overlay={paint.source}
                {...(sourceMarks ? { marks: sourceMarks } : {})}
                {...(exploreSource ? { explore: exploreSource } : {})}
              />
            )}
          </div>
          {target && targetBlock && drawn && (
            <div className="rv-side" data-testid="viewer-target">
              <p className="rv-cap small">
                <strong>Target</strong> · {target.facts.length} facts in {target.groups.length}{' '}
                gadget instance{target.groups.length === 1 ? '' : 's'}
                {target.answer && (
                  <span className={`rv-answer a-${target.answer}`} data-testid="target-answer">
                    {' '}
                    · {answerText(target.answer)}
                  </span>
                )}
              </p>
              {viewOf(target.problem).grid ? (
                <GridView
                  key={`${tab}:target:${shown.title}`}
                  block={undefined}
                  problem={target.problem}
                  facts={target.facts}
                  spec={viewOf(target.problem).grid!}
                  witness={paint.target.length ? paint.target : undefined}
                  caption="The image as a grid, read-only"
                />
              ) : (
                <GraphCanvas
                  key={`${tab}:target:${shown.title}`}
                  block={targetBlock}
                  problem={target.problem}
                  facts={drawn.facts}
                  editable={false}
                  groups={groups}
                  viewKey={`${tab}:target:${shown.facts.join(' ')}`}
                  overlay={targetOverlay}
                  {...(targetMarks ? { marks: targetMarks } : {})}
                  {...(exploreTarget ? { explore: exploreTarget } : {})}
                />
              )}
            </div>
          )}
          {target && (
            <aside className="rv-groups" aria-label="Gadget instances" data-testid="viewer-groups">
              <p className="small">
                <strong>Gadget instances</strong>
              </p>
              <div className="row">
                <button onClick={() => collapseAll(tab, true)} data-testid="collapse-all">
                  Collapse all
                </button>
                <button onClick={() => collapseAll(tab, false)}>Expand all</button>
              </div>
              <ul>
                {target.groups.map((g) => {
                  const closed = collapsed.has(g.instance);
                  return (
                    <li key={g.instance}>
                      <button
                        className="wb-link"
                        aria-expanded={!closed}
                        title={
                          closed ? 'Expand this instance' : 'Collapse this instance to one node'
                        }
                        onClick={() => toggleGroup(tab, g.instance)}
                        data-testid={`group-${g.instance}`}
                      >
                        {closed ? '▸' : '▾'}
                      </button>{' '}
                      <button
                        className="wb-link"
                        title={`Select the ${g.elements.length} elements of this instance`}
                        onClick={() => select(closed ? [g.instance] : g.elements)}
                      >
                        <code>{g.instance}</code>
                      </button>{' '}
                      <span className="muted small">
                        {g.gadget} · {g.elements.length}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </aside>
          )}
        </div>
      )}
      {shown && paint.what && (
        <p className="rv-foot muted small" data-testid="viewer-painted">
          Painted: {paint.what}.
        </p>
      )}
    </section>
  );
}
