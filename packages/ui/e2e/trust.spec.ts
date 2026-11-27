import { expect, test, type Page } from '@playwright/test';

// Encodings you can trust (milestone 14): the New problem dialog adds a problem with
// known-answer stubs and a test on it; known answers are checked on edit and carry a
// badge; a test on a problem shows the encoding's and the reference's answers.
const ROOT = 'http://localhost:4173/';

const collectErrors = (page: Page) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
};

test('the problem wizard, known answers and a test on the problem', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await page.goto(ROOT);
  await page.getByTestId('blank-project').click();
  await page.getByTestId('new-problem').click();
  await page.getByTestId('np-name').fill('indset');
  await page.getByTestId('np-shape').selectOption('graph');
  await page.getByTestId('np-witness').selectOption('subset');
  await page.getByTestId('np-pred-edge').fill('adj');
  await expect(page.getByTestId('np-preview')).toContainText(
    'instance { node(elem). adj(elem, elem). }',
  );
  // a name that is taken is refused
  await page.getByTestId('np-pred-witness').fill('node');
  await expect(page.getByTestId('np-error')).toContainText('names both');
  await page.getByTestId('np-pred-witness').fill('in');
  await page.getByTestId('np-add').click();

  // the problem's tab checks its known answers: yes holds, no waits for the constraints
  await expect(page.getByTestId('tree-indset_yes')).toBeVisible();
  await page.getByTestId('tree-indset').click();
  await expect(page.getByTestId('known-answers')).toBeVisible();
  await expect(page.getByTestId('status-indset_yes').first()).toHaveAttribute(
    'data-status',
    'verified',
    {
      timeout: 20_000,
    },
  );
  await expect(page.getByTestId('status-indset_no').first()).toHaveAttribute(
    'data-status',
    'refuted',
    { timeout: 20_000 },
  );

  // the test on the problem: encoding against reference, with the sanity warning
  await page.getByTestId('tree-indset_encoding').click();
  await page.getByTestId('run-test').click();
  await expect(page.getByTestId('test-message')).toContainText(
    'the encoding and the reference agree',
    {
      timeout: 60_000,
    },
  );
  await expect(page.getByTestId('summary-warning')).toContainText('never said no');
  await expect(page.getByTestId('instance-table')).toContainText('Reference');
  expect(errors).toEqual([]);
});
