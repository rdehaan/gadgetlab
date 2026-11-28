import { expect, test, type Page } from '@playwright/test';

// Generator families (milestone 21): the library browser lists the generators with the line to
// use them; a test takes its family from `std:gen_graph` without an include, previews it, and
// runs it up to renaming; a generator block has a panel with the tests that use it.
const ROOT = 'http://localhost:4173/';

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

const PROJECT = `gadgetlab 1
include "std:col3".

test iso on col3 {
  instances from std:gen_graph with n = 4.
  up to renaming.
  limit 0.
}
`;

test.use({ viewport: { width: 1400, height: 900 } });

test('the library browser lists generators with the line to use them', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto(ROOT);
  await page.getByTestId('blank-project').click();
  await page.getByTestId('open-library').click();
  await page.getByTestId('lib-search').fill('graph');
  await page.getByTestId('lib-gen_graph').click();
  await expect(page.getByTestId('lib-usage')).toHaveText(
    'instances from std:gen_graph with n = 4.',
  );
  await expect(page.getByTestId('lib-add')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a test previews and runs a library family up to renaming', async ({ page }) => {
  const errors = collectErrors(page);
  await openText(page, PROJECT, 'iso.gdg');
  await expect(page.getByTestId('tree-gen_graph')).toBeVisible();
  await page.getByTestId('tree-iso').click();
  await page.getByTestId('family-preview-iso').getByRole('button').click();
  await expect(page.getByTestId('family-preview')).toContainText(
    '11 instances (all the generator has); the first 10:',
  );
  await page.getByTestId('run-test').click();
  await expect(page.getByTestId('test-message')).toContainText('up to renaming: 53 renamed', {
    timeout: 60_000,
  });
  await expect(page.getByTestId('summary-renamed')).toContainText('53 renamed instances left out');
  // the generator's own panel lists the test
  await page.getByTestId('tree-gen_graph').click();
  await expect(page.getByTestId('results')).toContainText('Tests that use it');
  await expect(page.getByTestId('results')).toContainText('with n = 4');
  expect(errors).toEqual([]);
});
