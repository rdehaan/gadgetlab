import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

// Write-ups in LaTeX (milestone 18): the export dialog downloads a gadget's TikZ figure and
// relation table, and the summary of what was checked.
const ROOT = 'http://localhost:4173/';

test.use({ viewport: { width: 1400, height: 900 } });

test('a gadget exports as TikZ with its table, and the summary as LaTeX', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${ROOT}?src=examples/sat3_to_col3.gdg`);
  await expect(page.getByTestId('file-name')).toContainText('sat3_to_col3');
  await page.getByTestId('tree-or2').click();
  await expect(page.getByTestId('relation-rows')).toHaveText('21 rows', { timeout: 20_000 });
  await expect(page.getByTestId('status-or2_iff').first()).toHaveAttribute(
    'data-status',
    'verified',
    {
      timeout: 20_000,
    },
  );
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const [figure] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('export-tex').click(),
  ]);
  expect(figure.suggestedFilename()).toBe('or2.tex');
  const tex = readFileSync((await figure.path())!, 'utf8');
  expect(tex).toContain('\\begin{tikzpicture}');
  expect(tex).toContain('\\begin{tabular}');
  expect(tex.match(/\\node\[gl vertex/g)).toHaveLength(8);
  const [summary] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('export-summary').click(),
  ]);
  expect(summary.suggestedFilename()).toBe('summary.tex');
  const text = readFileSync((await summary.path())!, 'utf8');
  expect(text).toContain('\\textbf{or2\\_iff} (property)');
  expect(text).toContain('checked exhaustively');
  expect(errors).toEqual([]);
});
