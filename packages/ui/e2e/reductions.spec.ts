import { mkdirSync, readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { selectLine } from './editor';

// Reductions and tests (milestone 6), against the production build: the
// acceptance checks of spec §12 first, then the results panel, the reduction
// viewer and "save as instance".
const ROOT = 'http://localhost:4173/';
const EXAMPLE = readFileSync(
  new URL('../../../examples/sat3_to_col3.gdg', import.meta.url),
  'utf8',
);
const BUDGET = readFileSync(
  new URL('../../core/test/fixtures/budget.gdg', import.meta.url),
  'utf8',
);
/** The worked example with a smaller sample: the full 2000 instances run in the next test. */
const SMALL = EXAMPLE.replace('sample 2000 seed 1.', 'sample 40 seed 1.');
const SHOTS = process.env.GADGETLAB_SHOTS;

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

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

async function openText(page: Page, content: string, name = 'reduction.gdg') {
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

async function runTest(page: Page, name: string, status: string, timeout = 120_000) {
  await page.getByTestId(`tree-${name}`).click();
  await expect(page.getByTestId('test-stale')).toContainText('Tests do not run automatically');
  await page.getByTestId('run-test').click();
  await expect(page.getByTestId('results').getByTestId(`status-${name}`)).toHaveAttribute(
    'data-status',
    status,
    { timeout },
  );
}

test('the worked example’s test passes in mode both, with its four witness maps', async ({
  page,
}) => {
  test.setTimeout(600_000);
  const errors = collectErrors(page);
  await openText(page, EXAMPLE, 'sat3_to_col3.gdg');
  await page.getByTestId('tree-small').click();
  await page.getByTestId('run-test').click();
  // results stream in while the test runs
  await expect(page.getByTestId('test-progress')).toContainText('of 2000 instances');
  const badge = page.getByTestId('results').getByTestId('status-small');
  await expect(badge).toHaveAttribute('data-status', 'tested', { timeout: 540_000 });
  // never a bare tick: the status states the number of instances
  await expect(badge).toHaveText('Tested (2000 instances)');
  const summary = page.getByTestId('test-summary');
  await expect(summary).toContainText('2000 yes, 0 no (concrete and abstract)');
  for (const map of [
    'forward concrete',
    'forward abstract',
    'backward concrete',
    'backward abstract',
  ])
    await expect(summary.locator('tr', { hasText: map })).toContainText(
      /(\d+) of \1 witnesses pass/,
    );
  await expect(page.getByTestId('test-message')).toContainText(
    'the no direction was not exercised',
  );
  await expect(page.getByTestId('size-plot')).toBeVisible();
  await shot(page, 'test-passed');
  expect(errors).toEqual([]);
});

test('deleting one edge of or2 yields a counterexample that opens in the viewer and saves as an instance', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openText(page, SMALL.replace('edge(x,y). ', ''));
  await runTest(page, 'small', 'refuted');
  await expect(page.getByTestId('test-message')).toContainText('backward map not a solution');
  // failures sort first
  const first = page.getByTestId('instance-table').locator('tbody tr').first();
  await expect(first).toHaveAttribute('data-outcome', 'fail');
  await expect(first).toContainText('FAIL: backward map not a solution');
  const index = (await first.getAttribute('data-testid'))!.replace('instance-row-', '');

  // open it in the viewer: source on the left, target on the right, groups beside them
  await page.getByTestId(`view-row-${index}`).click();
  const viewer = page.getByTestId('reduction-viewer');
  await expect(viewer.getByTestId('viewer-title')).toContainText(
    `instance ${Number(index) + 1} of small`,
  );
  await expect(viewer.getByTestId('source-answer')).toContainText('yes-instance');
  await expect(viewer.getByTestId('target-answer')).toContainText('yes-instance');
  await expect(viewer.getByTestId('viewer-source').getByTestId('el-x(1)')).toBeVisible();
  await expect(viewer.getByTestId('viewer-target').getByTestId('el-at(pal,t)')).toBeVisible();
  await expect(viewer.getByTestId('viewer-groups').locator('li')).toHaveCount(7);
  await expect(viewer.getByTestId('viewer-painted')).toContainText('Painted');
  await shot(page, 'viewer-counterexample');

  // a gadget instance collapses to one node
  const nodes = viewer.getByTestId('viewer-target').locator('[data-testid^="el-"]');
  const before = await nodes.count();
  await viewer.getByTestId('group-c(c(1))').click();
  await expect(viewer.getByTestId('viewer-target').getByTestId('el-c(c(1))')).toBeVisible();
  expect(await nodes.count()).toBeLessThan(before);
  await viewer.getByTestId('group-c(c(1))').click();
  await expect(nodes).toHaveCount(before);

  // save it as an instance block: one undoable edit
  await page.getByTestId('tree-small').click();
  await page.getByTestId(`save-row-${index}`).click();
  await expect(page.getByTestId('tree-small_counterexample')).toBeVisible();
  const saved = await text(page);
  expect(saved).toContain('% counterexample of test small: backward map not a solution');
  expect(saved).toContain('instance small_counterexample : sat3 {');
  expect(saved).toMatch(/var\(x\(1\)\)\. var\(x\(2\)\)\. var\(x\(3\)\)\./);
  // the saved instance is drawn and solved like any other
  await expect(page.getByTestId('solve-instance')).toBeVisible();
  await page.getByTitle('Undo').first().click();
  await expect(page.getByTestId('tree-small_counterexample')).toHaveCount(0);
  expect(await text(page)).not.toContain('small_counterexample');
  expect(errors).toEqual([]);
});

test('swapping tt and ff in the forward abstract map yields "forward map not extendable"', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openText(page, SMALL);
  await runTest(page, 'small', 'tested');
  await expect(page.getByTestId('results').getByTestId('status-small')).toHaveText(
    'Tested (40 instances)',
  );
  // swap the two states in the editor
  await selectLine(
    page,
    page.locator('.cm-line', { hasText: 'st(v(X), state(pos,tt)) :- true(X).' }),
  );
  await page.keyboard.type('st(v(X), state(pos,ff)) :- true(X).');
  await selectLine(
    page,
    page.locator('.cm-line', { hasText: 'st(v(X), state(pos,ff)) :- var(X), not true(X).' }),
  );
  await page.keyboard.type('st(v(X), state(pos,tt)) :- var(X), not true(X).');
  // the cursor is in the reduction now, so its panel shows; an edit makes the
  // test's result stale, and the test waits for an explicit run
  await expect(page.getByTestId('results')).toContainText('reduction sat3 → col3');
  await expect(page.getByTestId('results').getByTestId('status-small')).toHaveAttribute(
    'data-status',
    'stale',
  );
  await page.getByTestId('tree-small').click();
  await expect(page.getByTestId('results').getByTestId('status-small')).toHaveAttribute(
    'data-status',
    'stale',
  );
  await expect(page.getByTestId('test-stale')).toContainText('Stale');
  await page.getByTestId('run-test').click();
  await expect(page.getByTestId('results').getByTestId('status-small')).toHaveAttribute(
    'data-status',
    'refuted',
    { timeout: 120_000 },
  );
  await expect(page.getByTestId('test-message')).toContainText('forward map not extendable');
  const summary = page.getByTestId('test-summary');
  // some witnesses of the swapped map fail (the complement of a satisfying
  // assignment may still satisfy the formula, so not all of them do)
  await expect(summary.locator('tr', { hasText: 'forward abstract' })).not.toContainText(
    /(\d+) of \1 witnesses/,
  );
  await expect(summary.locator('tr', { hasText: 'forward concrete' })).toContainText(
    /(\d+) of \1 witnesses/,
  );
  // the row shows the witness and what the map derived
  const first = page.getByTestId('instance-table').locator('tbody tr').first();
  await first.locator('button').first().click();
  const failure = page.getByTestId('row-failure').first();
  await expect(failure).toContainText('forward map not extendable (abstract)');
  await expect(failure).toContainText('derived: st(v(x(1)),state(pos,');
  await failure.getByTestId('paint-failure').click();
  await expect(page.getByTestId('viewer-painted')).toContainText('the source witness');
  await shot(page, 'forward-not-extendable');
  expect(errors).toEqual([]);
});

