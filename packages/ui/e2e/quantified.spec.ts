import { mkdirSync, readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// Quantified problems (milestone 7), against the production build: the
// gallery example's test in concrete mode, instances of qdnf2 decided by the
// quantified solver, and Unknown on a budget overrun.
const ROOT = 'http://localhost:4173/';
const QDNF2 = readFileSync(new URL('../../core/test/fixtures/qdnf2.gdg', import.meta.url), 'utf8');
const SHOTS = process.env.GADGETLAB_SHOTS;

test.use({ viewport: { width: 1500, height: 1000 } });

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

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

async function setCallLimit(page: Page, calls: number) {
  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByLabel('Solver calls per quantified decision').fill(String(calls));
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
}

test('the quantified gallery example opens with its included library and passes its test in concrete mode', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const errors = collectErrors(page);
  await page.goto(ROOT);
  await page.getByTestId('example-qcnf2_to_colext2.gdg').click();
  await expect(page.getByTestId('file-name')).toContainText('qcnf2_to_colext2.gdg');
  // the gadgets come from the bundled library file, so the include resolved
  await expect(page.getByTestId('tree-or2')).toBeVisible();
  await page.getByTestId('tree-small').click();
  await page.getByTestId('run-test').click();
  const badge = page.getByTestId('results').getByTestId('status-small');
  await expect(badge).toHaveAttribute('data-status', 'tested', { timeout: 240_000 });
  await expect(badge).toHaveText('Tested (300 instances)');
  const summary = page.getByTestId('test-summary');
  await expect(summary).toContainText('69 yes, 231 no (concrete)');
  await expect(page.getByTestId('test-message')).not.toContainText('not exercised');
  await shot(page, 'quantified-test');

  // a row opens in the viewer; both sides are decided by the quantified solver
  const first = page.getByTestId('instance-table').locator('tbody tr').first();
  const index = (await first.getAttribute('data-testid'))!.replace('instance-row-', '');
  await page.getByTestId(`view-row-${index}`).click();
  const viewer = page.getByTestId('reduction-viewer');
  const source = await viewer.getByTestId('source-answer').textContent();
  expect(source).toMatch(/(yes|no)-instance/);
  await expect(viewer.getByTestId('target-answer')).toContainText(
    /(yes|no)-instance/.exec(source!)![0],
  );
  await expect(viewer.getByTestId('viewer-target').getByTestId('el-u0')).toBeVisible();
  await shot(page, 'quantified-viewer');
  expect(errors).toEqual([]);
});

test('instances of qdnf2 are decided by the quantified solver, and a budget overrun is Unknown', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openText(page, QDNF2, 'qdnf2.gdg');
  await page.getByTestId('tree-needs_x').click();
  await page.getByTestId('solve-instance').click();
  await expect(page.getByTestId('canvas-message')).toContainText('This is a yes-instance');
  await expect(page.getByTestId('painted')).toContainText('a winning choice of the first exists');
  await shot(page, 'quantified-instance');

  await page.getByTestId('tree-order_matters').click();
  await page.getByTestId('solve-instance').click();
  await expect(page.getByTestId('canvas-message')).toContainText('This is a no-instance');

  await setCallLimit(page, 1);
  await page.getByTestId('tree-two_e').click();
  await page.getByTestId('solve-instance').click();
  await expect(page.getByTestId('canvas-message')).toContainText(
    'Unknown: more than 1 solver calls (the limit for a quantified decision)',
  );
  await setCallLimit(page, 20000);
  await page.getByTestId('solve-instance').click();
  await expect(page.getByTestId('canvas-message')).toContainText('This is a yes-instance');
  expect(errors).toEqual([]);
});

test('a test whose decisions pass the call limit is Unknown, never Tested', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = collectErrors(page);
  await page.goto(ROOT);
  await page.getByTestId('example-qcnf2_to_colext2.gdg').click();
  await expect(page.getByTestId('tree-small')).toBeVisible();
  await setCallLimit(page, 1);
  await page.getByTestId('tree-small').click();
  await page.getByTestId('run-test').click();
  const badge = page.getByTestId('results').getByTestId('status-small');
  await expect(badge).toHaveAttribute('data-status', 'unknown', { timeout: 240_000 });
  await expect(page.getByTestId('test-message')).toContainText(
    '300 instances undecided: more than 1 solver calls for a quantified decision',
  );
  await expect(page.getByTestId('test-summary')).toContainText(
    '0 timed out, 300 over the limit on solver calls',
  );
  await setCallLimit(page, 20000);
  expect(errors).toEqual([]);
});
