import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// Coverage and shrinking (milestone 20): a test reports which rules fired and which relation
// rows were used; a failing instance shrinks to a small one in the family and is saved.
const ROOT = 'http://localhost:4173/';
const EXAMPLE = readFileSync(new URL('../../../examples/sat3_to_is.gdg', import.meta.url), 'utf8');
// the broken reduction tested for equivalence, over a family with a constant
const BROKEN = EXAMPLE.replace(
  /test tiny_broken on broken_no_conflicts \{[\s\S]*?\n\}/,
  `test tiny_broken on broken_no_conflicts {
  instances {
    #const m = 3.
    var(x).  clause(c(1..m)).
    lt(x,pos,1). lt(x,neg,2).
    1 { lit(C,I,X,S) : lt(X,S,_) } 1 :- clause(C), I = 1..3.
    :- lit(C,I,X,S), lit(C,I+1,Y,T), lt(X,S,A), lt(Y,T,B), A > B.
  }
  expect equivalent.
  mode both.
}`,
);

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

test('a test shows its coverage', async ({ page }) => {
  const errors = collectErrors(page);
  await openText(page, EXAMPLE, 'is.gdg');
  await page.getByTestId('tree-tiny').click();
  await page.getByTestId('run-test').click();
  await expect(page.getByTestId('test-message')).toContainText('no counterexample', {
    timeout: 60_000,
  });
  await expect(page.getByTestId('coverage-summary')).toHaveText('1 of 4 relation rows never used');
  await page.getByTestId('test-coverage').getByRole('button', { name: 'details' }).click();
  await expect(page.getByTestId('coverage-rules')).toContainText(
    '3 of 3 rules fired, over 64 runs',
  );
  await expect(page.getByTestId('coverage-rows-tri')).toContainText(
    'state(l(1),out) state(l(2),out) state(l(3),out)',
  );
  expect(errors).toEqual([]);
});

test('a failure shrinks within the family and is saved', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openText(page, BROKEN, 'broken.gdg');
  await page.getByTestId('tree-tiny_broken').click();
  await page.getByTestId('run-test').click();
  await expect(page.getByTestId('test-message')).toContainText('failing instances', {
    timeout: 60_000,
  });
  await page.getByTestId('shrink-smallest').click();
  await expect(page.getByTestId('shrink-message')).toContainText('with m = 2', {
    timeout: 60_000,
  });
  await expect(page.getByTestId('shrink-facts')).toContainText('lit(');
  await page.getByTestId('shrink-save').click();
  await expect(page.getByTestId('tree-tiny_broken_shrunk')).toBeVisible();
  expect(errors).toEqual([]);
});

// Explanations (milestone 20): why a query of a refuted property is false
test('a false query is explained by the facts that rule it out', async ({ page }) => {
  const errors = collectErrors(page);
  const worked = readFileSync(
    new URL('../../../examples/sat3_to_col3.gdg', import.meta.url),
    'utf8',
  );
  await openText(page, worked.replace('edge(y,out).', 'edge(y,out). edge(a,out).'), 'or.gdg');
  await page.getByTestId('tree-or2_iff').click();
  await expect(page.getByTestId('counterexample')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('counterexample').getByTestId('why-row').first().click();
  await expect(page.getByTestId('why-result')).toContainText('edge(a,out).', { timeout: 20_000 });
  await expect(page.getByTestId('why-result')).toContainText('rule this query out');
  expect(errors).toEqual([]);
});
