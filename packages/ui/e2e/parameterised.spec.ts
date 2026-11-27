import { expect, test, type Page } from '@playwright/test';

// Parameterised complexity (milestone 16): the claims of a reduction and the growth fit in the
// test summary, and the grid view of grid tiling, on the canvas and in the reduction viewer.
const ROOT = 'http://localhost:4173/';

const collectErrors = (page: Page) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
};

test.use({ viewport: { width: 1400, height: 900 } });

test('claims, growth and the grid view', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await page.goto(`${ROOT}?src=examples/mcclique_to_gridtiling.gdg`);
  await expect(page.getByTestId('file-name')).toContainText('mcclique_to_gridtiling');

  // an instance of grid tiling opens as a grid; Solve marks one pair per cell
  await page.getByTestId('tree-gridtiling_square').click();
  await expect(page.getByTestId('mode-grid')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('gv-cell-c(2,2)')).toContainText('1:2');
  await page.getByTestId('solve-instance').click();
  await expect(page.getByTestId('gv-summary')).toHaveText('4 of 4 cells with a pick');

  // the test checks both claims and fits the growth
  await page.getByTestId('tree-mcclique_to_gridtiling_two').click();
  await page.getByTestId('run-test').click();
  await expect(page.getByTestId('test-message')).toContainText('parameter <= k: held on 150', {
    timeout: 120_000,
  });
  await expect(page.getByTestId('summary-claim').first()).toContainText('150 of 150');
  await expect(page.getByTestId('summary-growth')).toContainText('k = 2');

  // the image of a row is drawn as a grid in the viewer
  await page.getByTestId('view-row-0').click();
  await expect(page.getByTestId('viewer-target').getByTestId('grid-view')).toBeVisible();
  expect(errors).toEqual([]);
});
