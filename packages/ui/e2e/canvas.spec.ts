import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';

// The canvas for concrete objects (milestone 4), against the production
// build. The three acceptance checks of spec §12 come first.
const ROOT = 'http://localhost:4173/';
const EXAMPLE = readFileSync(
  new URL('../../../examples/sat3_to_col3.gdg', import.meta.url),
  'utf8',
);

// room for the canvas above the text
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

/** Opens a project text by dropping it on the window as a file. */
async function openText(page: Page, content: string, name = 'drawn.gdg') {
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

async function openOr2(page: Page) {
  await page.goto(ROOT);
  await page.getByTestId('example-sat3_to_col3.gdg').click();
  await page.getByTestId('tree-or2').click();
  await expect(page.getByTestId('relation-rows')).toHaveText('21 rows', { timeout: 20_000 });
  await expect(page.getByTestId('el-out')).toBeVisible();
}

const el = (page: Page, id: string) => page.getByTestId(`el-${id}`);
const canvas = (page: Page) => page.getByTestId('canvas');

async function centre(loc: Locator) {
  const box = (await loc.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Drags from one element to another with the mouse. */
async function drag(page: Page, from: Locator, to: Locator | { x: number; y: number }) {
  const a = await centre(from);
  const b = 'x' in to ? to : await centre(to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
}

const COL3 = EXAMPLE.slice(EXAMPLE.indexOf('problem col3 {'), EXAMPLE.indexOf('gadget palette'));

const EMPTY_OR2 = `gadgetlab 1

${COL3}gadget or2 : col3 {
  ports { }
  facts {
  }
}

property or2_iff on or2 {
  forall A, B in {tt, ff}:
    sat(state(a,A), state(b,B), state(out,tt)) <-> (A = tt | B = tt).
}
`;

test('or2 can be built from an empty gadget by drawing only', async ({ page }) => {
  const errors = collectErrors(page);
  await openText(page, EMPTY_OR2);
  await page.getByTestId('tree-or2').click();
  await expect(page.getByTestId('fact-count')).toContainText('0 facts');

  // eight vertices, placed with the node tool
  const names = ['a', 'b', 'out', 'x', 'y', 't', 'f', 'base'];
  const spots: [number, number][] = [
    [80, 60],
    [80, 200],
    [360, 130],
    [200, 60],
    [200, 200],
    [480, 60],
    [480, 200],
    [580, 130],
  ];
  await page.getByTestId('tool-node').click();
  for (const [k, [x, y]] of spots.entries()) {
    await canvas(page).click({ position: { x, y } });
    await expect(el(page, `n${k + 1}`)).toBeVisible();
  }
  // rename them with F2
  await page.getByTestId('tool-select').click();
  for (const [k, name] of names.entries()) {
    await el(page, `n${k + 1}`).click();
    await page.keyboard.press('F2');
    await page.getByTestId('rename-input').fill(name);
    await page.keyboard.press('Enter');
    await expect(el(page, name)).toBeVisible();
  }
  // edges: some by dragging with the edge tool, some by clicking both ends, one with the keyboard
  await page.getByTestId('tool-edge').click();
  for (const [u, v] of [
    ['t', 'f'],
    ['f', 'base'],
    ['t', 'base'],
    ['a', 'x'],
    ['b', 'y'],
  ])
    await drag(page, el(page, u!), el(page, v!));
  for (const [u, v] of [
    ['x', 'y'],
    ['x', 'out'],
  ]) {
    await el(page, u!).click();
    await el(page, v!).click();
  }
  await page.getByTestId('tool-select').click();
  await el(page, 'y').click();
  await el(page, 'out').click({ modifiers: ['Shift'] });
  await page.keyboard.press('l');
  await expect(page.getByTestId('fact-count')).toContainText('16 facts');
  // ports: P on a selection, and the context menu
  await el(page, 'a').click();
  for (const id of ['b', 'out', 't', 'f']) await el(page, id).click({ modifiers: ['Shift'] });
  await page.keyboard.press('p');
  await el(page, 'base').click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Make port/ }).click();
  for (const id of ['a', 'b', 'out', 't', 'f', 'base'])
    await expect(el(page, id)).toHaveAttribute('data-port', 'true');

  // the drawn gadget is or2: 21 rows, and its property holds
  await expect(page.getByTestId('relation-rows')).toHaveText('21 rows', { timeout: 20_000 });
  await expect(page.getByTestId('claim-or2_iff').getByTestId('status-or2_iff')).toHaveAttribute(
    'data-status',
    'verified',
    { timeout: 20_000 },
  );
  const t = await text(page);
  for (const fact of ['node(a).', 'edge(a,x).', 'edge(y,out).', 'pos(base,'])
    expect(t).toContain(fact);
  expect(t).toMatch(/ports \{ a\. b\. out\. t\. f\. base\. \}/);
  expect(errors).toEqual([]);
});

test('a canvas edit preserves comments and statement order', async ({ page }) => {
  const commented = EXAMPLE.replace(
    `    node(a;b;out;x;y;t;f;base).
    edge(t,f). edge(f,base). edge(t,base).
    edge(a,x). edge(b,y). edge(x,y). edge(x,out). edge(y,out).`,
    `    % the vertices
    node(a;b;out;x;y;t;f;base).
    edge(t,f). edge(f,base). edge(t,base).   % the palette
    %* inputs, then the middle,
       then the output *%
    edge(a,x). edge(b,y). edge(x,y). edge(x,out). edge(y,out).`,
  );
  expect(commented).not.toBe(EXAMPLE);
  await openText(page, commented, 'commented.gdg');
  await page.getByTestId('tree-or2').click();
  await expect(page.getByTestId('relation-rows')).toHaveText('21 rows', { timeout: 20_000 });

  // delete one edge: exactly one statement goes, nothing else moves
  await page.getByTestId('link-edge(x,y)').click({ force: true });
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('link-edge(x,y)')).toHaveCount(0);
  const afterDelete = commented.replace(' edge(x,y).', '');
  expect(await text(page)).toBe(afterDelete);

  // add a vertex: one statement on a new line after the last one, and its position
  await page.getByTestId('tool-node').click();
  await canvas(page).click({ position: { x: 30, y: 30 } });
  await expect(el(page, 'n1')).toBeVisible();
  const afterAdd = await text(page);
  expect(afterAdd).toContain(
    'edge(x,out). edge(y,out).\n    node(n1).\n  }\n  layout {\n    pos(n1,',
  );
  // dropping the two additions gives back the text before, byte for byte
  expect(
    afterAdd
      .replace('    node(n1).\n', '')
      .replace(/ {2}layout \{\n {4}pos\(n1,-?\d+,-?\d+\)\.\n {2}\}\n/, ''),
  ).toBe(afterDelete);
  await expect(page.getByTestId('relation-rows')).not.toHaveText('21 rows', { timeout: 20_000 });
});

test('undo and redo work across canvas and text', async ({ page }) => {
  await openOr2(page);
  const t0 = await text(page);
  // 1: a canvas edit
  await page.getByTestId('link-edge(x,y)').click({ force: true });
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('link-edge(x,y)')).toHaveCount(0);
  const t1 = await text(page);
  // 2: a text edit
  await page
    .locator('.cm-line', { hasText: 'edge(t,f). edge(f,base). edge(t,base).' })
    .nth(2)
    .click();
  await page.keyboard.press('End');
  await page.keyboard.type(' % typed');
  const t2 = await text(page);
  expect(t2).toContain('% typed');
  // 3: another canvas edit
  await el(page, 'out').click();
  await page.keyboard.press('p');
  await expect(el(page, 'out')).not.toHaveAttribute('data-port', 'true');
  const t3 = await text(page);
  expect(new Set([t0, t1, t2, t3]).size).toBe(4);

  // undo from the canvas, from the toolbar and from the canvas again
  await page.keyboard.press('Control+z');
  await expect.poll(() => text(page)).toBe(t2);
  await expect(el(page, 'out')).toHaveAttribute('data-port', 'true');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => text(page)).toBe(t1);
  await page.getByLabel('Graph canvas').focus();
  await page.keyboard.press('Control+z');
  await expect.poll(() => text(page)).toBe(t0);
  await expect(page.getByTestId('link-edge(x,y)')).toHaveCount(1);
  // and redo all three
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(() => text(page)).toBe(t1);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => text(page)).toBe(t2);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => text(page)).toBe(t3);
  await expect(el(page, 'out')).not.toHaveAttribute('data-port', 'true');
  await expect(page.getByTestId('link-edge(x,y)')).toHaveCount(0);
});

