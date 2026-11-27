import type { Locator, Page } from '@playwright/test';

// Cursor placement in the CodeMirror editor that does not depend on the layout.
// The editor wraps long lines, and where a line wraps depends on the fonts and
// the width of the editor pane, which differ between machines. Home and End
// move to the boundary of the visual line, not of the text line, so tests
// that click a line and press Home or End edit the wrong place when the line
// wraps. These helpers click at a character's own position instead.

/** The viewport point just before (`side: 'before'`) or just after the character at `offset`. */
async function charPoint(
  line: Locator,
  offset: number,
  side: 'before' | 'after',
): Promise<{ x: number; y: number }> {
  // a raw mouse click does not scroll, as a locator's click does
  await line.scrollIntoViewIfNeeded();
  return line.evaluate(
    (el, { offset, side }) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let left = offset;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const n = node.textContent?.length ?? 0;
        if (left < n) {
          const range = document.createRange();
          range.setStart(node, left);
          range.setEnd(node, left + 1);
          const r = range.getBoundingClientRect();
          return { x: side === 'before' ? r.left + 1 : r.right - 1, y: r.top + r.height / 2 };
        }
        left -= n;
      }
      throw new Error(`offset ${offset} is beyond the end of the line`);
    },
    { offset, side },
  );
}

/** Puts the cursor in `line` at the character offset `at` of its text, or at its end. */
export async function cursorAt(page: Page, line: Locator, at: number | 'end') {
  const text = (await line.textContent()) ?? '';
  const p =
    at === 'end' || at >= text.length
      ? await charPoint(line, text.length - 1, 'after')
      : await charPoint(line, at, 'before');
  await page.mouse.click(p.x, p.y);
}

/** Puts the cursor in `line` just before the first occurrence of `text`. */
export async function cursorBefore(page: Page, line: Locator, text: string) {
  const at = ((await line.textContent()) ?? '').indexOf(text);
  if (at < 0) throw new Error(`\`${text}\` is not in the line`);
  await cursorAt(page, line, at);
}

/** Selects the whole text of `line`, indentation included. */
export async function selectLine(page: Page, line: Locator) {
  await cursorAt(page, line, 0);
  const text = (await line.textContent()) ?? '';
  const p = await charPoint(line, text.length - 1, 'after');
  await page.keyboard.down('Shift');
  await page.mouse.click(p.x, p.y);
  await page.keyboard.up('Shift');
}
