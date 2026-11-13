// A read-only, highlighted code view (assembled programs, included files).
import { useEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import { baseExtensions } from './Editor';

export function CodeView({ text, label }: { text: string; label: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: text,
        extensions: [
          ...baseExtensions,
          lineNumbers(),
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          // read-only, but still reachable and scrollable by keyboard
          EditorView.contentAttributes.of({ 'aria-label': label, tabindex: '0' }),
        ],
      }),
    });
    return () => view.destroy();
  }, [text, label]);
  return <div className="wb-codeview" ref={host} />;
}
