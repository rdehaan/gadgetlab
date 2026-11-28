import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// Review notes (milestone 19): the Notes tab lists the threads of the review example, a reply
// and a new note become `%@` lines in the text, and the hand-off adds a round and the stamp,
// copies the prompt, and takes the AI's new version back as one undoable edit.
const ROOT = 'http://localhost:4173/';
const EXAMPLE = readFileSync(
  new URL('../../../examples/review_sat3_to_is.gdg', import.meta.url),
  'utf8',
);

const collectErrors = (page: Page) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
};

async function openText(page: Page, content: string, name: string) {
  await page.goto(ROOT);
  await expect(page.getByTestId('blank-project')).toBeVisible();
  const data = await page.evaluateHandle(
    ([c, n]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([c!], n!, { type: 'text/plain' }));
      return dt;
    },
    [content, name],
  );
  await page.dispatchEvent('.wb', 'drop', { dataTransfer: data });
  await expect(page.getByTestId('file-name')).toContainText(name);
}

// the whole text: the editor renders only the lines in view, so it is read from its state
// (CodeMirror keeps its view on the content element; the property name differs by version)
const editorText = (page: Page) =>
  page.evaluate(() => {
    type View = { view: { state: { doc: { toString(): string } } } };
    const el = document.querySelector('.cm-content') as HTMLElement & {
      cmTile?: View;
      cmView?: View;
    };
    return (el.cmTile ?? el.cmView)?.view.state.doc.toString() ?? '';
  });

test.use({ viewport: { width: 1400, height: 900 } });

test('the Notes tab lists the threads, and a reply becomes a note line', async ({ page }) => {
  const errors = collectErrors(page);
  await openText(page, EXAMPLE, 'review.gdg');
  // two threads wait for the author; the tree marks the test
  await expect(page.getByTestId('side-notes')).toContainText('2');
  await expect(page.getByTestId('tree-notes-tiny')).toHaveText('✎1');
  await page.getByTestId('side-notes').click();
  await expect(page.getByTestId('notes-panel')).toContainText('round 3');
  await expect(page.getByTestId('note-q4')).toContainText('waiting for you');
  await expect(page.getByTestId('note-q1')).toHaveCount(0);
  await page.getByTestId('notes-show-all').check();
  await expect(page.getByTestId('note-q1')).toContainText('Kept at exactly three');
  // the sketch shows what implements each step
  await expect(page.getByTestId('step-S5')).toContainText('implemented by sat3_to_is');
  // the stamp of round 2: the AI changed the reduction since
  await expect(page.getByTestId('overview-sat3_to_is')).toContainText('changed');

  await page.getByTestId('reply-q4').click();
  await page.getByTestId('reply-text-q4').fill('Yes, add it.');
  await page.getByTestId('send-reply-q4').click();
  await expect(page.getByTestId('note-q4')).toContainText('You: Yes, add it.');
  await expect(page.getByTestId('note-q4')).not.toContainText('waiting for you');
  expect(await editorText(page)).toContain('%@ reply #q4 (human): Yes, add it.');
  await page.getByTestId('resolve-t1').click();
  await expect(page.getByTestId('note-status-t1')).toHaveText('resolved');
  expect(await editorText(page)).toContain('%@ todo #t1 (ai, resolved):');
  await expect(page.getByTestId('side-notes')).not.toContainText('1');

  // a new question on the open block
  await page.getByTestId('tree-tri').click();
  await page.getByTestId('side-notes').click();
  await page.getByTestId('add-note').click();
  await page.getByTestId('note-text').fill('Why are the corners ports?');
  await page.getByTestId('add-note-submit').click();
  await expect(page.getByTestId('note-q5')).toContainText('on tri');
  expect(await editorText(page)).toMatch(
    /%@ question #q5 \(human, open\): Why are the corners ports\?\n(%@.*\n)*gadget tri/,
  );
  expect(errors).toEqual([]);
});

