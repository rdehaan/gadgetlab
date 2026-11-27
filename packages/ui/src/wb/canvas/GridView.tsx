// The grid view (M16): a renderer for problems whose view has a `grid` line,
// such as grid tiling. Cells sit at their row and column; each lists its
// entries (the instance's facts about the cell, such as the allowed pairs),
// and a painted witness marks the entries it picks. Read-only: edit the facts
// in the text or the fact table.
import { useMemo } from 'react';
import {
  gridScene,
  type FactBlock,
  type GridSpec,
  type GroundFact,
  type Problem,
} from '@gadgetlab/core';
import { clearPainted, paintInstance, useCanvas } from './state';

export function GridView({
  block,
  problem,
  facts,
  spec,
  witness,
  caption,
}: {
  block: FactBlock | undefined;
  problem: Problem;
  facts: GroundFact[] | string[];
  spec: GridSpec;
  /** A witness to mark, when the caller paints (the reduction viewer). */
  witness?: string[] | undefined;
  caption?: string;
}) {
  const painted = useCanvas((s) => s.painted);
  const busy = useCanvas((s) => s.busy);
  const keys = useMemo(() => facts.map((f) => (typeof f === 'string' ? f : f.key)), [facts]);
  const atoms = witness ?? (block && painted?.block === block.name ? painted.atoms : undefined);
  const scene = useMemo(() => gridScene(problem, spec, keys, atoms), [problem, spec, keys, atoms]);
  const at = new Map(scene.cells.map((c) => [`${c.row},${c.col}`, c]));
  return (
    <div className="gv" data-testid="grid-view">
      {caption && <p className="muted small">{caption}</p>}
      {block?.kind === 'instance' && !caption && (
        <div className="row">
          <button onClick={() => void paintInstance()} disabled={busy} data-testid="solve-instance">
            Solve
          </button>
          {painted?.block === block.name && <button onClick={clearPainted}>Clear</button>}
        </div>
      )}
      {scene.cells.length === 0 ? (
        <p className="muted small">No cells.</p>
      ) : (
        <table className="gv-table" aria-label="Grid">
          <thead>
            <tr>
              <th></th>
              {scene.cols.map((c) => (
                <th key={c} scope="col">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {scene.rows.map((r) => (
              <tr key={r}>
                <th scope="row">{r}</th>
                {scene.cols.map((c) => {
                  const cell = at.get(`${r},${c}`);
                  return (
                    <td key={c} data-testid={cell ? `gv-cell-${cell.name}` : undefined}>
                      {cell && (
                        <>
                          <span className="gv-name">{cell.name}</span>
                          <span className="gv-entries">
                            {cell.entries.map((e) => (
                              <span
                                key={`${e.pred}:${e.text}`}
                                className={`gv-entry${e.marked ? ' gv-marked' : ''}${e.witnessOnly ? ' gv-extra' : ''}`}
                                title={`${e.pred}(${cell.name}, ${e.text.replace(/:/g, ', ')})${e.marked ? ': picked' : ''}`}
                              >
                                {e.text}
                              </span>
                            ))}
                          </span>
                        </>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {scene.painted && (
        <p className="small muted" data-testid="gv-summary">
          {scene.cells.filter((c) => c.entries.some((e) => e.marked)).length} of{' '}
          {scene.cells.length} cells with a pick
        </p>
      )}
    </div>
  );
}