test('a test with a budget: summary, size plot, both answers, and the tree badges', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openText(page, BUDGET, 'budget.gdg');
  await runTest(page, 'all', 'tested');
  await expect(page.getByTestId('results').getByTestId('status-all')).toHaveText(
    'Tested (32 instances)',
  );
  const summary = page.getByTestId('test-summary');
  await expect(summary).toContainText('32 (all the generator has), 32 decided');
  await expect(summary).toContainText('20 yes, 12 no');
  // target sizes differ here, so the plot has several marks, each with a tooltip
  const dots = page.getByTestId('size-dot');
  await expect(dots).toHaveCount(1); // every target has four elements
  await expect(dots.first().locator('title')).toContainText(
    '32 instances: source 3 elements, target 4 elements (pass)',
  );
  await page.getByRole('tab', { name: 'facts' }).click();
  expect(await dots.count()).toBeGreaterThan(2);
  await expect(page.getByTestId('instance-table').locator('tbody tr')).toHaveCount(32);
  await expect(page.getByTestId('tree-all').getByTestId('status-all')).toHaveAttribute(
    'data-status',
    'tested',
  );
  await shot(page, 'budget-test');
  // the assembled programs of one instance can be shown and exported
  await page.getByRole('button', { name: 'Show program' }).click();
  await expect(page.getByTestId('program-view')).toContainText('clingo all.1.lp -n 1000 --project');
  // reloading restores the result from the cache
  await page.reload();
  await page.getByTestId('tree-all').click();
  await expect(page.getByTestId('results').getByTestId('status-all')).toHaveText(
    'Tested (32 instances)',
  );
  expect(errors).toEqual([]);
});

