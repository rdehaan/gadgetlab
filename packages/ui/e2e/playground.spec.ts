import { expect, test, type Page } from '@playwright/test';

// The milestone-0 playground lives at `#playground` since the workbench (milestone 3).
const ROOT = 'http://localhost:4173/';
const SUBDIR = 'http://localhost:4174/sub/gadgetlab/';
const PG = '#playground';

async function setProgram(page: Page, program: string) {
  await page.getByRole('textbox', { name: 'Program' }).fill(program);
}

async function solveSubsets(page: Page, url: string) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(url + PG);
  await expect(page.getByTestId('engine-version')).toHaveText('clingo-wasm 0.6.0 / clingo 5.8.1');
  await setProgram(page, '{ a; b; c }.');
  await page.getByLabel('Models').fill('0');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  const run = page.getByTestId('run').first();
  await expect(run.getByTestId('run-status')).toHaveText('sat');
  await expect(run.getByTestId('run-models')).toHaveText('8 models');
  expect(errors).toEqual([]);
}

test('solves a program and shows all its models', async ({ page }) => {
  await solveSubsets(page, ROOT);
});

test('cancels a long solve, and the next solve still works', async ({ page }) => {
  await page.goto(ROOT + PG);
  await page.getByLabel('Example').selectOption('Pigeonhole 12 (very long; try Cancel)');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  const cancel = page.getByRole('button', { name: /^Cancel \(1\)$/ });
  await expect(cancel).toBeEnabled();
  await page.waitForTimeout(500);
  await cancel.click();
  const run = page.getByTestId('run').first();
  await expect(run.getByTestId('run-status')).toHaveText('unknown');
  await expect(page.getByTestId('pool-status')).toContainText('restarts 1');

  await setProgram(page, 'a. b :- a.');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByTestId('run').first().getByTestId('run-status')).toHaveText('sat');
});

test('runs four solves concurrently on four engines', async ({ page }) => {
  await page.goto(`${ROOT}?engines=4${PG}`);
  await expect(page.getByTestId('pool-status')).toContainText('of 4');
  await page.getByLabel('Example').selectOption('Pigeonhole 9 (about a second, unsat)');
  await page.getByRole('button', { name: 'Run 4 concurrently' }).click();
  const timeline = page.getByTestId('timeline');
  await expect(timeline).toHaveAttribute('data-engines', '4', { timeout: 45_000 });
  const lanes = await timeline
    .getByTestId('lane')
    .evaluateAll((els) =>
      els.map((e) => ({ start: Number(e.dataset.start), end: Number(e.dataset.end) })),
    );
  expect(lanes).toHaveLength(4);
  // all four were solving at the same moment
  expect(Math.max(...lanes.map((l) => l.start))).toBeLessThan(Math.min(...lanes.map((l) => l.end)));
  await expect(page.getByTestId('run').filter({ has: page.getByText('unsat') })).toHaveCount(4);
});

test('reports a syntax error at its line', async ({ page }) => {
  await page.goto(ROOT + PG);
  await page.getByLabel('Example').selectOption('Syntax error');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  const run = page.getByTestId('run').first();
  await expect(run.getByTestId('run-status')).toHaveText('error');
  await expect(run).toContainText('line 2:7: error: syntax error');
});

test('works when served from a subdirectory', async ({ page }) => {
  await solveSubsets(page, SUBDIR);
});

test('serves the wasm file from its own origin', async ({ page }) => {
  const wasm: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('.wasm')) wasm.push(r.url());
  });
  await solveSubsets(page, SUBDIR);
  expect(wasm.length).toBeGreaterThan(0);
  for (const url of wasm) expect(url.startsWith(SUBDIR + 'assets/')).toBe(true);
});