test('deleting an element expands a pooled statement and removes its facts', async ({ page }) => {
  await openOr2(page);
  await el(page, 'x').click();
  await page.keyboard.press('Delete');
  await expect(el(page, 'x')).toHaveCount(0);
  const t = await text(page);
  expect(t).toContain('node(a). node(b). node(out). node(y). node(t). node(f). node(base).');
  expect(t).toContain('    edge(b,y). edge(y,out).\n');
  // only or2 changed
  expect(t.slice(0, t.indexOf('gadget or2'))).toBe(EXAMPLE.slice(0, EXAMPLE.indexOf('gadget or2')));
  expect(t.slice(t.indexOf('property or2_iff'))).toBe(
    EXAMPLE.slice(EXAMPLE.indexOf('property or2_iff')),
  );
  await expect(page.getByTestId('relation-rows')).not.toHaveText('21 rows', { timeout: 20_000 });
});

test('dragging writes positions to the layout block, and the arrow keys nudge', async ({
  page,
}) => {
  await openOr2(page);
  expect(await text(page)).not.toContain('layout');
  const before = await centre(el(page, 'out'));
  await drag(page, el(page, 'out'), { x: before.x + 60, y: before.y + 40 });
  await expect.poll(() => text(page)).toMatch(/layout \{\n {4}pos\(out,-?\d+,-?\d+\)\.\n {2}\}/);
  const pos = async () =>
    /pos\(out,(-?\d+),(-?\d+)\)/
      .exec(await text(page))!
      .slice(1)
      .map(Number);
  const [x, y] = await pos();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect.poll(pos).toEqual([x! + 20, y! + 20]);
  // positions never change the relation
  await expect(page.getByTestId('relation-rows')).toHaveText('21 rows');
  // a marquee selects, and mirroring moves the selection
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  const box = (await canvas(page).boundingBox())!;
  await page.mouse.move(box.x + 3, box.y + 3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 3, box.y + box.height - 3, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('.cv-el.selected')).toHaveCount(8);
  await page.getByRole('button', { name: 'Mirror left to right' }).click();
  await expect.poll(async () => ((await text(page)).match(/pos\(/g) ?? []).length).toBe(8);
});

test('the fact table edits facts with the keyboard', async ({ page }) => {
  await openOr2(page);
  await page.getByTestId('mode-table').click();
  await page.getByTestId('ft-tab-edge').click();
  await expect(page.getByTestId('ft-row-edge(a,x)')).toBeVisible();
  // add a row: type both cells, Enter
  const first = page.getByLabel('New edge, argument 1');
  await first.focus();
  await page.keyboard.type('a');
  await page.keyboard.press('Tab');
  await page.keyboard.type('b');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('ft-row-edge(a,b)')).toBeVisible();
  expect(await text(page)).toContain('edge(x,out). edge(y,out).\n    edge(a,b).\n');
  // change a cell: the fact is replaced in place
  const cell = page.getByLabel('edge(a,b), argument 2');
  await cell.fill('out');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('ft-row-edge(a,out)')).toBeVisible();
  expect(await text(page)).toContain('    edge(a,out).\n');
  // delete it again
  await page.getByRole('button', { name: 'Delete edge(a,out)' }).click();
  await expect.poll(() => text(page)).toBe(EXAMPLE);
  // ports are a tab of their own
  await page.getByTestId('ft-tab-ports').click();
  await page.getByLabel('x is a port').check();
  await expect.poll(() => text(page)).toContain('ports { a. b. out. t. f. base. x. }');
});

