import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

// The gallery (milestone 8): each example opens from a link and passes all
// its checks in the browser, with the statuses of its golden file. The
// `archive` project runs the same tests against the release archive, unzipped
// and served with `python3 -m http.server`.
const examples = new URL('../../../examples/', import.meta.url);
const names = readdirSync(examples)
  .filter((f) => f.endsWith('.gdg'))
  .map((f) => f.slice(0, -4))
  .sort();

interface Golden {
  statuses: Record<string, string>;
  tests?: Record<string, { instances: number }>;
}

test.use({ viewport: { width: 1500, height: 1000 } });

test('the gallery lists every example', async ({ page }) => {
  await page.goto('./');
  for (const name of names) await expect(page.getByTestId(`gallery-${name}.gdg`)).toBeVisible();
});

for (const name of names) {
  test(`${name} opens from a link and passes all its checks`, async ({ page }) => {
    test.setTimeout(600_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const golden = JSON.parse(
      readFileSync(new URL(`${name}.expected.json`, examples), 'utf8'),
    ) as Golden;

    await page.goto(`./?src=examples/${name}.gdg`);
    await expect(page.getByTestId('file-name')).toContainText(`${name}.gdg`);
    // the link is consumed: a reload restores the project with its edits
    await expect(page).not.toHaveURL(/src=/);

    await page.getByRole('button', { name: 'Run all checks' }).click();
    const tests = Object.keys(golden.tests ?? {});
    for (const t of tests) {
      await page.getByTestId(`tree-${t}`).click();
      await page.getByTestId('run-test').click();
      await expect(page.getByTestId('results').getByTestId(`status-${t}`)).toHaveAttribute(
        'data-status',
        golden.statuses[t]!,
        { timeout: 300_000 },
      );
      await expect(page.getByTestId('results').getByTestId(`status-${t}`)).toContainText(
        `${golden.tests![t]!.instances} instances`,
      );
    }
    for (const [object, status] of Object.entries(golden.statuses)) {
      await expect(
        page.getByTestId(`tree-${object}`).getByTestId(`status-${object}`),
        `${object} should be ${status}`,
      ).toHaveAttribute('data-status', status, { timeout: 60_000 });
    }
    expect(errors).toEqual([]);
  });
}
