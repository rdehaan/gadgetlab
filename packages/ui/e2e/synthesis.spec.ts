import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// Gadget synthesis (milestone 17): a synthesis runs from its tab, streams its progress, shows
// the gadget found with its relation, and inserts it into the project.
const ROOT = 'http://localhost:4173/';
const EXAMPLE = readFileSync(
  new URL('../../../examples/col3_synthesis.gdg', import.meta.url),
  'utf8',
);
// the example without the inserted results
const SEARCHES = EXAMPLE.slice(0, EXAMPLE.indexOf('% the results of the two searches'));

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

test.use({ viewport: { width: 1400, height: 900 } });

test('a synthesis finds the OR gadget and inserts it', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openText(page, SEARCHES, 'search.gdg');
  await page.getByTestId('tree-or2_search').click();
  await page.getByTestId('run-synthesis').click();
  await expect(page.getByTestId('synthesis-message')).toContainText(
    'Found: found a gadget with 2 inner elements and 5 added facts',
    { timeout: 60_000 },
  );
  await expect(page.getByTestId('synthesis-relation').locator('li')).toHaveCount(21);
  await page.getByTestId('insert-gadget').click();
  await expect(page.getByTestId('tree-or2_search_found')).toBeVisible();
  // the inserted gadget's relation is computed as usual
  await expect(page.getByTestId('relation-rows')).toHaveText('21 rows', { timeout: 20_000 });
  // running again is answered from the result cache
  await page.getByTestId('tree-or2_search').click();
  await page.getByTestId('run-synthesis').click();
  await expect(page.getByTestId('insert-gadget')).toHaveText('or2_search_found is in the project');
  expect(errors).toEqual([]);
});

test('a running synthesis can be cancelled', async ({ page }) => {
  const errors = collectErrors(page);
  // a schema too large to finish quickly
  const big = SEARCHES.replace('inner 0..2.', 'inner 3..4.').replace(
    /use edge\.\n\}\n\nproperty or2_goal/,
    'use edge.\n  facts 12.\n}\n\nproperty or2_goal',
  );
  await openText(page, big, 'big.gdg');
  await page.getByTestId('tree-or2_search').click();
  await page.getByTestId('run-synthesis').click();
  await page.getByTestId('cancel-synthesis').click();
  await expect(page.getByTestId('synthesis-message')).toContainText('Unknown: cancelled', {
    timeout: 30_000,
  });
  expect(errors).toEqual([]);
});
