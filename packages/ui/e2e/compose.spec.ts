import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';

// Composition (milestone 5), against the production build: the acceptance
// checks of spec §12 first, then the composite canvas and nested navigation.
const ROOT = 'http://localhost:4173/';
const STUBS = readFileSync(
  new URL('../../core/test/fixtures/stub_workflow.gdg', import.meta.url),
  'utf8',
);

test.use({ viewport: { width: 1500, height: 1000 } });

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

const text = (page: Page) =>
  page.evaluate(() =>
    (globalThis as unknown as { gadgetlab: { text(): string } }).gadgetlab.text(),
  );

async function openText(page: Page, content: string, name = 'composed.gdg') {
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

async function centre(loc: Locator) {
  const box = (await loc.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function drag(page: Page, from: Locator, to: Locator | { x: number; y: number }) {
  const a = await centre(from);
  const b = 'x' in to ? to : await centre(to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
}

const claim = (page: Page, name: string) => page.getByTestId(`claim-${name}`);
/** The hit area of a pin of the composite canvas. */
const pin = (page: Page, id: string) => page.getByTestId(`pin-${id}`).locator('.hit');

test('clause3_iff is Verified in both modes, with 25 rows on each side', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto(ROOT);
  await page.getByTestId('example-sat3_to_col3.gdg').click();
  await page.getByTestId('tree-clause3').click();
  await expect(page.getByTestId('side-abstract')).toHaveText('Abstract (25)', { timeout: 30_000 });
  await expect(page.getByTestId('side-concrete')).toHaveText('Concrete (25)');
  await expect(page.getByTestId('relation-rows')).toHaveText('25 rows');
  await page.getByTestId('side-concrete').click();
  await expect(page.getByTestId('relation-rows')).toHaveText('25 rows');
  await expect(page.getByTestId('gadget-message')).toContainText(
    'abstract and concrete relations agree, 25 rows each',
  );
  const c = claim(page, 'clause3_iff');
  await expect(c).toContainText('Verified', { timeout: 30_000 });
  await c.getByRole('button', { name: /clause3_iff/ }).click();
  await expect(c.getByTestId('binding-abstract')).toContainText('Verified');
  await expect(c.getByTestId('binding-concrete')).toContainText('Verified');
  // the box view shows the two instances and their wiring
  await expect(page.getByTestId('box-o1')).toBeVisible();
  await expect(page.getByTestId('box-o2')).toBeVisible();
  await expect(page.getByTestId('glue-o1.out-o2.a')).toBeAttached();
  await expect(page.getByTestId('box-self')).toBeVisible();
  expect(errors).toEqual([]);
});

test('removing the palette triangle from the composite gives a refinement failure', async ({
  page,
}) => {
  await page.goto(ROOT);
  await page.getByTestId('example-sat3_to_col3.gdg').click();
  await page.getByTestId('tree-clause3').click();
  await expect(page.getByTestId('side-abstract')).toHaveText('Abstract (25)', { timeout: 30_000 });
  // delete the triangle line of clause3's facts in the editor: the line above the forcing edges
  await page
    .locator('.cm-line', { hasText: 'edge(at(o2,out), f). edge(at(o2,out), base).' })
    .click();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('refinement')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('only-concrete')).toContainText('(25)');
  await expect(page.getByTestId('only-abstract')).toContainText('(0)');
  await expect(page.getByTestId('side-abstract')).toHaveText('Abstract (0)');
  await expect(page.getByTestId('results').locator('.wb-results-title')).toContainText('Refuted');
});

test('the stub workflow runs end to end, composing on the canvas', async ({ page }) => {
  const errors = collectErrors(page);
  // 1. stubs and an implementation, but no composite and no implement yet
  const start = STUBS.slice(0, STUBS.indexOf('% 2. compose'))
    .concat(
      `gadget clause3s : col3 composite {
  ports { in(1). in(2). in(3). t. f. base. }
  parts {
  }
  facts {
    node(t;f;base). node(at(o2,out)).
    edge(t,f). edge(f,base). edge(t,base).
    edge(at(o2,out), f). edge(at(o2,out), base).
  }
}

property clause3s_iff on clause3s {
  forall A, B, C in {tt, ff}:
    sat(state(in(1),A), state(in(2),B), state(in(3),C)) <-> (A = tt | B = tt | C = tt).
}
`,
    )
    .concat(STUBS.slice(STUBS.indexOf('% 3. an implementation'), STUBS.indexOf('% 4. tie')));
  await openText(page, start);
  await page.getByTestId('tree-clause3s').click();
  await expect(page.getByTestId('composite-canvas')).toBeVisible({ timeout: 20_000 });

  // 2. compose: drag the stub from the project tree twice
  const svg = page.getByTestId('composite-svg');
  const box = (await svg.boundingBox())!;
  await page
    .getByTestId('tree-or2s')
    .dragTo(svg, { targetPosition: { x: box.width * 0.2, y: box.height * 0.3 } });
  await expect(page.getByTestId('box-o1')).toBeVisible();
  await page
    .getByTestId('tree-or2s')
    .dragTo(svg, { targetPosition: { x: box.width * 0.75, y: box.height * 0.3 } });
  await expect(page.getByTestId('box-o2')).toBeVisible();
  await expect(page.getByTestId('box-o1')).toContainText('(stub)');

  // glue by dragging between pins, expose by dragging onto the frame's ports
  await drag(page, pin(page, 'o1.out'), pin(page, 'o2.a'));
  await expect(page.getByTestId('glue-o1.out-o2.a')).toBeAttached();
  for (const [from, to] of [
    ['o1.a', 'in(1)'],
    ['o1.b', 'in(2)'],
    ['o2.b', 'in(3)'],
  ] as const) {
    await drag(page, pin(page, from), pin(page, `:${to}`));
    await expect(page.getByTestId(`expose-${from}-${to}`)).toBeAttached();
  }
  // the palette pins through the keyboard path
  for (const o of ['o1', 'o2'])
    for (const k of ['t', 'f', 'base']) {
      await page.getByTestId('wire-from').selectOption(`${o}.${k}`);
      await page.getByTestId('wire-to').selectOption(`:${k}`);
      await page.getByTestId('wire').click();
      await expect(page.getByTestId(`expose-${o}.${k}-${k}`)).toBeAttached();
    }
  expect(await text(page)).toContain('glue((o1,out), (o2,a)).');
  expect(await text(page)).toContain('expose((o2,b), in(3)).');

  // checked abstractly: Verified, assuming stubs
  await expect(claim(page, 'clause3s_iff')).toContainText('Verified, assuming stubs', {
    timeout: 30_000,
  });
  await expect(page.getByTestId('gadget-message')).toContainText('not refined');

  // 3–4. implement the stub, with a port renaming
  const end = await text(page);
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\nimplement or2s by or2 with a -> x1, b -> x2, out -> y.\n');
  expect((await text(page)).startsWith(end)).toBe(true);
  await page.getByTestId('tree-clause3s').click();

  // 5. the implement check passes, the refinement runs, and nothing is assumed
  await expect(claim(page, 'clause3s_iff')).toContainText(/Verified(?!, assuming)/, {
    timeout: 30_000,
  });
  await expect(page.getByTestId('side-concrete')).toHaveText('Concrete (25)', { timeout: 30_000 });
  await page.getByTestId('tree-or2s by or2').click();
  await expect(page.getByTestId('results').locator('.wb-results-title')).toContainText('Verified', {
    timeout: 30_000,
  });
  expect(errors).toEqual([]);
});

test('canvas edits keep comments and order, and share undo with the text', async ({ page }) => {
  await page.goto(ROOT);
  await page.getByTestId('example-sat3_to_col3.gdg').click();
  await page.getByTestId('tree-clause3').click();
  await expect(page.getByTestId('box-o2')).toBeVisible({ timeout: 20_000 });
  const before = await text(page);

  // place a third instance with the keyboard path, then remove it again
  await page.getByTestId('place-select').selectOption('or2');
  await page.getByTestId('place').click();
  await expect(page.getByTestId('box-o3')).toBeVisible();
  const placed = await text(page);
  expect(placed).toContain('    place(or2, o3).');
  // comments and the other statements are untouched
  expect(placed.replace('\n    place(or2, o3).', '')).toBe(before);

  // undo from the toolbar restores the text byte for byte; redo brings it back
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByTestId('box-o3')).toHaveCount(0);
  expect(await text(page)).toBe(before);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(page.getByTestId('box-o3')).toBeVisible();

  // glue the new instance, then rename it with F2: parts and layout follow
  await page.getByTestId('wire-from').selectOption('o3.a');
  await page.getByTestId('wire-to').selectOption('o2.out');
  await page.getByTestId('wire').click();
  await expect(page.getByTestId('glue-o3.a-o2.out')).toBeAttached();
  await page.getByTestId('box-o3').click();
  await page.keyboard.press('F2');
  await page.getByTestId('rename-instance').fill('third');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('box-third')).toBeVisible();
  const renamed = await text(page);
  expect(renamed).toContain('place(or2,third).');
  expect(renamed).toContain('glue((third,a),(o2,out)).');

  // deleting the box removes its place and glue facts: back to the text we started from
  await page.getByTestId('box-third').click();
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('box-third')).toHaveCount(0);
  expect(await text(page)).toBe(before);

  // the canvas never edits rules: a rule naming an instance locks it
  await expect(page.getByTestId('expose-o2.t-t')).toHaveClass(/locked/);

  // move a box: its position goes to layout
  const o1 = await page.getByTestId('box-o1').boundingBox();
  await drag(page, page.getByTestId('box-o1'), { x: o1!.x + o1!.width / 2, y: o1!.y - 30 });
  await expect.poll(() => text(page)).toMatch(/layout \{\s*pos\(o1,-?\d+,-?\d+\)\.\s*\}/);
});

