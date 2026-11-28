// Review notes (M19): the app's side of the review loop with an AI. The
// notes are `%@` comments in the project text, read by core's `parseNotes`;
// every action here is one text change made through the editor (so undo
// works and the file stays the single source), computed by core's edits.
//
// The panel shows what changed since the last hand-off, the threads (open
// first, the ones waiting for the author marked), the proof sketch with the
// blocks that implement each step, and a form for a new note. The hand-off
// dialog starts the next round: it adds a round line and the `checked` stamp,
// copies the instructions and the project for the AI, and takes the AI's new
// version back. M25: with Claude Code the file itself goes back and forth:
// the hand-off saves it (Firefox downloads it, and `gadgetlab take` picks it
// up), and Load the new version… (or a drop on the window) reads the AI's
// version from disk.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addNoteEdit,
  blockAt,
  handoffPrompt,
  NOTE_KINDS,
  parseNotes,
  parseProject,
  replyEdit,
  reviewOverview,
  roundEdit,
  stampEdit,
  statusEdit,
  stepStatuses,
  STEP_VERDICT_TEXT,
  sketchProject,
  sketchSteps,
  applyChanges,
  compareVersions,
  diffHunks,
  type NoteKind,
  nextSpeaker,
  type NoteThread,
  type ObjectReport,
  type NotesDoc,
  type ObjectState,
  type Project,
} from '@gadgetlab/core';
import { Dialog } from './Dialog';
import { getReviewBase, setReviewBase } from './persist';
import { HelpIcon } from './Results';
import {
  download,
  getEditorBridge,
  chooseFile,
  log,
  openHelp,
  openProject,
  openTab,
  reparseNow,
  runAll,
  saveFile,
  setDialog,
  setSide,
  useWb,
} from './store';

/** The reports of current results: what the hand-off shows the evidence of. */
export function currentReports(objects: ObjectState[]): ObjectReport[] {
  return objects.flatMap((o) => (o.current && o.report ? [o.report] : []));
}

/** The statuses of current results, by block name: what a stamp records. */
export function currentStatuses(objects: ObjectState[]): Map<string, string> {
  return new Map(currentReports(objects).map((r) => [r.name, r.status]));
}

/** Applies one change to the project text as one undoable edit, then reparses. */
function change(c: { from: number; to: number; insert: string }): void {
  const bridge = getEditorBridge();
  if (!bridge) return;
  bridge.apply([c]);
  void reparseNow();
}

/** True if a thread's last word is the AI's and it is open: the author should answer. */
export function waitingForAuthor(t: NoteThread): boolean {
  return t.status === 'open' && nextSpeaker(t) === 'human';
}

/** Open threads waiting for the author, by block (`''` for project-level ones). */
export function waitingByBlock(doc: NotesDoc): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of doc.threads)
    if (waitingForAuthor(t)) out.set(t.block ?? '', (out.get(t.block ?? '') ?? 0) + 1);
  return out;
}

const KIND_LABEL: Record<NoteKind, string> = {
  question: 'Question',
  note: 'Note',
  highlight: 'Highlight',
  change: 'Change request',
  todo: 'To do',
};

function editable(project: Project, fileName: string): boolean {
  return project.files[0]?.name === fileName;
}

/** Moves the editor to a note's first line. */
function goTo(t: { span: { start: number } }, block?: string) {
  if (block) openTab(block, true);
  getEditorBridge()?.reveal(t.span.start);
}