test('the hand-off adds a round and the stamp, and takes the new version back', async ({
  page,
  context,
}) => {
  const errors = collectErrors(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openText(page, EXAMPLE, 'review.gdg');
  await page.getByTestId('side-notes').click();
  await page.getByTestId('open-handoff').click();
  await page.getByTestId('handoff-summary').fill('Please answer the open threads.');
  await page.getByTestId('handoff-copy').click();
  await expect(page.getByTestId('handoff-done')).toContainText('Copied');
  const text = await editorText(page);
  expect(text).toContain('%@ round 4 (human): Please answer the open threads.');
  expect(text).toMatch(/%@ checked 4: sat3=none:[0-9a-f]{8}/);
  expect(text.match(/%@ checked/g)).toHaveLength(1);
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(prompt).toContain('# GadgetLab review, round 5: hand-off to the AI');
  expect(prompt).toContain('```gdg\ngadgetlab 1');

  // the AI's answer, in a fenced block, replaces the text
  const next = text
    .replace(
      '%@ round 4 (human): Please answer the open threads.',
      '%@ round 4 (human): Please answer the open threads.\n%@ round 5 (ai): Answered #q4.',
    )
    .replace('test tiny on sat3_to_is', 'test tiny_one on sat3_to_is');
  await page.getByTestId('handoff-paste').fill(`Here it is:\n\n\`\`\`gdg\n${next}\`\`\`\n`);
  await page.getByTestId('handoff-replace').click();
  await expect(page.getByTestId('notes-panel')).toContainText('round 5');
  await expect(page.getByTestId('overview-tiny_one')).toContainText('new');
  await expect(page.getByTestId('overview-tiny')).toContainText('removed');
  // Undo brings the handed-off version back
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('notes-panel')).toContainText('round 4');
  expect(errors).toEqual([]);
});

// Milestone 22: the line diff against the handed-off text, and notes on the canvas
test('the changes since the hand-off show line by line', async ({ page, context }) => {
  const errors = collectErrors(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openText(page, EXAMPLE, 'review.gdg');
  await page.getByTestId('side-notes').click();
  await page.getByTestId('open-handoff').click();
  await page.getByTestId('handoff-copy').click();
  await expect(page.getByTestId('handoff-done')).toContainText('Copied');
  const next = (await editorText(page)).replace(
    'test tiny on sat3_to_is',
    'test tiny_one on sat3_to_is',
  );
  await page.getByTestId('handoff-paste').fill(next);
  await page.getByTestId('handoff-replace').click();
  await page.getByTestId('show-diff').click();
  const diff = page.getByTestId('diff-view');
  await expect(diff.locator('.d-del')).toContainText('test tiny on sat3_to_is');
  await expect(diff.locator('.d-add')).toContainText('test tiny_one on sat3_to_is');
  expect(errors).toEqual([]);
});

test('a note inside a gadget marks its elements on the canvas', async ({ page }) => {
  const errors = collectErrors(page);
  const worked = readFileSync(
    new URL('../../../examples/sat3_to_col3.gdg', import.meta.url),
    'utf8',
  );
  await openText(
    page,
    worked.replace(
      '    edge(a,x). edge(b,y).',
      '    %@ question #q1 (ai, open): Why does x sit between a and the rest?\n    edge(a,x). edge(b,y).',
    ),
    'marks.gdg',
  );
  await page.getByTestId('tree-or2').click();
  await expect(page.getByTestId('note-mark-x')).toBeVisible();
  // the note points at its next line, which holds the five inner edges, not the palette
  await expect(page.getByTestId('note-mark-out')).toBeVisible();
  await expect(page.getByTestId('note-mark-base')).toHaveCount(0);
  await page.getByTestId('note-mark-x').click();
  await expect(page.getByTestId('notes-panel')).toBeVisible();
  await expect(page.getByTestId('note-q1')).toHaveClass(/focused/);
  expect(errors).toEqual([]);
});
