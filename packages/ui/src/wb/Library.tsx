// The library browser (M15): the problems of the standard library by area,
// with a search, each problem's signature, a known-answer instance, its
// gadgets and claims, and a button that adds `include "std:<name>".` to the
// project. What it shows is core's `libraryEntries`; the texts are bundled.
import { useMemo, useState } from 'react';
import {
  addIncludeChange,
  libraryEntries,
  matchesLibrary,
  type LibraryEntry,
} from '@gadgetlab/core';
import { Dialog } from './Dialog';
import { STD_LIBRARY } from './examples';
import { getEditorBridge, log, openHelp, openTab, reparseNow, setDialog, useWb } from './store';

export function LibraryDialog() {
  const project = useWb((s) => s.project);
  const entries = useMemo(() => libraryEntries(STD_LIBRARY), []);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string>(entries[0]?.target ?? '');
  const shown = entries.filter((e) => matchesLibrary(e, query));
  const entry = entries.find((e) => e.target === selected) ?? shown[0];
  const areas = [...new Set(shown.map((e) => e.area))];
  const root = project.files[0];
  const included = (e: LibraryEntry) =>
    root !== undefined && addIncludeChange(root.text, e.target) === undefined;

  const add = async (e: LibraryEntry) => {
    if (!root) return;
    const change = addIncludeChange(root.text, e.target);
    if (!change) return;
    getEditorBridge()?.apply([change]);
    await reparseNow();
    log(`Included ${e.target}`);
    setDialog(null);
    openTab(e.name, true);
  };

  return (
    <Dialog
      label="Standard library"
      onClose={() => setDialog(null)}
      className="wb-dialog lib-dialog"
    >
      <h2>Standard library</h2>
      <p className="small muted">
        Problems with known answers, a reference and a test, ready to include. Library files are
        read-only in the project. <a href="#help=guide/library">The standard library</a>
      </p>
      <input
        type="search"
        value={query}
        placeholder="Search: a name, an area, a predicate"
        onChange={(e) => setQuery(e.target.value)}
        data-autofocus
        data-testid="lib-search"
        aria-label="Search the library"
      />
      <div className="lib-body">
        <nav className="lib-list" aria-label="Library problems">
          {areas.map((a) => (
            <div key={a}>
              <h3>{a}</h3>
              <ul>
                {shown
                  .filter((e) => e.area === a)
                  .map((e) => (
                    <li key={e.target}>
                      <button
                        className={`wb-link${entry?.target === e.target ? ' active' : ''}`}
                        onClick={() => setSelected(e.target)}
                        data-testid={`lib-${e.name}`}
                        aria-current={entry?.target === e.target}
                      >
                        {e.name}
                      </button>
                      {included(e) && <span className="muted small"> · included</span>}
                    </li>
                  ))}
              </ul>
            </div>
          ))}
          {shown.length === 0 && <p className="muted small">Nothing matches.</p>}
        </nav>
        {entry && (
          <section className="lib-detail" aria-label={entry.name} data-testid="lib-detail">
            <h3>
              <code>{entry.target}</code>
            </h3>
            <p className="small">{entry.summary}</p>
            <table className="wb-table small" hidden={Boolean(entry.generator)}>
              <tbody>
                <tr>
                  <th>Instance</th>
                  <td>
                    <code>{entry.instance}</code>
                  </td>
                </tr>
                <tr>
                  <th>Witness</th>
                  <td>
                    <code>{entry.witness}</code>
                  </td>
                </tr>
                <tr>
                  <th>Has</th>
                  <td>
                    {[
                      ...entry.features,
                      `${entry.knownAnswers} known answers`,
                      ...entry.tests.map((t) => `test ${t}`),
                    ].join(', ')}
                  </td>
                </tr>
                {entry.example && (
                  <tr>
                    <th>An instance</th>
                    <td>
                      <code>{entry.example.name}</code>: <code>{entry.example.facts}</code>{' '}
                      <span className="muted">({entry.example.answer})</span>
                    </td>
                  </tr>
                )}
                {entry.gadgets.length > 0 && (
                  <tr>
                    <th>Gadgets</th>
                    <td>
                      {entry.gadgets.map((g) => (
                        <div key={g.name}>
                          <code>{g.name}</code>
                          {g.variant !== 'concrete' ? ` (${g.variant})` : ''}, ports{' '}
                          <code>{g.ports.join(' ')}</code>
                        </div>
                      ))}
                    </td>
                  </tr>
                )}
                {entry.properties.length > 0 && (
                  <tr>
                    <th>Properties</th>
                    <td>
                      <code>{entry.properties.join(', ')}</code>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            {entry.generator ? (
              <div className="row">
                <code data-testid="lib-usage">{entry.generator.usage}</code>
                <button
                  onClick={() => void navigator.clipboard?.writeText(entry.generator!.usage)}
                  data-testid="lib-copy-usage"
                  title="Copy the line; put it in a test, instead of its instances { … }"
                >
                  Copy
                </button>
                <span className="muted small">
                  a test line: no include needed. See{' '}
                  <button className="wb-link" onClick={() => openHelp('guide/families')}>
                    Families of instances
                  </button>
                </span>
              </div>
            ) : (
              <div className="row">
                <button
                  className="primary"
                  onClick={() => void add(entry)}
                  disabled={included(entry)}
                  data-testid="lib-add"
                >
                  {included(entry) ? 'Included' : 'Add to project'}
                </button>
                <span className="muted small">
                  writes <code>include "{entry.target}".</code> after the version line
                </span>
              </div>
            )}
          </section>
        )}
      </div>
    </Dialog>
  );
}
