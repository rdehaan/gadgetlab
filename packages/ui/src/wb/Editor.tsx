// The text editor (spec §8, "Text editor"): CodeMirror 6 over the whole
// project file, with highlighting, inline diagnostics from lint and clingo,
// completion from core, hover summaries of keywords, and a highlight of the
// active block. The text is the source of truth: every change goes to the
// store, which parses, lints and schedules checks.
import { useEffect, useRef } from 'react';
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import {
  defaultKeymap,
  history,
  historyKeymap,
  isolateHistory,
  indentLess,
  indentMore,
  redo,
  undo,
} from '@codemirror/commands';
import { bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { lintGutter, lintKeymap, setDiagnostics, type Diagnostic } from '@codemirror/lint';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { EditorState, StateEffect, StateField, type Extension } from '@codemirror/state';
import {
  Decoration,
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  hoverTooltip,
  keymap,
  lineNumbers,
  type DecorationSet,
} from '@codemirror/view';
import { blockAt, completions, parseNotes, type ProjectDiagnostic } from '@gadgetlab/core';
import { gdgHighlight, gdgLanguage } from './gdgLanguage';
import { selectFromText } from './canvas/state';
import { openHelp, openTab, setEditorBridge, setText, useWb } from './store';

// ---------------------------------------------------------------------------
// The active block's lines are marked

const setActiveRange = StateEffect.define<{ from: number; to: number } | null>();
const activeLine = Decoration.line({ class: 'cm-activeBlock' });

const activeBlockField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setActiveRange)) continue;
      if (!e.value) return Decoration.none;
      const doc = tr.state.doc;
      const from = Math.min(e.value.from, doc.length);
      const to = Math.min(e.value.to, doc.length);
      const ranges = [];
      for (let l = doc.lineAt(from).number; l <= doc.lineAt(to).number; l++)
        ranges.push(activeLine.range(doc.line(l).from));
      deco = Decoration.set(ranges);
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// ---------------------------------------------------------------------------
// Tab: indent, or move on when the editor was only passed through

let lastTabKey = 0;
if (typeof window !== 'undefined')
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Tab') lastTabKey = Date.now();
    },
    true,
  );
const tabPasses = { on: false };

// ---------------------------------------------------------------------------
// Completion and hover, from core and the help sources