export function NotesPanel() {
  const project = useWb((s) => s.project);
  const fileName = useWb((s) => s.fileName);
  const active = useWb((s) => s.active);
  const objects = useWb((s) => s.snap.objects);
  const doc = useMemo(() => parseNotes(project), [project]);
  const [show, setShow] = useState<'open' | 'all'>('open');
  const [here, setHere] = useState(false);
  const canEdit = editable(project, fileName);
  const focus = useWb((s) => s.noteFocus);
  const threads = doc.threads
    .filter((t) => show === 'all' || t.status === 'open' || t.id === focus?.id)
    .filter((t) => !here || t.block === active)
    // waiting for the author first, then open, then the rest, each in file order
    .sort(
      (a, b) =>
        Number(waitingForAuthor(b)) - Number(waitingForAuthor(a)) ||
        Number(b.status === 'open') - Number(a.status === 'open') ||
        a.span.start - b.span.start,
    );
  const waiting = doc.threads.filter(waitingForAuthor).length;
  const open = doc.threads.filter((t) => t.status === 'open').length;
  return (
    <div className="notes" data-testid="notes-panel">
      <h2 className="wb-results-title">
        Review notes{' '}
        <span className="muted small">
          {doc.revision ? `round ${doc.revision}` : 'no rounds yet'}
        </span>{' '}
        <HelpIcon page="guide/review" />
      </h2>
      <p className="small muted">
        {doc.any
          ? `${open} open thread${open === 1 ? '' : 's'}, ${waiting} waiting for you.`
          : 'This project has no review notes yet. Add one below, or hand the project to an AI to start a review.'}{' '}
        Notes are <code>%@</code> comments in the text: no check reads them.
      </p>
      <div className="row">
        <button
          className="primary"
          onClick={() => setDialog('handoff')}
          disabled={!canEdit}
          data-testid="open-handoff"
          title="Start the next round: copy the project and your notes for the AI, and paste its new version back"
        >
          Hand off to the AI…
        </button>
        <button
          onClick={pickNewVersion}
          disabled={!canEdit}
          data-testid="load-version"
          title="Read the AI's new version of this project from a file; Undo brings this one back"
        >
          Load the new version…
        </button>
      </div>
      <Overview doc={doc} project={project} objects={objects} />
      <section className="wb-section" aria-label="Threads" data-testid="notes-threads">
        <h3>Threads</h3>
        <div className="row small" role="group" aria-label="Which threads">
          <label>
            <input
              type="radio"
              name="notes-show"
              checked={show === 'open'}
              onChange={() => setShow('open')}
            />{' '}
            open ({open})
          </label>
          <label>
            <input
              type="radio"
              name="notes-show"
              checked={show === 'all'}
              onChange={() => setShow('all')}
              data-testid="notes-show-all"
            />{' '}
            all ({doc.threads.length})
          </label>
          <label>
            <input type="checkbox" checked={here} onChange={(e) => setHere(e.target.checked)} />{' '}
            only {active ? <code>{active}</code> : 'the open block'}
          </label>
        </div>
        {threads.length === 0 && (
          <p className="muted small">
            {doc.threads.length ? 'No thread matches.' : 'No threads yet.'}
          </p>
        )}
        <ul className="notes-list">
          {threads.map((t) => (
            <Thread key={t.id} t={t} doc={doc} canEdit={canEdit} />
          ))}
        </ul>
      </section>
      <AddNote doc={doc} canEdit={canEdit} />
      <Sketch doc={doc} objects={objects} project={project} />
      {doc.problems.length > 0 && (
        <section className="wb-section" aria-label="Malformed notes">
          <h3>Malformed note lines</h3>
          <ul className="small">
            {doc.problems.map((p, k) => (
              <li key={k}>
                <button className="wb-link" onClick={() => goTo(p)}>
                  line {project.files[0]?.position(p.span.start).line}
                </button>
                : {p.message}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Overview({
  doc,
  project,
  objects,
}: {
  doc: NotesDoc;
  project: Project;
  objects: ObjectState[];
}) {
  const statuses = useMemo(() => currentStatuses(objects), [objects]);
  const o = useMemo(() => reviewOverview(project, doc, statuses), [project, doc, statuses]);
  const id = useWb((s) => s.id);
  const [base, setBase] = useState<{ text: string; round: number } | null>(null);
  const [showDiff, setShowDiff] = useState(false);
  useEffect(() => {
    let live = true;
    if (id)
      void getReviewBase(id).then((b) => {
        if (live) setBase(b ?? null);
      });
    return () => {
      live = false;
    };
  }, [id, doc.revision]);
  const text = project.files[0]?.text ?? '';
  const diffButton =
    base && base.text !== text ? (
      <button
        className="link small"
        onClick={() => setShowDiff(true)}
        data-testid="show-diff"
        title="The lines that changed since you handed the project off"
      >
        Show the changes line by line
      </button>
    ) : null;
  const diffDialog = showDiff && base && (
    <DiffDialog old={base.text} now={text} round={base.round} onClose={() => setShowDiff(false)} />
  );
  if (o.round === undefined)
    return (
      <section className="wb-section" aria-label="What changed" data-testid="notes-overview">
        <h3>What changed</h3>
        <p className="muted small">
          No hand-off yet. When you hand the project off, the app records each block and its status,
          and the next version is compared with that record.
        </p>
        {diffButton}
        {diffDialog}
      </section>
    );
  const changed = o.entries.filter(
    (e) => e.changed || (e.before && e.after && e.before !== e.after),
  );
  return (
    <section className="wb-section" aria-label="What changed" data-testid="notes-overview">
      <h3>Since the hand-off of round {o.round}</h3>
      {diffButton}
      {diffDialog}
      {changed.length === 0 ? (
        <p className="muted small">No block changed.</p>
      ) : (
        <table className="wb-table small notes-overview">
          <thead>
            <tr>
              <th>Block</th>
              <th>Text</th>
              <th>Status then → now</th>
            </tr>
          </thead>
          <tbody>
            {changed.map((e) => (
              <tr key={e.name} data-testid={`overview-${e.name}`}>
                <td>
                  {!e.removed ? (
                    <button className="wb-link" onClick={() => openTab(e.name, true)}>
                      {e.name}
                    </button>
                  ) : (
                    <s>{e.name}</s>
                  )}
                </td>
                <td>{e.removed ? 'removed' : e.added ? 'new' : e.changed ? 'changed' : '–'}</td>
                <td className={e.after === 'refuted' || e.after === 'error' ? 'v-false' : ''}>
                  {e.before ?? '–'} → {e.after ?? (project.byName.has(e.name) ? 'not run' : '–')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function Thread({ t, doc, canEdit }: { t: NoteThread; doc: NotesDoc; canEdit: boolean }) {
  const project = useWb((s) => s.project);
  const focus = useWb((s) => s.noteFocus);
  const ref = useRef<HTMLLIElement>(null);
  const focused = focus?.id === t.id;
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [focused, focus?.seq]);
  const [reply, setReply] = useState<string | null>(null);
  const waiting = waitingForAuthor(t);
  const send = (resolve: boolean) => {
    if (!reply?.trim()) return;
    const changes = [replyEdit(project, doc, t.id, 'human', reply.trim())];
    if (resolve && t.status !== 'resolved') changes.push(statusEdit(doc, t.id, 'resolved'));
    const text = applyChanges(project.files[0]!.text, changes);
    change({ from: 0, to: project.files[0]!.text.length, insert: text });
    setReply(null);
  };
  return (
    <li
      ref={ref}
      className={`note-card k-${t.kind}${t.status === 'resolved' ? ' resolved' : ''}${waiting ? ' waiting' : ''}${focused ? ' focused' : ''}`}
      data-testid={`note-${t.id}`}
    >
      <div className="note-head">
        <span className={`note-kind k-${t.kind}`}>{KIND_LABEL[t.kind]}</span>
        <code>#{t.id}</code>
        <span className="muted small">by {t.author === 'ai' ? 'the AI' : 'you'}</span>
        {t.status && (
          <span className={`note-status s-${t.status}`} data-testid={`note-status-${t.id}`}>
            {t.status}
          </span>
        )}
        {waiting && <span className="note-waiting">waiting for you</span>}
      </div>
      <div className="note-where small muted">
        {t.block ? (
          <>
            on{' '}
            <button className="wb-link" onClick={() => goTo(t, t.block)}>
              {t.block}
              {t.anchorLine
                ? t.anchorEnd
                  ? `, lines ${t.anchorLine}–${t.anchorEnd}`
                  : `, line ${t.anchorLine}`
                : ''}
            </button>
          </>
        ) : (
          <button className="wb-link" onClick={() => goTo(t)}>
            about the project
          </button>
        )}
        {t.steps.map((s) => (
          <span key={s} className="note-step" title={doc.sketch.find((x) => x.step === s)?.text}>
            {s}
          </span>
        ))}
      </div>
      <p className="note-text">{t.text}</p>
      {t.replies.map((r, k) => (
        <div key={k} className={`note-reply a-${r.author}`}>
          <span className="muted small">{r.author === 'ai' ? 'AI' : 'You'}:</span>{' '}
          <span className="note-text">{r.text}</span>
        </div>
      ))}
      {canEdit && reply === null && (
        <div className="row note-actions">
          <button className="small" onClick={() => setReply('')} data-testid={`reply-${t.id}`}>
            Reply
          </button>
          {t.status === 'open' && (
            <button
              className="small"
              onClick={() => change(statusEdit(doc, t.id, 'resolved'))}
              data-testid={`resolve-${t.id}`}
            >
              Resolve
            </button>
          )}
          {t.status === 'resolved' && (
            <button className="small" onClick={() => change(statusEdit(doc, t.id, 'open'))}>
              Reopen
            </button>
          )}
        </div>
      )}
      {reply !== null && (
        <div className="note-replybox">
          <textarea
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            rows={3}
            aria-label={`Reply to #${t.id}`}
            data-testid={`reply-text-${t.id}`}
            data-autofocus
            placeholder="Your answer. An empty line starts a new paragraph."
          />
          <div className="row">
            <button
              className="primary small"
              onClick={() => send(false)}
              disabled={!reply.trim()}
              data-testid={`send-reply-${t.id}`}
            >
              Reply
            </button>
            {t.status === 'open' && (
              <button className="small" onClick={() => send(true)} disabled={!reply.trim()}>
                Reply and resolve
              </button>
            )}
            <button className="small" onClick={() => setReply(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

function AddNote({ doc, canEdit }: { doc: NotesDoc; canEdit: boolean }) {
  const project = useWb((s) => s.project);
  const fileName = useWb((s) => s.fileName);
  const active = useWb((s) => s.active);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<NoteKind>('question');
  const [about, setAbout] = useState<'block' | 'line' | 'lines' | 'project'>('block');
  const [steps, setSteps] = useState('');
  const [text, setText] = useState('');
  const activeBlock = active ? project.byName.get(active) : undefined;
  const blockOk = activeBlock && activeBlock.file === project.files[0];
  // the line at the cursor, when it lies inside a block of the root file
  const cursor = getEditorBridge()?.cursor() ?? 0;
  const atCursor = blockAt(project, fileName, cursor);
  const cursorLine = project.files[0]?.position(cursor).line;
  // M22: the selected lines, when they span several lines of one block
  const sel = getEditorBridge()?.selection() ?? { from: cursor, to: cursor };
  const selFrom = project.files[0]?.position(sel.from).line ?? 0;
  const selTo = project.files[0]?.position(Math.max(sel.from, sel.to - 1)).line ?? 0;
  const selBlock = blockAt(project, fileName, sel.from);
  const range =
    selBlock && selTo > selFrom && blockAt(project, fileName, sel.to) === selBlock
      ? { block: selBlock.name, from: selFrom, to: selTo }
      : undefined;
  const add = () => {
    if (!text.trim()) return;
    const target =
      about === 'project'
        ? {}
        : about === 'lines' && range
          ? { block: range.block, line: range.from, endLine: range.to }
          : about === 'line' && atCursor
            ? { block: atCursor.name, line: cursorLine! }
            : blockOk
              ? { block: activeBlock.name }
              : {};
    const stepList = steps
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const c = addNoteEdit(project, doc, {
      kind,
      author: 'human',
      text: text.trim(),
      ...(stepList.length ? { steps: stepList } : {}),
      ...target,
    });
    const bridge = getEditorBridge();
    if (c.extra && bridge) {
      bridge.apply([c, c.extra]);
      void reparseNow();
    } else change(c);
    log(`Added ${kind} #${c.id}`);
    setText('');
    setSteps('');
    setOpen(false);
  };
  if (!canEdit) return null;
  return (
    <section className="wb-section" aria-label="Add a note">
      <h3>Add a note</h3>
      {!open ? (
        <button onClick={() => setOpen(true)} data-testid="add-note">
          ＋ New note
        </button>
      ) : (
        <div className="notes-form">
          <label>
            Kind{' '}
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as NoteKind)}
              data-testid="note-kind"
            >
              {NOTE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            About{' '}
            <select
              value={about}
              onChange={(e) => setAbout(e.target.value as typeof about)}
              data-testid="note-about"
            >
              <option value="block" disabled={!blockOk}>
                {blockOk ? `the block ${activeBlock.name}` : 'the open block (none)'}
              </option>
              <option value="lines" disabled={!range}>
                {range
                  ? `lines ${range.from}–${range.to} in ${range.block} (the selection)`
                  : 'the selected lines (none)'}
              </option>
              <option value="line" disabled={!atCursor}>
                {atCursor
                  ? `line ${cursorLine} in ${atCursor.name} (the cursor)`
                  : 'the line at the cursor (none)'}
              </option>
              <option value="project">the whole project</option>
            </select>
          </label>
          {doc.sketch.length > 0 && (
            <label>
              Sketch steps{' '}
              <input
                value={steps}
                onChange={(e) => setSteps(e.target.value)}
                placeholder={doc.sketch
                  .map((s) => s.step)
                  .slice(0, 3)
                  .join(', ')}
                size={12}
              />
            </label>
          )}
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={4}
            aria-label="The note"
            data-testid="note-text"
            data-autofocus
            placeholder="What should the AI know, answer or change? An empty line starts a new paragraph."
          />
          <div className="row">
            <button
              className="primary"
              onClick={add}
              disabled={!text.trim()}
              data-testid="add-note-submit"
            >
              Add {KIND_LABEL[kind].toLowerCase()}
            </button>
            <button onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}

const VERDICT_CLASS: Record<string, string> = {
  refuted: 'v-false',
  error: 'v-false',
  unknown: 'v-warn',
  'not-run': 'muted',
  tested: 'v-warn',
  verified: 'v-true',
};

function Sketch({
  doc,
  objects,
  project,
}: {
  doc: NotesDoc;
  objects: ObjectState[];
  project: Project;
}) {
  // M25: what the current results say about each step, from the blocks that implement it
  const verdicts = useMemo(
    () => new Map(stepStatuses(doc, currentStatuses(objects), project).map((v) => [v.step, v])),
    [doc, objects, project],
  );
  if (doc.sketch.length === 0) return null;
  return (
    <section className="wb-section" aria-label="Proof sketch" data-testid="notes-sketch">
      <h3>Proof sketch</h3>
      <ol className="notes-sketch">
        {doc.sketch.map((s) => {
          const v = verdicts.get(s.step);
          const by = [...doc.implements].filter(([, ss]) => ss.includes(s.step)).map(([b]) => b);
          const about = doc.threads.filter((t) => t.steps.includes(s.step) && t.status === 'open');
          return (
            <li key={s.step} data-testid={`step-${s.step}`}>
              <button className="wb-link note-step" onClick={() => goTo(s)}>
                {s.step}
              </button>{' '}
              <span className="note-text">{s.text}</span>
              {v && v.verdict !== 'missing' && (
                <span
                  className={`small step-verdict ${VERDICT_CLASS[v.verdict] ?? ''}`}
                  data-testid={`step-verdict-${s.step}`}
                  title={v.blocks.map((b) => `${b.name}: ${b.status}`).join('\n')}
                >
                  {' '}
                  · {STEP_VERDICT_TEXT[v.verdict]}
                </span>
              )}
              <div className="small muted">
                {by.length ? (
                  <>
                    implemented by{' '}
                    {by.map((b, k) => (
                      <span key={b}>
                        {k > 0 && ', '}
                        <button className="wb-link" onClick={() => openTab(b, true)}>
                          {b}
                        </button>
                      </span>
                    ))}
                  </>
                ) : (
                  <span className="v-warn">not implemented yet</span>
                )}
                {about.length > 0 && ` · open: ${about.map((t) => `#${t.id}`).join(', ')}`}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** The line diff of the project against the text it had at the hand-off (M22). */
function DiffDialog({
  old,
  now,
  round,
  onClose,
}: {
  old: string;
  now: string;
  round: number;
  onClose: () => void;
}) {
  const hunks = useMemo(() => diffHunks(old, now, 2), [old, now]);
  const added = hunks.reduce((n, h) => n + h.lines.filter((l) => l.kind === 'add').length, 0);
  const removed = hunks.reduce((n, h) => n + h.lines.filter((l) => l.kind === 'del').length, 0);
  return (
    <Dialog
      label="Changes since the hand-off"
      onClose={onClose}
      className="wb-dialog wb-dialog-wide"
    >
      <h2>Changes since the hand-off of round {round}</h2>
      <p className="small muted">
        {added} line{added === 1 ? '' : 's'} added, {removed} removed. Click a line number to go to
        it in the text.
      </p>
      <div className="diff" data-testid="diff-view">
        {hunks.map((h, k) => (
          <div key={k} className="diff-hunk">
            {h.lines.map((l, j) => (
              <div key={j} className={`diff-line d-${l.kind}`}>
                <span className="diff-no">{l.old ?? ''}</span>
                <button
                  className="diff-no link"
                  disabled={l.new === undefined}
                  onClick={() => {
                    if (l.new === undefined) return;
                    const offset =
                      now
                        .split('\n')
                        .slice(0, l.new - 1)
                        .join('\n').length + (l.new > 1 ? 1 : 0);
                    getEditorBridge()?.reveal(offset);
                    onClose();
                  }}
                >
                  {l.new ?? ''}
                </button>
                <span className="diff-sign">
                  {l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}
                </span>
                <code>{l.text || ' '}</code>
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="row">
        <button onClick={onClose}>Close</button>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// The hand-off dialog

/** Takes the project text out of a pasted reply: a ```gdg fence if there is one. */
export function extractProjectText(pasted: string): string {
  const fence = /```(?:gdg)?[^\n]*\n([\s\S]*?)```/.exec(pasted);
  const text = (fence ? fence[1]! : pasted).replace(/^\s+/, '');
  return text.endsWith('\n') ? text : `${text}\n`;
}

/**
 * Takes a new version of the project, from the AI: the text of a file or a
 * pasted reply. Core's `compareVersions` refuses a text that is not a project
 * and an older version (unless the author confirms), and lists the history
 * the new one drops. The new text replaces the old as one undoable edit, and
 * the line diff compares it with the handed-off text (or, without a
 * hand-off, with the text it replaced). Returns what to tell the author.
 */
export async function acceptNewVersion(
  text: string,
  from: string,
  confirmOlder: (message: string) => boolean = (m) => window.confirm(m),
): Promise<{ ok: boolean; message: string }> {
  const { project, fileName, id } = useWb.getState();
  const old = project.files[0]?.text ?? '';
  const c = compareVersions(project, parseProject(text, fileName));
  if (c.verdict === 'invalid') return { ok: false, message: `${from}: ${c.message}.` };
  if (c.verdict === 'same')
    return { ok: false, message: `${from} is the version you have: nothing changed.` };
  if (
    c.verdict === 'older' &&
    !confirmOlder(`${from}: ${c.message}. Load it anyway? (Undo brings this version back.)`)
  )
    return { ok: false, message: `Not loaded: ${c.message}.` };
  if (id) {
    const b = await getReviewBase(id);
    if (!b) await setReviewBase(id, { text: old, round: c.current, at: Date.now() });
  }
  change({ from: 0, to: old.length, insert: text });
  const rounds = c.rounds.map((r) => `round ${r.n} (${r.author})`).join(', ');
  const message =
    `Loaded the new version from ${from}${rounds ? ` with ${rounds}` : ''} (Undo restores the old one).` +
    (c.dropped.length
      ? ` It drops ${c.dropped.join(', ')}: the review keeps all history, so ask the AI why.`
      : '');
  log(message, c.dropped.length ? 'error' : 'info');
  setDialog(null);
  setSide('notes');
  return { ok: true, message };
}

/** Loads a dropped or chosen file as the new version of the open project. */
export async function loadVersionFromFile(file: File): Promise<void> {
  const r = await acceptNewVersion(await file.text(), file.name);
  if (!r.ok) log(r.message, 'error');
}

/** Asks for a file (any browser) and loads it as the new version of the open project. */
export function pickNewVersion(): void {
  chooseFile((file) => void loadVersionFromFile(file));
}

export function HandoffDialog() {
  const project = useWb((s) => s.project);
  const fileName = useWb((s) => s.fileName);
  const objects = useWb((s) => s.snap.objects);
  const doc = useMemo(() => parseNotes(project), [project]);
  const waitingAi = doc.threads.filter((t) => t.status === 'open' && nextSpeaker(t) === 'ai');
  const [summary, setSummary] = useState(() =>
    waitingAi.length ? `Notes for you: ${waitingAi.map((t) => `#${t.id}`).join(', ')}.` : '',
  );
  const [stamp, setStamp] = useState(true);
  const [done, setDone] = useState<string | null>(null);
  const [pasted, setPasted] = useState('');
  const statuses = currentStatuses(objects);
  const notRun = project.blocks.filter(
    (b) =>
      b.file === project.files[0] &&
      !statuses.has(b.name) &&
      objects.some((o) => o.name === b.name),
  ).length;

  const prepare = (): string => {
    const old = project.files[0]!.text;
    let text = old;
    let p = project;
    let d = doc;
    if (stamp) {
      text = applyChanges(text, [roundEdit(p, d, 'human', summary.trim())]);
      p = parseProject(text, fileName);
      d = parseNotes(p);
      text = applyChanges(text, [stampEdit(p, d, statuses)]);
      p = parseProject(text, fileName);
      d = parseNotes(p);
      change({ from: 0, to: old.length, insert: text });
    }
    // M22: the handed-off text, for the line diff against the AI's next version
    const id = useWb.getState().id;
    if (id) void setReviewBase(id, { text, round: parseNotes(p).revision, at: Date.now() });
    return handoffPrompt(
      p,
      d,
      statuses,
      fileName,
      new URL('ai-reference.md', location.href).href,
      currentReports(objects),
    );
  };
  const copy = () => {
    const prompt = prepare();
    void navigator.clipboard?.writeText(prompt).then(
      () =>
        setDone(
          'Copied. Paste it into a chat with the AI, together with your sketch if it is new.',
        ),
      () => setDone('The browser did not allow copying: use Download instead.'),
    );
    if (!navigator.clipboard) setDone('This browser cannot copy: use Download instead.');
  };
  const save = () => {
    download(
      fileName.replace(/\.gdg$/, '') + `.round-${doc.revision + 1}.md`,
      prepare(),
      'text/markdown',
    );
    setDone('Downloaded. Give the file to the AI.');
  };
  const replace = () => {
    void acceptNewVersion(extractProjectText(pasted), 'the pasted text').then((r) => {
      if (!r.ok) setDone(r.message);
    });
  };
  const saveForClaude = async () => {
    prepare();
    const how = await saveFile();
    if (how === 'cancelled') setDone('Not saved.');
    else
      setDone(
        how === 'saved'
          ? `Saved ${useWb.getState().fileName}. In Claude Code, run /gdg-review.`
          : `Downloaded ${fileName}. In Claude Code, run /gdg-review: \`gadgetlab take\` picks the file up from your downloads folder.`,
      );
  };
  return (
    <Dialog
      label="Hand off to the AI"
      onClose={() => setDialog(null)}
      className="wb-dialog wb-dialog-wide"
    >
      <h2>Hand off to the AI</h2>
      <p className="small muted">
        The AI gets instructions for the review loop, the open threads, the statuses of your checks
        and the whole project. It answers your notes, revises the project and returns it with round{' '}
        {doc.revision + 1 + (stamp ? 1 : 0)}.{' '}
        <button className="wb-link" onClick={() => openHelp('guide/review')}>
          How the review works
        </button>
      </p>
      <label className="notes-form">
        What did you do in this round?
        <textarea
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          rows={2}
          data-testid="handoff-summary"
          placeholder="Answered #q4; asked for a second test (#c2)."
        />
      </label>
      <label className="small">
        <input type="checkbox" checked={stamp} onChange={(e) => setStamp(e.target.checked)} /> Add
        round {doc.revision + 1} (you) and record the current statuses, so that the next version can
        be compared with this one
      </label>
      {stamp && notRun > 0 && (
        <p className="small v-warn">
          {notRun} block{notRun === 1 ? ' has' : 's have'} no current result (tests do not run by
          themselves).{' '}
          <button className="wb-link" onClick={runAll} data-testid="handoff-run-all">
            Run all checks
          </button>{' '}
          first to record them.
        </p>
      )}
      <h3>With Claude Code</h3>
      <p className="small muted">
        Saves the project. A browser that cannot write files (Firefox) downloads it, and{' '}
        <code>gadgetlab take</code> picks it up from there.{' '}
        <button className="wb-link" onClick={() => openHelp('guide/claude-code')}>
          Working with Claude Code
        </button>
      </p>
      <div className="row">
        <button className="primary" onClick={() => void saveForClaude()} data-testid="handoff-save">
          Save for Claude Code
        </button>
      </div>
      <h3>With an AI in a chat</h3>
      <div className="row">
        <button onClick={copy} data-testid="handoff-copy">
          Copy for the AI
        </button>
        <button onClick={save} data-testid="handoff-download">
          Download (.md)
        </button>
      </div>
      {done && (
        <p className="small" role="status" data-testid="handoff-done">
          {done}
        </p>
      )}
      <h3>The AI’s new version</h3>
      <p className="small muted">
        Load the file the AI wrote (you can also drop it on the window), or paste the AI’s answer:
        the project file, or a reply with the file in a <code>```gdg</code> block. It replaces the
        text as one edit, so Undo brings the old version back.
      </p>
      <div className="row">
        <button onClick={pickNewVersion} data-testid="handoff-load">
          Load the new version…
        </button>
      </div>
      <textarea
        value={pasted}
        onChange={(e) => setPasted(e.target.value)}
        rows={6}
        aria-label="The AI's new version"
        data-testid="handoff-paste"
        className="notes-paste"
      />
      <div className="row">
        <button onClick={replace} disabled={!pasted.trim()} data-testid="handoff-replace">
          Replace the project text
        </button>
        <button onClick={() => setDialog(null)}>Close</button>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// A review from a proof sketch (M25)

/**
 * Starts a review from a proof sketch typed or pasted into the app: core's
 * `sketchProject` writes a new project with the steps as `%@ sketch` lines,
 * and the hand-off dialog opens on it, so that the AI (in a chat or Claude
 * Code) builds the first version from the file.
 */
export function SketchDialog() {
  const [name, setName] = useState('reduction');
  const [text, setText] = useState('');
  const parsed = useMemo(() => sketchSteps(text), [text]);
  const file = `${name.trim().replace(/\.gdg$/i, '') || 'reduction'}.gdg`;
  const create = async () => {
    await openProject(sketchProject(text), file);
    setSide('notes');
    setDialog('handoff');
  };
  return (
    <Dialog
      label="Start a review from a proof sketch"
      onClose={() => setDialog(null)}
      className="wb-dialog wb-dialog-wide"
    >
      <h2>Start a review from a proof sketch</h2>
      <p className="small muted">
        Type or paste your sketch. Number its steps (<code>S1:</code>, <code>1.</code>,{' '}
        <code>2)</code>, <code>S2a:</code>): each becomes a step the project refers to. Without
        numbers, each paragraph is a step. The new project holds only the sketch; the AI builds the
        rest from it.{' '}
        <button className="wb-link" onClick={() => openHelp('guide/claude-code')}>
          Working with Claude Code
        </button>
      </p>
      <label className="notes-form">
        File name
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          data-testid="sketch-name"
          spellCheck={false}
        />
      </label>
      <label className="notes-form">
        Proof sketch
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={10}
          data-testid="sketch-text"
          placeholder={
            'A reduction from 3-SAT to Independent Set.\n\nS1: For every clause, a triangle on its three literal occurrences.\nS2: An edge between any two complementary occurrences.\nS3: k is the number of clauses.'
          }
        />
      </label>
      {parsed.steps.length > 0 && (
        <div className="small" data-testid="sketch-steps">
          {parsed.steps.length} step{parsed.steps.length === 1 ? '' : 's'}:{' '}
          {parsed.steps.map((s) => s.step).join(', ')}
          {parsed.preamble && ' (the text before the first step becomes a note)'}
        </div>
      )}
      <div className="row">
        <button
          className="primary"
          disabled={!parsed.steps.length}
          onClick={() => void create()}
          data-testid="sketch-create"
        >
          Create {file} and hand it off…
        </button>
        <button onClick={() => setDialog(null)}>Cancel</button>
      </div>
    </Dialog>
  );
}