test('a reduction expands on a chosen instance, and its image saves as an instance', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openText(page, BUDGET, 'budget.gdg');
  await page.getByTestId('tree-pick_to_cover').click();
  await expect(page.getByTestId('results').getByTestId('status-pick_to_cover')).toHaveAttribute(
    'data-status',
    'ok',
  );
  await expect(page.getByTestId('results')).toContainText('checked by its tests: all, named');
  await expect(page.getByTestId('viewer-empty')).toContainText('Choose a source instance');
  await page.getByTestId('viewer-instance').selectOption('too_many');
  await expect(page.getByTestId('source-answer')).toContainText('no-instance');
  await expect(page.getByTestId('target-answer')).toContainText('no-instance');
  await page.getByTestId('viewer-instance').selectOption('two_of_three');
  await expect(page.getByTestId('source-answer')).toContainText('yes-instance');
  await expect(page.getByTestId('target-answer')).toContainText('yes-instance');
  const target = page.getByTestId('viewer-target');
  await expect(target.getByTestId('el-hub')).toBeVisible();
  // a solution is painted on each side
  await expect(page.getByTestId('viewer-painted')).toContainText('one solution on each side');
  await shot(page, 'reduction-viewer');
  await page.getByTestId('save-target').click();
  await expect(page.getByTestId('tree-pick_to_cover_image')).toBeVisible();
  const saved = await text(page);
  expect(saved).toContain('instance pick_to_cover_image : cover {');
  expect(saved).toContain('budget(3).');
  expect(saved).toContain('want(hub).');
  // the tests of the reduction are listed with their own run buttons
  await page.getByTestId('tree-pick_to_cover').click();
  await page.getByTestId('results').getByRole('button', { name: 'Run' }).first().click();
  await expect(page.getByTestId('results').getByTestId('status-all')).toHaveText(
    'Tested (32 instances)',
    { timeout: 60_000 },
  );
  expect(errors).toEqual([]);
});