function complete(ctx: CompletionContext): CompletionResult | null {
  const word = ctx.matchBefore(/[A-Za-z_][\w']*/);
  if (!word && !ctx.explicit) return null;
  const { project, fileName } = useWb.getState();
  const type: Record<string, string> = {
    keyword: 'keyword',
    'sub-block': 'type',
    predicate: 'function',
    port: 'variable',
    gadget: 'class',
    formula: 'keyword',
  };
  // inside a block, the names that belong there come before the words of block headers
  const boost: Record<string, number> = { 'sub-block': 20, port: 10, predicate: 5, keyword: -10 };
  const options = completions(project, fileName, ctx.pos).map((c) => ({
    label: c.label,
    type: type[c.type] ?? 'text',
    boost: boost[c.type] ?? 0,
    ...(c.detail ? { detail: c.detail } : {}),
  }));
  return { from: word ? word.from : ctx.pos, options, validFor: /^[\w']*$/ };
}

const keywordHover = hoverTooltip(async (view, pos) => {
  // the help texts are a chunk of their own, loaded on first use
  const { KEYWORD_SUMMARIES } = await import('./help');
  const line = view.state.doc.lineAt(pos);
  const text = line.text;
  let s = pos - line.from;
  let e = s;
  while (s > 0 && /\w/.test(text[s - 1]!)) s--;
  while (e < text.length && /\w/.test(text[e]!)) e++;
  if (s === e) return null;
  let word = text.slice(s, e);
  // two-word sub-blocks: `forward concrete`, …
  const two = /^(\w+)\s+(\w+)/.exec(text.slice(s));
  if (two && KEYWORD_SUMMARIES.has(`${two[1]} ${two[2]}`)) word = `${two[1]} ${two[2]}`;
  const entry = KEYWORD_SUMMARIES.get(word);
  if (!entry) return null;
  return {
    pos: line.from + s,
    end: line.from + e,
    above: true,
    create() {
      const dom = document.createElement('div');
      dom.className = 'cm-keywordHelp';
      const p = document.createElement('p');
      p.textContent = entry.summary.replace(/`/g, '');
      const a = document.createElement('a');
      a.href = `#help=guide/language`;
      a.textContent = `More about ${word}`;
      a.onclick = (ev) => {
        ev.preventDefault();
        openHelp('guide/language', entry.anchor);
      };
      dom.append(p, a);
      return { dom };
    },
  };
});

// ---------------------------------------------------------------------------
// Diagnostics: core's line and column positions become document offsets

function toCm(doc: EditorState['doc'], d: ProjectDiagnostic): Diagnostic | undefined {
  if (d.line === undefined) return undefined;
  const line = doc.line(Math.min(Math.max(1, d.line), doc.lines));
  const from = Math.min(line.from + Math.max(0, (d.col ?? 1) - 1), line.to);
  let to = from;
  if (d.endLine !== undefined && d.endLine <= doc.lines) {
    const el = doc.line(Math.max(1, d.endLine));
    to = Math.min(el.from + Math.max(0, (d.endCol ?? 1) - 1), el.to);
  }
  if (to <= from) to = Math.min(from + 1, line.to);
  if (to < from) to = from;
  const code = d.code;
  return {
    from,
    to,
    severity: d.severity === 'info' ? 'info' : d.severity,
    source: code ?? d.source,
    message: d.message,
    ...(code
      ? {
          renderMessage: () => {
            const span = document.createElement('span');
            span.textContent = `${d.message} `;
            const a = document.createElement('a');
            a.href = `#help=guide/lint`;
            a.textContent = `${code}: help`;
            a.className = 'cm-diagHelp';
            a.onclick = (ev) => {
              ev.preventDefault();
              openHelp('guide/lint', code.toLowerCase());
            };
            span.append(a);
            return span;
          },
        }
      : {}),
  };
}

export function diagnosticsForEditor(
  state: EditorState,
  diags: ProjectDiagnostic[],
  fileName: string,
): Diagnostic[] {
  return diags.filter((d) => d.file === fileName).flatMap((d) => toCm(state.doc, d) ?? []);
}

// ---------------------------------------------------------------------------

// The facts of the canvas selection are marked in the text

const setMarks = StateEffect.define<{ from: number; to: number }[]>();
const factMark = Decoration.mark({ class: 'cm-canvasSelection' });

const marksField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setMarks)) continue;
      const len = tr.state.doc.length;
      deco = Decoration.set(
        e.value
          .filter((r) => r.from < r.to && r.to <= len)
          .sort((a, b) => a.from - b.from)
          .map((r) => factMark.range(r.from, r.to)),
      );
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// ---------------------------------------------------------------------------
// Review notes (M19): `%@` lines are set off from the code, a note's header
// carries its kind, and the line a highlight points at is marked

const NOTE_HEADER =
  /^\s*%@ (question|note|highlight|change|todo|reply|sketch|round|implements|checked)\b/;

function noteDecorations(doc: EditorState['doc'], anchors: number[]): DecorationSet {
  const ranges = [];
  const marked = new Set(anchors);
  for (let l = 1; l <= doc.lines; l++) {
    const line = doc.line(l);
    if (/^\s*%@/.test(line.text)) {
      const kind = NOTE_HEADER.exec(line.text)?.[1];
      ranges.push(
        Decoration.line({
          class: `cm-noteLine${kind ? ` cm-noteHeader cm-note-${kind}` : ''}`,
        }).range(line.from),
      );
    } else if (marked.has(l))
      ranges.push(Decoration.line({ class: 'cm-noteAnchor' }).range(line.from));
  }
  return Decoration.set(ranges);
}

const setNoteAnchors = StateEffect.define<number[]>();

const notesField = StateField.define<{ anchors: number[]; deco: DecorationSet }>({
  create: (state) => ({ anchors: [], deco: noteDecorations(state.doc, []) }),
  update(v, tr) {
    let anchors = v.anchors;
    for (const e of tr.effects) if (e.is(setNoteAnchors)) anchors = e.value;
    if (!tr.docChanged && anchors === v.anchors) return v;
    return { anchors, deco: noteDecorations(tr.state.doc, anchors) };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});

export const baseExtensions: Extension[] = [
  gdgLanguage,
  syntaxHighlighting(gdgHighlight),
  EditorView.lineWrapping,
];

export function Editor() {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);

  useEffect(() => {
    // the cursor moving into a block selects its object, in a preview tab
    let cursorTimer: ReturnType<typeof setTimeout> | undefined;
    const followCursor = EditorView.updateListener.of((u) => {
      if (u.docChanged) setText(u.state.doc.toString());
      if (u.selectionSet && u.view.hasFocus) {
        clearTimeout(cursorTimer);
        const head = u.state.selection.main.head;
        cursorTimer = setTimeout(() => {
          const { project, fileName, active } = useWb.getState();
          const b = blockAt(project, fileName, head);
          if (b && b.name !== active) openTab(b.name, false);
          selectFromText(head);
        }, 150);
      }
    });
    const extensions: Extension[] = [
      ...baseExtensions,
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightActiveLine(),
      history(),
      drawSelection(),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      highlightSelectionMatches(),
      autocompletion({ override: [complete] }),
      lintGutter(),
      keywordHover,
      activeBlockField,
      marksField,
      notesField,
      followCursor,
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...completionKeymap,
        ...lintKeymap,
        // Tab indents, except right after the editor was reached with Tab: then it moves on,
        // so that tabbing through the page does not get stuck here (Escape, then Tab, also
        // leaves the editor)
        {
          key: 'Tab',
          run: (v) => !tabPasses.on && indentMore(v),
          shift: (v) => !tabPasses.on && indentLess(v),
        },
      ]),
      EditorView.domEventHandlers({
        focus: () => {
          tabPasses.on = Date.now() - lastTabKey < 200;
        },
        mousedown: () => {
          // a click comes before the focus it gives: it is not a Tab arriving
          lastTabKey = 0;
          tabPasses.on = false;
        },
        keydown: (e) => {
          if (e.key !== 'Tab' && e.key !== 'Shift') tabPasses.on = false;
        },
      }),
      EditorView.contentAttributes.of({
        'aria-description': 'Tab indents. Press Escape, then Tab, to leave the editor.',
        'aria-label': 'Project text',
        'data-testid': 'editor',
        tabindex: '0',
      }),
    ];
    const state = EditorState.create({ doc: useWb.getState().text, extensions });
    const view = new EditorView({ state, parent: host.current! });
    viewRef.current = view;
    setEditorBridge({
      load(text) {
        // a fresh state: a newly opened project starts with an empty undo history
        view.setState(EditorState.create({ doc: text, extensions }));
      },
      insert(offset, text) {
        view.dispatch({
          changes: { from: Math.min(offset, view.state.doc.length), insert: text },
          selection: { anchor: Math.min(offset, view.state.doc.length) + text.length },
          scrollIntoView: true,
        });
      },
      apply(changes) {
        view.dispatch({
          changes,
          annotations: isolateHistory.of('full'),
          userEvent: 'input.canvas',
        });
      },
      mark(ranges) {
        view.dispatch({ effects: setMarks.of(ranges) });
      },
      reveal(from, to) {
        const len = view.state.doc.length;
        view.dispatch({
          selection: { anchor: Math.min(from, len), head: Math.min(to ?? from, len) },
          effects: EditorView.scrollIntoView(Math.min(from, len), { y: 'start', yMargin: 40 }),
        });
      },
      cursor: () => view.state.selection.main.head,
      selection: () => ({ from: view.state.selection.main.from, to: view.state.selection.main.to }),
      undo: () => undo(view),
      redo: () => redo(view),
      focus: () => view.focus(),
    });
    return () => {
      clearTimeout(cursorTimer);
      setEditorBridge(null);
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  // diagnostics and the active block follow the store
  const diagnostics = useWb((s) => s.snap.diagnostics);
  const fileName = useWb((s) => s.fileName);
  const active = useWb((s) => s.active);
  const project = useWb((s) => s.project);
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch(
      setDiagnostics(view.state, diagnosticsForEditor(view.state, diagnostics, fileName)),
    );
  }, [diagnostics, fileName]);
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const b = active ? project.byName.get(active) : undefined;
    const range = b && b.file.name === fileName ? { from: b.span.start, to: b.span.end } : null;
    view.dispatch({ effects: setActiveRange.of(range) });
  }, [active, project, fileName]);

  // the lines that open highlights point at
  useEffect(() => {
    const view = viewRef.current;
    if (!view || project.files[0]?.name !== fileName) return;
    const anchors = parseNotes(project)
      .threads.filter((t) => t.kind === 'highlight' && t.status !== 'resolved' && t.anchorLine)
      .flatMap((t) =>
        Array.from(
          { length: (t.anchorEnd ?? t.anchorLine!) - t.anchorLine! + 1 },
          (_, k) => t.anchorLine! + k,
        ),
      );
    view.dispatch({ effects: setNoteAnchors.of(anchors) });
  }, [project, fileName]);

  return <div className="editor-host" ref={host} />;
}
