// The Help area (spec §8): a user guide with a sidebar and full-text search,
// and the AI reference as one page with copy and download buttons. It opens
// from the toolbar, with F1, or by the deep link `#help=<page>`.
import { useEffect, useMemo, useRef, useState } from 'react';
import { highlightCode, tagHighlighter, tags as t } from '@lezer/highlight';
import { gdgLanguage } from './gdgLanguage';
import { AI_REFERENCE, findPage, GUIDE, renderMarkdown, searchGuide } from './help';
import { VERSION } from '@gadgetlab/core';
import { Dialog } from './Dialog';
import { closeHelp, download, log, openHelp, useWb } from './store';

/** The classes of highlighted help code; their colours are in workbench.css. */
const helpHighlighter = tagHighlighter([
  { tag: t.comment, class: 'hl-comment' },
  { tag: t.string, class: 'hl-string' },
  { tag: t.meta, class: 'hl-meta' },
  { tag: t.number, class: 'hl-number' },
  { tag: t.operator, class: 'hl-operator' },
  { tag: t.brace, class: 'hl-operator' },
  { tag: t.variableName, class: 'hl-variable' },
  { tag: t.keyword, class: 'hl-keyword' },
  { tag: t.definition(t.variableName), class: 'hl-definition' },
  { tag: t.heading, class: 'hl-heading' },
  { tag: t.special(t.variableName), class: 'hl-special' },
  { tag: t.atom, class: 'hl-atom' },
]);

/** Highlights the `gdg` code blocks of a rendered help page, with the editor's tokenizer. */
function highlightBlocks(root: HTMLElement) {
  for (const el of root.querySelectorAll<HTMLElement>('pre > code.language-gdg')) {
    const code = el.textContent ?? '';
    el.textContent = '';
    highlightCode(
      code,
      gdgLanguage.parser.parse(code),
      helpHighlighter,
      (text, classes) => {
        const node = document.createTextNode(text);
        if (!classes) return void el.appendChild(node);
        const span = document.createElement('span');
        span.className = classes;
        span.appendChild(node);
        el.appendChild(span);
      },
      () => el.appendChild(document.createTextNode('\n')),
    );
  }
}

export function Help() {
  const page = useWb((s) => s.help) ?? 'guide/getting-started';
  const anchor = useWb((s) => s.helpAnchor);
  const [query, setQuery] = useState('');
  const current = findPage(page) ?? GUIDE[0];
  const isAi = current?.id === 'ai';
  const html = useMemo(() => (current ? renderMarkdown(current.markdown) : ''), [current]);
  const hits = useMemo(() => searchGuide(query), [query]);
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (content.current) highlightBlocks(content.current);
  }, [html]);

  useEffect(() => {
    const el = content.current;
    if (!el) return;
    const target = anchor ? el.querySelector(`[id="${CSS.escape(anchor)}"]`) : null;
    if (target) target.scrollIntoView({ block: 'start' });
    else el.scrollTop = 0;
  }, [html, anchor]);

  const onClick = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a');
    const href = a?.getAttribute('href') ?? '';
    // an anchor on the same page scrolls; it must not replace the `#help=` fragment
    if (href.startsWith('#') && !href.startsWith('#help=')) {
      e.preventDefault();
      if (current) openHelp(current.id, href.slice(1));
      return;
    }
    const target = a?.getAttribute('data-help');
    if (target) {
      e.preventDefault();
      const [id, frag] = target.split('#');
      openHelp(id!, frag ?? null);
    }
  };

  return (
    <Dialog label="Help" onClose={closeHelp} className="wb-help">
      <header className="wb-help-head">
        <div
          role="tablist"
          aria-label="Help"
          onKeyDown={(e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            openHelp(isAi ? 'guide/getting-started' : 'ai');
            const tabs = e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]');
            tabs[isAi ? 0 : 1]?.focus();
          }}
        >
          <button
            role="tab"
            id="help-tab-guide"
            aria-selected={!isAi}
            aria-controls="help-panel"
            tabIndex={isAi ? -1 : 0}
            onClick={() => openHelp('guide/getting-started')}
          >
            User guide
          </button>
          <button
            role="tab"
            id="help-tab-ai"
            aria-selected={isAi}
            aria-controls="help-panel"
            tabIndex={isAi ? 0 : -1}
            onClick={() => openHelp('ai')}
          >
            AI reference
          </button>
        </div>
        <span className="muted small wb-help-version">GadgetLab {VERSION}</span>
        <span className="wb-spacer" />
        {isAi && (
          <>
            <button onClick={() => copy(AI_REFERENCE.markdown, 'Copied the AI reference')}>
              Copy page
            </button>
            <button
              onClick={() => download('ai-reference.md', AI_REFERENCE.markdown, 'text/markdown')}
            >
              Download
            </button>
            <button
              onClick={() => {
                const { text, fileName } = useWb.getState();
                copy(
                  `${AI_REFERENCE.markdown}\n\n---\n\n# Current project: ${fileName}\n\n\`\`\`gdg\n${text}\n\`\`\`\n`,
                  'Copied the AI reference with the project',
                );
              }}
            >
              Copy with project
            </button>
          </>
        )}
        <button onClick={closeHelp} aria-label="Close help">
          Close
        </button>
      </header>
      <div className="wb-help-main">
        {!isAi && (
          <nav className="wb-help-nav" aria-label="Guide pages">
            <input
              type="search"
              placeholder="Search the guide"
              aria-label="Search the guide"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query ? (
              <ul>
                {hits.length === 0 && <li className="muted small">No match.</li>}
                {hits.map((h) => (
                  <li key={h.page.id}>
                    <button className="wb-link" onClick={() => openHelp(h.page.id)}>
                      {h.page.title}
                    </button>
                    <div className="muted small">…{h.snippet}…</div>
                  </li>
                ))}
              </ul>
            ) : (
              <ul>
                {GUIDE.map((p) => (
                  <li key={p.id}>
                    <button
                      className={`wb-link${p.id === current?.id ? ' active' : ''}`}
                      onClick={() => openHelp(p.id)}
                    >
                      {p.title}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </nav>
        )}
        <article
          className="wb-help-content"
          id="help-panel"
          role="tabpanel"
          aria-labelledby={isAi ? 'help-tab-ai' : 'help-tab-guide'}
          tabIndex={0}
          ref={content}
          data-testid="help-content"
          data-page={current?.id}
          onClick={onClick}
          // our own bundled Markdown, rendered without raw HTML (see help.ts)
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </div>
    </Dialog>
  );
}

function copy(text: string, done: string) {
  navigator.clipboard
    ?.writeText(text)
    .then(() => log(done))
    .catch(() => log('The browser did not allow copying to the clipboard', 'error'));
}
