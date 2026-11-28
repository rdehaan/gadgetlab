// Export and import (spec §10, "Import and export"): the project file, one
// block as a fragment file, and a fragment file read into this project with
// its name clashes resolved in a dialog. The fragment logic is core's.
import { useState } from 'react';
import {
  exportFragment,
  FragmentError,
  importFragment,
  isExportable,
  type FragmentClash,
} from '@gadgetlab/core';
import { Dialog } from './Dialog';
import { exportBlockTex, exportSummaryTex } from './texExports';
import { download, getEditorBridge, log, openTab, reparseNow, setDialog, useWb } from './store';

interface Pending {
  fileName: string;
  text: string;
  clashes: FragmentClash[];
  /** Per clashing block: the new name, or null to leave it out. */
  decisions: Record<string, string | null>;
}

export function TransferDialog() {
  const project = useWb((s) => s.project);
  const active = useWb((s) => s.active);
  const fileName = useWb((s) => s.fileName);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const block = active ? project.byName.get(active) : undefined;
  const exportable = block && isExportable(block) ? block : undefined;
  const texBlock =
    block && (block.kind === 'instance' || block.kind === 'gadget') ? block : undefined;

  const attempt = async (name: string, text: string, decisions: Record<string, string | null>) => {
    setError(null);
    try {
      // the project as it is now, not as it was when the dialog opened
      const r = importFragment(useWb.getState().project, text, decisions);
      if ('clashes' in r) {
        const next = { ...decisions };
        for (const c of r.clashes)
          if (typeof next[c.name] !== 'string') next[c.name] = c.suggestion;
        setPending({ fileName: name, text, clashes: r.clashes, decisions: next });
        return;
      }
      if (r.added.length === 0) {
        setError('Nothing was imported: every block of the fragment was left out.');
        setPending(null);
        return;
      }
      getEditorBridge()?.apply([r.change]);
      await reparseNow();
      log(
        `Imported ${r.added.join(', ')} from ${name}` +
          (r.skipped.length ? ` (left out: ${r.skipped.join(', ')})` : ''),
      );
      setDialog(null);
      openTab(r.added[0]!, true);
    } catch (e) {
      if (!(e instanceof FragmentError)) throw e;
      setError(e.message);
      setPending(null);
    }
  };

  const pick = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.gdg,text/plain';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (file) await attempt(file.name, await file.text(), {});
    };
    input.click();
  };

  return (
    <Dialog label="Export and import" onClose={() => setDialog(null)}>
      <h2>Export and import</h2>
      {pending === null ? (
        <>
          <h3>Export</h3>
          <div className="wb-stack">
            <button
              data-autofocus
              data-testid="export-project"
              onClick={() => {
                download(fileName, useWb.getState().text);
                log(`Downloaded ${fileName}`);
              }}
            >
              Download the project file
            </button>
            <button
              disabled={!exportable}
              data-testid="export-fragment"
              onClick={() => {
                try {
                  const f = exportFragment(project, exportable!.name);
                  download(f.fileName, f.text);
                  log(`Exported ${f.blocks.join(', ')} as ${f.fileName}`);
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              {exportable
                ? `Export ${exportable.kind} “${exportable.name}” as a fragment`
                : 'Export a fragment: open a problem, instance or gadget first'}
            </button>
          </div>
          <p className="muted small">
            A fragment is an ordinary <code>.gdg</code> file with one problem, instance or gadget; a
            gadget takes its properties and contracts along. The checks of an object are exported as{' '}
            <code>.lp</code> files from its results panel (Show program).
          </p>
          <h3>LaTeX</h3>
          <div className="wb-stack">
            <button
              disabled={!texBlock}
              data-testid="export-tex"
              onClick={() => void exportBlockTex(texBlock!.name)}
            >
              {texBlock
                ? `Figure and table of “${texBlock.name}” (TikZ)`
                : 'Figure and table: open a gadget or instance first'}
            </button>
            <button data-testid="export-summary" onClick={exportSummaryTex}>
              Summary of what was checked
            </button>
          </div>
          <p className="muted small">
            The figure uses the canvas's layout and the painted witness, if any; the summary lists
            the current results in words a paper can quote. <code>gadgetlab tex</code> writes the
            whole write-up. See <a href="#help=guide/latex">Write-ups in LaTeX</a>.
          </p>
          <h3>Import</h3>
          <div className="wb-stack">
            <button data-testid="import-fragment" onClick={pick}>
              Import a fragment file…
            </button>
          </div>
          <p className="muted small">
            The blocks are added at the end of the project, as one step that Undo takes back.
          </p>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void attempt(pending.fileName, pending.text, pending.decisions);
          }}
        >
          <p role="alert">
            {pending.clashes.length === 1 ? 'A name' : 'Some names'} in{' '}
            <code>{pending.fileName}</code> {pending.clashes.length === 1 ? 'is' : 'are'} already
            taken in this project. Give each block another name, or leave it out.
          </p>
          <table className="wb-clashes" data-testid="import-clashes">
            <thead>
              <tr>
                <th scope="col">Block</th>
                <th scope="col">New name</th>
                <th scope="col">Leave out</th>
              </tr>
            </thead>
            <tbody>
              {pending.clashes.map((c, k) => {
                const d = pending.decisions[c.name];
                const put = (v: string | null) =>
                  setPending({ ...pending, decisions: { ...pending.decisions, [c.name]: v } });
                return (
                  <tr key={c.name}>
                    <th scope="row">
                      {c.kind} <code>{c.name}</code>
                    </th>
                    <td>
                      <input
                        type="text"
                        aria-label={`New name for ${c.name}`}
                        {...(k === 0 ? { 'data-autofocus': true } : {})}
                        disabled={d === null}
                        value={d ?? ''}
                        onChange={(e) => put(e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Leave out ${c.name}`}
                        checked={d === null}
                        onChange={(e) => put(e.target.checked ? null : c.suggestion)}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="row">
            <button className="primary" type="submit" data-testid="import-apply">
              Import
            </button>
            <button type="button" onClick={() => setPending(null)}>
              Back
            </button>
          </div>
        </form>
      )}
      {error && (
        <p className="wb-alert" role="alert" data-testid="transfer-error">
          {error}
        </p>
      )}
      {pending === null && (
        <div className="row">
          <button onClick={() => setDialog(null)}>Close</button>
        </div>
      )}
    </Dialog>
  );
}