test('a running test can be cancelled', async ({ page }) => {
  const errors = collectErrors(page);
  await openText(page, EXAMPLE, 'sat3_to_col3.gdg');
  await page.getByTestId('tree-small').click();
  await page.getByTestId('run-test').click();
  await expect(page.getByTestId('test-progress')).toBeVisible();
  await page.getByTestId('cancel-test').click();
  await expect(page.getByTestId('test-progress')).toHaveCount(0);
  await expect(page.getByTestId('results').getByTestId('status-small')).toHaveAttribute(
    'data-status',
    'stale',
  );
  await expect(page.getByTestId('run-test')).toBeEnabled();
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------------------
// Milestone 9: filters and sorting of the instance table, explore mode in the viewer

test('the instance table filters and sorts, and both sides of the viewer can be explored', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const errors = collectErrors(page);
  await openText(page, EXAMPLE, 'sat3_to_col3.gdg');
  await runTest(page, 'tiny', 'tested', 200_000);
  await expect(page.getByTestId('results').getByTestId('status-tiny')).toHaveText(
    'Tested (512 instances)',
  );
  await expect(page.getByTestId('test-summary')).toContainText('470 yes, 42 no');
  const count = page.getByTestId('filter-count');
  const rows = page.getByTestId('instance-table').locator('tbody tr.tr-row');
  await expect(count).toHaveText('512 instances');

  // the 42 unsatisfiable formulas; among them those whose first literal is positive
  await page.getByTestId('filter-source').selectOption('no');
  await expect(count).toHaveText('42 of 512 instances');
  await expect(rows).toHaveCount(42);
  await page.getByTestId('filter-text').fill('lit(c(1),1,x,pos)');
  await expect(count).toContainText(/^\d+ of 512 instances$/);
  expect(await rows.count()).toBeLessThan(42);
  await page.getByTestId('filter-text').fill('no such fact');
  await expect(page.getByTestId('filter-empty')).toBeVisible();
  await page.getByTestId('filter-clear').click();
  await expect(count).toHaveText('512 instances');

  // a column header sorts; a second click reverses
  await page.getByTestId('sort-index').click();
  await expect(rows.first()).toHaveAttribute('data-testid', 'instance-row-0');
  await page.getByTestId('sort-index').click();
  await expect(rows.first()).toHaveAttribute('data-testid', 'instance-row-511');
  await expect(
    page.getByTestId('instance-table').locator('th[aria-sort="descending"]'),
  ).toHaveCount(1);

  // a no-instance in the viewer: explore mode says there is nothing to pin
  await page.getByTestId('filter-source').selectOption('no');
  await rows.first().getByRole('button', { name: 'View' }).click();
  const viewer = page.getByTestId('reduction-viewer');
  const source = viewer.getByTestId('viewer-source');
  const target = viewer.getByTestId('viewer-target');
  await expect(viewer.getByTestId('target-answer')).toContainText('no-instance');
  await target.getByTestId('explore').click();
  await expect(target.getByTestId('explore-status')).toContainText('there is no solution');
  await target.getByTestId('explore').click();

  // a yes-instance: pin the variable on the source, then a colour on the target
  await page.getByTestId('filter-source').selectOption('yes');
  await rows.first().getByRole('button', { name: 'View' }).click();
  await expect(viewer.getByTestId('target-answer')).toContainText('yes-instance');
  await source.getByTestId('explore').click();
  await expect(source.getByTestId('explore-status')).toContainText('0 pins');
  await source.getByTestId('el-x').click();
  await expect(source.getByTestId('pin-menu')).toContainText('true(x)');
  await source.getByTestId('pin-menu').getByRole('button', { name: 'Close' }).click();
  // explore mode is on for one canvas at a time
  await target.getByTestId('explore').click();
  await expect(source.getByTestId('explore-status')).toHaveCount(0);
  await expect(target.getByTestId('explore-status')).toContainText('0 pins');
  await target.getByTestId('el-at(pal,t)').click();
  await target.getByTestId('pin-col(at(pal,t),r)').click();
  await expect(target.getByTestId('explore-status')).toContainText('1 pin');
  await expect(target.getByTestId('el-at(pal,t)')).toHaveAttribute('data-fill', '#d9534f');
  // leaving the tab ends it
  await page.getByTestId('tree-or2').click();
  await page.getByTestId('tree-tiny').click();
  await expect(target.getByTestId('explore-status')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('kinds of reduction: solution counts in the results panel', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = collectErrors(page);
  const sat4 = readFileSync(new URL('../../../examples/sat4_to_sat3.gdg', import.meta.url), 'utf8');
  // the textbook split is not parsimonious
  await openText(
    page,
    sat4.replace(
      'expect equivalent.            % try `expect parsimonious.`',
      'expect parsimonious.',
    ),
    'sat4_to_sat3.gdg',
  );
  await runTest(page, 'naive', 'refuted');
  const results = page.getByTestId('results');
  await expect(results.getByTestId('test-summary')).toContainText('numbers of solutions differ');
  await expect(results.getByTestId('summary-counts')).toContainText(
    '281 yes-instances, 30 with equal numbers',
  );
  const row = results.locator('[data-outcome="fail"]').first();
  await expect(row).toContainText('(2)');
  await shot(page, 'kinds-parsimonious');
  expect(errors).toEqual([]);
});

test('kinds of reduction: depends statements in the results panel', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = collectErrors(page);
  const results = page.getByTestId('results');
  // the compiled part of the image depends only on n
  const ci = readFileSync(new URL('../../../examples/unsat_to_ci.gdg', import.meta.url), 'utf8');
  await openText(page, ci, 'unsat_to_ci.gdg');
  await runTest(page, 'fixed_part', 'tested');
  const depends = results.getByTestId('summary-depends');
  await expect(depends).toHaveCount(2);
  await expect(depends.first()).toContainText('depends var, clause, lit on dim');
  await expect(depends.first()).toContainText('2 of 2 groups compared, 0 instances differ');
  await page.getByTestId('tree-unsat_to_ci').click();
  await expect(results.getByTestId('reduction-depends')).toContainText(
    'depends query on clause, lit',
  );
  await shot(page, 'kinds-depends');
  expect(errors).toEqual([]);
});