test('a relation row paints its witnesses on the canvas', async ({ page }) => {
  await openOr2(page);
  await expect(el(page, 'a')).not.toHaveAttribute('data-fill');
  await page.getByTestId('paint-row-0').click();
  // row 0: a, b and out all carry the base colour, which leaves 12 colourings
  await expect(page.getByTestId('painted')).toContainText('1 of 12');
  for (const id of ['a', 'b', 'out', 'x', 'y', 't', 'f', 'base'])
    await expect(el(page, id)).toHaveAttribute('data-fill', /^#[0-9a-f]{6}$/);
  const fill = (id: string) => el(page, id).getAttribute('data-fill');
  expect(await fill('a')).toBe(await fill('base'));
  expect(await fill('t')).not.toBe(await fill('f'));
  // the arrow keys on the row step through further witnesses
  const first = await fill('t');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('painted')).toContainText('2 of 12');
  await page.getByTestId('next-witness').click();
  await expect(page.getByTestId('painted')).toContainText('3 of 12');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('painted')).toContainText('1 of 12');
  expect(await fill('t')).toBe(first);
  // an edit clears the painted witness
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(page.getByTestId('painted')).toHaveCount(0);
  await expect(el(page, 'a')).not.toHaveAttribute('data-fill');
});

test('a counterexample can be painted', async ({ page }) => {
  await openText(
    page,
    EXAMPLE.replace(
      'sat(state(a,A), state(b,B), state(out,tt)) <-> (A = tt | B = tt).',
      'sat(state(a,A), state(b,B), state(out,tt)) <-> (A = tt & B = tt).',
    ),
  );
  await page.getByTestId('tree-or2').click();
  const claim = page.getByTestId('claim-or2_iff');
  await expect(claim.getByTestId('status-or2_iff')).toHaveAttribute('data-status', 'refuted', {
    timeout: 20_000,
  });
  // the falsifying binding is A = tt, B = ff: out can be true there
  await expect(claim.getByTestId('counterexample')).toContainText('A = tt, B = ff');
  await claim.locator('[data-testid^="paint-cx-"]').first().click();
  await expect(page.getByTestId('painted')).toBeVisible();
  await expect(el(page, 'out')).toHaveAttribute('data-fill', /^#/);
  expect(await el(page, 'out').getAttribute('data-fill')).toBe(
    await el(page, 't').getAttribute('data-fill'),
  );
});

test('explore mode shows forced values under pins', async ({ page }) => {
  await openOr2(page);
  await page.getByTestId('explore').click();
  await expect(page.getByTestId('explore-status')).toContainText('0 pins');
  // nothing is forced yet: colours are symmetric
  await expect(el(page, 't')).not.toHaveAttribute('data-fill');
  await el(page, 't').click();
  await page.getByTestId('pin-col(t,r)').click();
  await expect(page.getByTestId('explore-status')).toContainText('1 pin');
  await expect(el(page, 't')).toHaveAttribute('data-fill', '#d9534f');
  await el(page, 'f').click();
  await page.getByTestId('pin-col(f,g)').click();
  // t red and f green force base to blue
  await expect(el(page, 'base')).toHaveAttribute('data-fill', '#3b7dd8');
  await el(page, 'a').click();
  await page.getByTestId('pin-state(a,ff)').click();
  await el(page, 'b').click();
  await page.getByTestId('pin-state(b,ff)').click();
  await expect(page.getByTestId('explore-status')).toContainText('4 pins');
  // with both inputs false, out cannot be true: the pin menu no longer offers it
  await el(page, 'out').click();
  await expect(page.getByTestId('pin-menu')).toContainText('state(out,ff)');
  await expect(page.getByTestId('pin-menu')).not.toContainText('state(out,tt)');
  await page.getByTestId('clear-pins').click();
  await expect(page.getByTestId('explore-status')).toContainText('0 pins');
  await expect(el(page, 't')).not.toHaveAttribute('data-fill');
});

test('while the text has a syntax error the canvas keeps its last good state', async ({ page }) => {
  await openOr2(page);
  await page.locator('.cm-line', { hasText: 'edge(a,x). edge(b,y).' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' node(q');
  await expect(page.getByTestId('canvas-stale')).toBeVisible();
  await expect(el(page, 'out')).toBeVisible();
  await expect(el(page, 'q')).toHaveCount(0);
  // the canvas cannot be edited meanwhile
  await el(page, 'x').click();
  await page.keyboard.press('Delete');
  await expect(el(page, 'x')).toBeVisible();
  expect(await text(page)).toContain('edge(a,x).');
  // closeBrackets typed the `)`; finish the statement
  await page.locator('.cm-line', { hasText: 'edge(a,x). edge(b,y).' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type('.');
  await expect(page.getByTestId('canvas-stale')).toHaveCount(0);
  await expect(el(page, 'q')).toBeVisible();
});

test('facts from rules are locked until they are materialised', async ({ page }) => {
  await openText(
    page,
    `gadgetlab 1

${COL3}gadget chain : col3 {
  params { n = 3. }
  ports { v(1). }
  facts {
    node(x).   % by hand
    node(v(1..n)).
    edge(v(I),v(I+1)) :- I = 1..n-1.
  }
}
`,
  );
  await page.getByTestId('tree-chain').click();
  await expect(page.getByTestId('canvas-pane')).toContainText('grounded by clingo');
  await expect(el(page, 'v(2)')).toContainText('🔒');
  await expect(el(page, 'x')).not.toContainText('🔒');
  await el(page, 'v(2)').click();
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('canvas-message')).toContainText('comes from a rule');
  await page.getByTestId('materialise').click();
  await expect
    .poll(() => text(page))
    .toContain(
      `  facts {
    node(x).   % by hand
    node(v(1)).
    node(v(2)).
    node(v(3)).
    edge(v(1),v(2)).
    edge(v(2),v(3)).
  }`,
    );
  await expect(el(page, 'v(2)')).not.toContainText('🔒');
  await expect(page.getByTestId('materialise')).toHaveCount(0);
});

test('selection links the canvas and the text', async ({ page }) => {
  await openOr2(page);
  // canvas to text: the facts of the selected element are marked
  await el(page, 'out').click();
  await expect(page.locator('.cm-canvasSelection').first()).toBeVisible();
  const marked = await page.locator('.cm-canvasSelection').allTextContents();
  expect(marked.join(' ')).toContain('edge(y,out).');
  expect(marked.join(' ')).not.toContain('edge(a,x).');
  // text to canvas: the cursor in a fact selects its elements
  await page
    .locator('.cm-line', { hasText: 'edge(a,x). edge(b,y).' })
    .click({ position: { x: 60, y: 8 } });
  await expect(el(page, 'a')).toHaveClass(/selected/);
  await expect(el(page, 'x')).toHaveClass(/selected/);
  await expect(el(page, 'out')).not.toHaveClass(/selected/);
});

test('duplicate, copy and paste between gadgets of the same problem', async ({ page }) => {
  await openOr2(page);
  await el(page, 'x').click();
  await el(page, 'y').click({ modifiers: ['Shift'] });
  await page.keyboard.press('Control+d');
  // the copies get fresh names, and the edge between them comes along
  await expect(el(page, 'x1')).toBeVisible();
  await expect(el(page, 'y1')).toBeVisible();
  await expect(page.getByTestId('link-edge(x1,y1)')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(el(page, 'x1')).toHaveCount(0);
  // copy from or2, paste into palette
  await el(page, 'x').click();
  await el(page, 'y').click({ modifiers: ['Shift'] });
  await page.keyboard.press('Control+c');
  await page.getByTestId('tree-palette').click();
  await expect(el(page, 'base')).toBeVisible();
  await expect(el(page, 'x')).toHaveCount(0);
  await page.getByLabel('Graph canvas').focus();
  await page.keyboard.press('Control+v');
  await expect(el(page, 'x')).toBeVisible();
  await expect(page.getByTestId('link-edge(x,y)')).toHaveCount(1);
  expect(await text(page)).toContain(
    'facts { node(t;f;base). edge(t,f). edge(f,base). edge(t,base). node(x). node(y). edge(x,y). }',
  );
});

test('an instance is drawn, solved and painted', async ({ page }) => {
  await openText(
    page,
    `gadgetlab 1

${COL3}instance tri : col3 {
  facts { node(a;b;c). edge(a,b). edge(b,c). edge(a,c). }
}
`,
  );
  await page.getByTestId('tree-tri').click();
  await expect(el(page, 'c')).toBeVisible();
  await page.getByTestId('solve-instance').click();
  await expect(page.getByTestId('painted')).toContainText('1 of 6');
  const fills = await Promise.all(
    ['a', 'b', 'c'].map((id) => el(page, id).getAttribute('data-fill')),
  );
  expect(new Set(fills).size).toBe(3);
  // a fourth vertex joined to all three makes it a no-instance
  await page.getByTestId('tool-node').click();
  await page.keyboard.press('Enter');
  await expect(el(page, 'n1')).toBeVisible();
  await page.getByTestId('tool-edge').click();
  for (const id of ['a', 'b', 'c']) {
    await el(page, 'n1').click();
    await el(page, id).click();
  }
  await page.getByTestId('solve-instance').click();
  await expect(page.getByTestId('canvas-message')).toContainText('no-instance');
});

test('value forms, attributes and hyperedges', async ({ page }) => {
  await openText(
    page,
    `gadgetlab 1

problem p {
  sorts    { sign = {pos, neg}. }
  instance { var(elem). clause(elem). lit(elem, int, elem, sign). dur(elem, int). tri(elem, elem, elem). }
  witness  { true(elem). }
  encoding { { true(X) } :- var(X). }
  view {
    vertex clause(X)    shape square.
    link   lit(C,I,X,S) from C to X label (I,S).
    attr   dur(X,D)     label "d=" D.
  }
}

instance i : p {
  facts { var(x). var(y). clause(c). }
}
`,
  );
  await page.getByTestId('tree-i').click();
  await expect(el(page, 'c')).toBeVisible();
  // a link with value arguments asks for them in a small form
  await page.getByTestId('tool-lit').click();
  await el(page, 'c').click();
  await el(page, 'x').click();
  const form = page.getByTestId('fact-form');
  await expect(form).toContainText('lit(c,…,x,…)');
  await form.getByLabel('lit argument 2').fill('2');
  await form.getByLabel('lit argument 4').selectOption('neg');
  await form.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByTestId('link-lit(c,2,x,neg)')).toContainText('2,neg');
  // a hyperedge: click the members in order, then Enter
  await page.getByTestId('tool-tri').click();
  for (const id of ['c', 'x', 'y']) await el(page, id).click();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('hyper-tri(c,x,y)')).toBeVisible();
  // an attribute is added and changed from the inspector
  await page.getByTestId('tool-select').click();
  await el(page, 'x').click();
  await page.getByTestId('inspector').getByRole('button', { name: '+ dur' }).click();
  await form.getByLabel('dur argument 2').fill('5');
  await page.keyboard.press('Enter');
  await expect(el(page, 'x')).toContainText('d=5');
  await page.getByTestId('inspector').getByRole('button', { name: 'dur(x,5)' }).click();
  await form.getByLabel('dur argument 2').fill('7');
  await form.getByRole('button', { name: 'Change' }).click();
  await expect(el(page, 'x')).toContainText('d=7');
  expect(await text(page)).toContain(
    'facts { var(x). var(y). clause(c). lit(c,2,x,neg). tri(c,x,y). dur(x,7). }',
  );
});

test('help covers the canvas, with highlighted examples', async ({ page }) => {
  await openOr2(page);
  await page.getByLabel('Graph canvas').focus();
  await page.keyboard.press('F1');
  const help = page.getByTestId('help-content');
  await expect(help).toHaveAttribute('data-page', 'guide/canvas');
  await expect(help.locator('h1')).toHaveText('Drawing a gadget');
  await expect(help.locator('pre code.language-gdg .hl-keyword').first()).toHaveText('gadgetlab');
  // the view section of the language page is linked from it
  await help.getByRole('link', { name: 'view', exact: true }).click();
  await expect(help).toHaveAttribute('data-page', 'guide/language');
});