test('a box opens its child; the breadcrumb leads back; the flattened view draws the structure', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto(ROOT);
  await page.getByTestId('example-sat3_to_col3.gdg').click();
  await page.getByTestId('tree-clause3').click();
  await expect(page.getByTestId('box-o1')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('box-o1').dblclick();
  await expect(page.getByTestId('breadcrumb')).toContainText('clause3 › o1 › or2');
  await expect(page.getByTestId('el-out')).toBeVisible();
  await page.getByTestId('crumb-0').click();
  await expect(page.getByTestId('box-o1')).toBeVisible();
  await expect(page.getByTestId('breadcrumb')).toHaveCount(0);

  // the flattened view: read-only, grouped by instance
  await page.getByTestId('mode-flat').click();
  await expect(page.getByTestId('el-at(o1,x)')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('el-at(o1,x)')).toHaveAttribute('data-group', 'o1');
  await expect(page.getByTestId('el-in(1)')).toBeVisible();

  // paint a witness of a concrete row on it
  await page.getByTestId('side-concrete').click();
  await page.getByTestId('paint-row-0').click();
  await expect(page.getByTestId('painted')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('el-at(o1,x)')).toHaveAttribute('data-fill', /#/);
  await page.getByTestId('mode-boxes').click();
  await expect(page.getByTestId('box-o1')).toBeVisible();
  expect(errors).toEqual([]);
});
