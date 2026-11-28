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
  // M25: each step's status, from its blocks; nothing has run yet
  await expect(page.getByTestId('step-verdict-S5')).toContainText('not checked yet');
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
  // S1 is implemented by tri and tri_at_most_one: opening them checks them
  await page.getByTestId('tree-tri_at_most_one').click();
  await page.getByTestId('side-notes').click();
  await expect(page.getByTestId('step-verdict-S1')).toContainText('verified');
  // S5 by the reduction, which counts by its tests: they have not run
  await expect(page.getByTestId('step-verdict-S5')).toContainText('not checked yet');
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

// Milestone 25: the loop with Claude Code in a browser that cannot write files (Firefox): the
// hand-off downloads the project, and the AI's version comes back as a file, dropped or chosen.
test('the hand-off saves the file, and the AI’s file comes back as the new version', async ({
  page,
}) => {
  const errors = collectErrors(page);
  // like Firefox: no File System Access API, so saving downloads
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    delete w.showSaveFilePicker;
    delete w.showOpenFilePicker;
    delete w.showDirectoryPicker;
  });
  await openText(page, EXAMPLE, 'review.gdg');
  await page.getByTestId('side-notes').click();
  await page.getByTestId('open-handoff').click();
  await page.getByTestId('handoff-summary').fill('Answered nothing yet.');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('handoff-save').click(),
  ]);
  expect(download.suggestedFilename()).toBe('review.gdg');
  const saved = readFileSync(await download.path(), 'utf8');
  expect(saved).toContain('%@ round 4 (human): Answered nothing yet.');
  expect(saved).toMatch(/%@ checked 4: /);
  await expect(page.getByTestId('handoff-done')).toContainText('gadgetlab take');
  await page.keyboard.press('Escape');

  // Claude Code's version, dropped on the window: a copy of the open file is its new version
  const next = saved
    .replace(
      '%@ round 4 (human): Answered nothing yet.',
      '%@ round 4 (human): Answered nothing yet.\n%@ round 5 (ai): Renamed the test.',
    )
    .replace('test tiny on sat3_to_is', 'test tiny_one on sat3_to_is');
  const drop = async (content: string, name: string) => {
    const data = await page.evaluateHandle(
      ([c, n]) => {
        const dt = new DataTransfer();
        dt.items.add(new File([c!], n!, { type: 'text/plain' }));
        return dt;
      },
      [content, name],
    );
    await page.dispatchEvent('.wb', 'drop', { dataTransfer: data });
  };
  await drop(next, 'review.gdg');
  await expect(page.getByTestId('notes-panel')).toContainText('round 5');
  await expect(page.getByTestId('file-name')).toContainText('review.gdg');
  await expect(page.getByTestId('overview-tiny_one')).toContainText('new');
  await page.getByTestId('show-diff').click();
  await expect(page.getByTestId('diff-view').locator('.d-add')).toHaveText([
    /round 5 \(ai\): Renamed the test\./,
    /test tiny_one on sat3_to_is/,
  ]);
  await page.keyboard.press('Escape');

  // an older version, chosen with Load the new version…, is refused when the author says no
  page.once('dialog', (d) => void d.dismiss());
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByTestId('load-version').click(),
  ]);
  await chooser.setFiles({
    name: 'review(1).gdg',
    mimeType: 'text/plain',
    buffer: Buffer.from(EXAMPLE),
  });
  await expect(page.getByTestId('notes-panel')).toContainText('round 5');
  expect(await editorText(page)).toContain('test tiny_one on sat3_to_is');
  // Undo brings the handed-off version back
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('notes-panel')).toContainText('round 4');
  expect(errors).toEqual([]);
});

// Milestone 25: notes on lines of a gadget or of the source instance mark their elements in
// the reduction viewer too
test('notes mark their elements in the reduction viewer', async ({ page }) => {
  const errors = collectErrors(page);
  const text =
    EXAMPLE.replace(
      '  facts { node(l(1..3)). edge(l(1),l(2)). edge(l(2),l(3)). edge(l(1),l(3)). }',
      '  facts {\n    node(l(1..3)).\n    %@ question #q9 (human, open): Why this edge?\n    edge(l(1),l(2)).\n    edge(l(2),l(3)). edge(l(1),l(3)).\n  }',
    ) +
    '\ninstance one : sat3 {\n  facts {\n    var(x). clause(c1).\n    %@ note #n9 (human): The only clause.\n    lit(c1,1,x,pos). lit(c1,2,x,pos). lit(c1,3,x,neg).\n  }\n}\n';
  await openText(page, text, 'marks.gdg');
  await page.getByTestId('tree-sat3_to_is').click();
  await page.getByTestId('viewer-instance').selectOption('one');
  const source = page.getByTestId('viewer-source');
  const target = page.getByTestId('viewer-target');
  await expect(source.getByTestId('note-mark-c1')).toBeVisible();
  // l(1) and l(2) of the clause's triangle
  await expect(target.locator('[data-testid^="note-mark-"]')).toHaveCount(2);
  await target.locator('[data-testid^="note-mark-"]').first().click();
  await expect(page.getByTestId('note-q9')).toHaveClass(/focused/);
  expect(errors).toEqual([]);
});

// Milestone 25: a review started from a proof sketch typed into the app
test('a proof sketch becomes a project and goes to the hand-off', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto(ROOT);
  await page.getByTestId('sketch-project').click();
  await page.getByTestId('sketch-name').fill('sat3_to_vc');
  await page
    .getByTestId('sketch-text')
    .fill('From 3-SAT to Vertex Cover.\n\n1. A triangle per clause.\n2. An edge per variable.');
  await expect(page.getByTestId('sketch-steps')).toContainText('2 steps: S1, S2');
  await page.getByTestId('sketch-create').click();
  await expect(page.getByTestId('file-name')).toContainText('sat3_to_vc.gdg');
  await expect(page.getByTestId('handoff-save')).toBeVisible();
  expect(await editorText(page)).toBe(
    'gadgetlab 1\n\n%@ note #n1 (human): From 3-SAT to Vertex Cover.\n\n%@ sketch S1: A triangle per clause.\n%@ sketch S2: An edge per variable.\n',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('step-S2')).toContainText('not implemented yet');
  expect(errors).toEqual([]);
});
