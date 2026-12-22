import { expect, test, type Page } from '@playwright/test';

const next = (page: Page) => page.getByRole('button', { name: 'Next', exact: true });
const heading = (page: Page) => page.getByRole('heading', { level: 1 });

const t0 = Date.now();
const mark = (label: string): void =>
  console.log(`${Math.round((Date.now() - t0) / 1000)} s  ${label}`);

async function toModelScreen(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: /Home prices/ }).click();
  await expect(heading(page)).toHaveText('Target');
  for (const screen of ['Tidy', 'Split', 'Explore', 'Missing values']) {
    await next(page).click();
    await expect(heading(page)).toHaveText(screen);
  }
  await page.getByRole('button', { name: 'Use the suggested fills' }).click();
  await next(page).click();
  await expect(heading(page)).toHaveText('Features');
  await page.getByRole('button', { name: 'Use the suggested choices' }).click();
  await expect(page.getByText('Every column is a number with no empty cells.')).toBeVisible();
  await next(page).click();
  await expect(heading(page)).toHaveText('Model');
  mark('model screen');
}

test('from a sample to a tested, exported model', async ({ page }) => {
  await toModelScreen(page);
  await page.getByText('Linear regression').first().click();
  await next(page).click();
  await expect(heading(page)).toHaveText('Train');
  await page.getByRole('button', { name: 'Start training' }).click();
  await expect(page.getByText(/Finished in/)).toBeVisible();
  mark('trained');
  // real rows can be inspected for each step
  await page.getByRole('button', { name: /Turn text into numbers/ }).click();
  await expect(page.getByText(/rows after “Turn text into numbers”/)).toBeVisible();

  await next(page).click();
  await expect(heading(page)).toHaveText('Compare');
  await page.getByRole('button', { name: 'Choose', exact: true }).first().click();
  await next(page).click();
  await expect(heading(page)).toHaveText('Explain');
  mark('explain');
  await expect(page.getByRole('region', { name: 'What the model relies on' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Predict', exact: true })).toBeVisible();

  await next(page).click();
  await expect(heading(page)).toHaveText('Final test');
  mark('test screen');
  await page.getByRole('button', { name: 'Run the final test' }).click();
  await expect(page.getByRole('region', { name: 'Test result' })).toBeVisible();
  mark('test result');
  // the log shows the first opening, and a second one asks for a reason
  await expect(page.getByText('First final test.')).toBeVisible();
  await page.getByRole('button', { name: /Unlock the test rows again/ }).click();
  await expect(page.getByRole('button', { name: 'Unlock and test again' })).toBeDisabled();

  await next(page).click();
  await expect(heading(page)).toHaveText('Export');
  for (const [button, file] of [
    ['Download the script', /\.py$/],
    ['Download the notebook', /\.ipynb$/],
    ['Download the card', /model-card\.md$/],
    ['Download the bundle', /bundle\.zip$/],
  ] as const) {
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: button }).click();
    expect((await download).suggestedFilename()).toMatch(file);
  }
});

test('Stop ends a neural-network run and the engine can train again', async ({ page }) => {
  await toModelScreen(page);
  await page.getByText('Neural network').first().click();
  await next(page).click();
  await page.getByRole('button', { name: 'Start training' }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByText('Stopped', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start training' })).toBeVisible();
});

test('an empty file is explained, not accepted', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByText('A number').click();
  await next(page).click();
  await expect(heading(page)).toHaveText('Data');
  await page.locator('input[type=file]').setInputFiles({
    name: 'empty.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(''),
  });
  await expect(
    page.getByText(/The file is empty|no rows of data|at least 2 columns/),
  ).toBeVisible();
});
