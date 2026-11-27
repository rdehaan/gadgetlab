import { expect, test, type Page } from '@playwright/test';

// The standard library and the formula view (milestone 15): the library browser adds an
// include; the formula view draws sat3, nae3 and qcnf2 instances, colours a solution, and
// edits the facts (flip a sign, add a clause) as undoable text edits.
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
include "std:sat3".
include "std:nae3".
include "std:qcnf2".

instance f : sat3 {
  facts { var(x;y). clause(c1;c2). lit(c1,1,x,pos). lit(c1,2,y,pos). lit(c2,1,x,neg). }
}

instance g : nae3 {
  facts { var(x;y). clause(c). lit(c,1,x,pos). lit(c,2,y,pos). }
}

instance q : qcnf2 {
  facts { avar(x). evar(y). clause(c). lit(c,1,x,pos). lit(c,2,y,pos). }
}
`;

test.use({ viewport: { width: 1400, height: 900 } });

test('the library browser adds an include', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto(ROOT);
  await page.getByTestId('blank-project').click();
  await page.getByTestId('open-library').click();
  await page.getByTestId('lib-search').fill('colour');
  await page.getByTestId('lib-col3').click();
  await expect(page.getByTestId('lib-detail')).toContainText('col3_palette');
  await expect(page.getByTestId('lib-detail')).toContainText('node(elem). edge(elem, elem).');
  await page.getByTestId('lib-add').click();
  await expect(page.getByTestId('tree-col3_or2')).toBeVisible();
  await expect(page.getByTestId('include-std:col3')).toContainText('standard library');
  // the included known answers are checked on the problem's tab
  await page.getByTestId('tree-col3').click();
  await expect(page.getByTestId('status-col3_k4').first()).toHaveAttribute(
    'data-status',
    'verified',
    { timeout: 20_000 },
  );
  expect(errors).toEqual([]);
});

test('the formula view draws, solves and edits', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openText(page, PROJECT, 'formulas.gdg');

  await page.getByTestId('tree-f').click();
  await expect(page.getByTestId('mode-formula')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('fv-clause-c1')).toContainText('x');
  await expect(page.getByTestId('fv-clause-c2')).toContainText('¬x');

  // Solve colours the literals and says how many clauses hold
  await page.getByTestId('solve-instance').click();
  await expect(page.getByTestId('fv-summary')).toHaveText('2 of 2 clauses satisfied');

  // flip a sign, add a clause: text edits, undone by Ctrl+Z
  await page.getByTestId('fv-lit-lit(c2,1,x,neg)').click();
  await expect(page.getByTestId('fv-lit-lit(c2,1,x,pos)')).toBeVisible();
  await page.getByTestId('fv-add-clause').click();
  await expect(page.getByTestId('fv-clause-c3')).toBeVisible();
  await page.getByTestId('fv-add-lit-c3').click();
  await page.getByTestId('fv-pick-c3').selectOption('- y');
  await expect(page.getByTestId('fv-lit-lit(c3,1,y,neg)')).toBeVisible();
  await expect(page.locator('.cm-content')).toContainText('lit(c3,1,y,neg).');

  // nae3 and qcnf2 draw too; qcnf2 groups its variables by quantifier block
  await page.getByTestId('tree-g').click();
  await expect(page.getByTestId('fv-clause-c')).toContainText('y');
  await page.getByTestId('tree-q').click();
  await expect(page.getByTestId('fv-group-avar')).toContainText('x');
  await expect(page.getByTestId('fv-group-evar')).toContainText('y');
  // the graph is one tab away
  await page.getByTestId('mode-graph').click();
  await expect(page.getByTestId('canvas')).toBeVisible();
  expect(errors).toEqual([]);
});
