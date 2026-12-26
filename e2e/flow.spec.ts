import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

const next = (page: Page) => page.getByRole('button', { name: 'Next', exact: true });
const heading = (page: Page) => page.getByRole('heading', { level: 1 });

/** Two tables with a title above each, behind an empty cover sheet. */
const WORKBOOK = 'fixtures/data/samples.xlsx';

const t0 = Date.now();
const mark = (label: string): void =>
  console.log(`${Math.round((Date.now() - t0) / 1000)} s  ${label}`);

async function toModelScreen(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: /Home prices/ }).click();
  await throughPreparation(page);
}

/** From the Target screen of an opened sample to the Model screen, with the suggested choices. */
async function throughPreparation(page: Page): Promise<void> {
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
  await page.getByRole('radio', { name: /^Linear regression/ }).click();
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
  // why one of the wrong rows got its answer, and why a typed row did
  await page
    .getByRole('button', { name: /^Why row \d+ got this answer$/ })
    .first()
    .click();
  const why = page.getByRole('region', { name: 'Why this answer' });
  await expect(why).toContainText(/The answer is .* For an ordinary row it is/);
  await expect(why.getByRole('listitem').first()).toContainText('=');
  await expect(why).toBeInViewport(); // it opens beside the button, not below a long table
  const whatIf = page.getByRole('region', { name: 'What if' });
  await whatIf.getByRole('button', { name: 'Predict', exact: true }).click();
  await whatIf.getByRole('button', { name: 'Why this answer?' }).click();
  await expect(whatIf.getByRole('listitem').first()).toBeVisible();
  mark('why');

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

  // new rows can come from a spreadsheet, though the model learned from a CSV
  await page.getByLabel('New data file').setInputFiles(WORKBOOK);
  await expect(page.getByText(/Predicted 600 rows from samples\.xlsx/)).toBeVisible();
});

test('a chosen cut-off changes the counts, the final test and the exports', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Is a home expensive/ }).click();
  await throughPreparation(page);
  await page.getByRole('radio', { name: /^Logistic regression/ }).click();
  await next(page).click();
  await page.getByRole('button', { name: 'Start training' }).click();
  await expect(page.getByText(/Finished in/)).toBeVisible();
  await next(page).click();
  await page.getByRole('button', { name: 'Choose', exact: true }).first().click();
  await next(page).click();
  await expect(heading(page)).toHaveText('Explain');

  const card = page.getByRole('region', { name: 'Right and wrong calls' });
  const slider = card.getByRole('slider');
  const figure = async (name: string): Promise<number> =>
    Number(await card.locator('dt', { hasText: name }).locator('+ dd').innerText());
  const matrix = (): Promise<string[]> =>
    card.getByRole('table').first().getByRole('cell').allInnerTexts();
  await expect(slider).toHaveValue('0.5');
  const [missed, recall, before] = [await figure('Missed'), await figure('Recall'), await matrix()];
  expect(await figure('False alarms')).toBe(Number(before[1]));

  // a lower line misses fewer, and the matrix, the figures and the table of classes agree
  await slider.fill('0.1');
  expect(await figure('Missed')).toBeLessThan(missed);
  expect(await figure('Recall')).toBeGreaterThan(recall);
  const moved = await matrix();
  expect([await figure('False alarms'), await figure('Missed')]).toEqual(
    [moved[1], moved[2]].map(Number),
  );
  await expect(card.getByRole('row').last()).toContainText((await figure('F1')).toFixed(3));

  // costs suggest a cut-off, and moving there changes nothing until it is kept
  await card.getByText('Suggest one from what mistakes cost').click();
  await card.getByLabel('One false alarm costs').fill('1');
  await card.getByLabel('One missed row costs').fill('8');
  await card.getByRole('button', { name: 'Move it there' }).click();
  await expect(card.getByText('the model’s own cut-off, 0.5')).toBeVisible();
  await slider.fill('0.1');
  await card.getByRole('button', { name: 'Use this cut-off' }).click();
  await expect(card.getByText(/called “1” when its probability is above 0.1\./)).toBeVisible();
  // a typed row is answered at the cut-off, and the reason is about that same answer
  const whatIf = page.getByRole('region', { name: 'What if' });
  const answerWithReason = async (): Promise<string> => {
    await whatIf.getByRole('button', { name: 'Predict', exact: true }).click();
    const answer = await whatIf.locator('.answer').innerText();
    await whatIf.getByRole('button', { name: 'Why this answer?' }).click();
    await expect(whatIf.getByText(`The model gives “${answer}” a chance of`)).toBeVisible();
    return answer;
  };
  const low = await answerWithReason();
  await expect(whatIf.getByText(/At your cut-off, a row is called “1”/)).toBeVisible();
  const kept = (await figure('Recall')).toFixed(3);

  // the final test is scored at it, next to the validation score at the same cut-off
  await next(page).click();
  await expect(page.getByText(/With the cut-off you chose/)).toBeVisible();
  await page.getByRole('button', { name: 'Run the final test' }).click();
  const recallRow = page.getByRole('region', { name: 'Test result' }).getByRole('row', {
    name: /^Recall/,
  });
  await expect(recallRow.getByRole('cell').nth(1)).toHaveText(kept);
  const tested = await recallRow.getByRole('cell').nth(2).innerText();

  // changing it now is another look at the test rows: a reason, a new score and a line in the log
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(slider).toHaveValue('0.1');
  await slider.fill('0.9');
  await card.getByRole('button', { name: 'Use this cut-off' }).click();
  await expect(card.getByRole('button', { name: 'Unlock and test again' })).toBeDisabled();
  await card.getByLabel('Reason').fill('False alarms turned out to be expensive');
  await card.getByRole('button', { name: 'Unlock and test again' }).click();
  await expect(card.getByText(/above 0.9\./)).toBeVisible();
  // the same row gets the other answer now, so one of the two is not the model's own
  expect([low, await answerWithReason()]).toEqual(['1', '0']);
  await next(page).click();
  await expect(page.getByText(/False alarms turned out to be expensive/)).toBeVisible();
  await expect(recallRow.getByRole('cell').nth(2)).not.toHaveText(tested);

  await next(page).click();
  await expect(page.getByText(/Your cut-off goes with it/)).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download the script' }).click();
  expect(await readFile(await (await download).path(), 'utf8')).toContain('CUTOFF = 0.9 ');
});

test('a spreadsheet opens on its first table, and another sheet can be chosen', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByText('A number').click();
  await next(page).click();
  await expect(heading(page)).toHaveText('Data');
  await page.locator('input[type=file]').setInputFiles(WORKBOOK);
  await expect(page.getByText(/600 rows · 9 columns/)).toBeVisible();
  await expect(
    page.getByText(/sheet “Homes” · 2 rows above the column names skipped/),
  ).toBeVisible();
  await page.getByLabel('Sheet').selectOption('Customers');
  await expect(page.getByText(/400 rows · 5 columns/)).toBeVisible();
  await page.getByLabel('Sheet').selectOption('About');
  await expect(page.getByText("The sheet 'About' is empty")).toBeVisible();
  await expect(page.getByText(/400 rows · 5 columns/)).toBeVisible();
});

/** Knows nothing about the app: it only ever presses what the guide points at, up to Export. */
async function followGuide(page: Page): Promise<void> {
  const guide = page.getByRole('region', { name: 'Guide' });
  const shell = page.locator('.shell');
  // A press can change the control and not the text: a suggestion first shows what it will do.
  const now = async (): Promise<string> =>
    `${await heading(page).innerText()} ${await guide.innerText()} ${await page.locator('.sug-preview').count()}`;
  let presses = 0;
  while ((await heading(page).innerText()) !== 'Export') {
    expect(presses++).toBeLessThan(30);
    await expect(shell).toHaveAttribute('data-guide', /./);
    const before = await now();
    const target = (await shell.getAttribute('data-guide')) ?? '';
    const control = page.locator(`[data-guide-for="${target}"]`);
    // On a laptop, a table must not hide the control behind a sideways scroll.
    const box = await control.boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0), target).toBeLessThanOrEqual(1280);
    await control.click();
    await expect.poll(now).not.toBe(before);
  }
  mark(`guide finished in ${presses} presses`);
  await expect(guide).toContainText('That was the whole path');
  await page.getByRole('button', { name: 'Finish the guide' }).click();
  await expect(guide).toBeHidden();
}

test('the guide alone leads from the start page to a tested model', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Show me how' }).click();
  await expect(heading(page)).toHaveText('Target');
  await followGuide(page);
});

test('the guide can be switched on later, and copes with a messy file', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /messy file/ }).click();
  await expect(heading(page)).toHaveText('Data');
  await page.getByRole('button', { name: 'Help' }).click();
  await page.getByRole('button', { name: 'Guide me step by step' }).click();
  await followGuide(page);

  // the date the model got only in parts is still asked for in the form, and answered for
  for (const screen of ['Final test', 'Explain']) {
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(heading(page)).toHaveText(screen);
  }
  const whatIf = page.getByRole('region', { name: 'What if' });
  await expect(whatIf.getByLabel('ordered_at')).toHaveValue(/^\d{4}-\d\d-\d\d/);
  await whatIf.getByRole('button', { name: 'Predict', exact: true }).click();
  await whatIf.getByRole('button', { name: 'Why this answer?' }).click();
  // every box of the form is drawn or counted, so none was left out of the reason
  await expect(whatIf.locator('.why')).toBeVisible();
  const counted = (await whatIf.locator('.why').innerText()).matchAll(
    /(\d+) (?:more|other) columns?/g,
  );
  const drawn = await whatIf.locator('.why').getByRole('listitem').count();
  expect([...counted].reduce((sum, m) => sum + Number(m[1]), drawn)).toBe(
    await whatIf.locator('.whatif .field').count(),
  );
});

test('several models train in one go and are ranked', async ({ page }) => {
  await toModelScreen(page);
  // a model that needs scaled columns is named, and one press scales them
  await page.getByText('More models').click();
  await page.getByRole('checkbox', { name: 'Nearest neighbours' }).check();
  await expect(page.getByText(/unfairly low for: “Nearest neighbours”/)).toBeVisible();
  await page.getByRole('button', { name: 'Put the number columns on the same scale' }).click();
  await expect(page.getByText(/unfairly low/)).toBeHidden();
  await page.getByRole('button', { name: 'Train 7 models' }).click();
  await expect(heading(page)).toHaveText('Train');
  const models = page.getByRole('region', { name: 'Several models' });
  await expect(models.getByRole('heading', { name: 'The models you tried' })).toBeVisible();
  await expect(models.getByRole('cell', { name: 'done', exact: true })).toHaveCount(7);
  await expect(models.getByText('best', { exact: true })).toHaveCount(1);
  mark('several models');

  await next(page).click();
  await expect(heading(page)).toHaveText('Compare');
  const ranking = page.getByRole('region', { name: 'Leaderboard of runs' }).getByRole('row');
  await expect(ranking).toHaveCount(8);
  // whatever wins, a model that learns must beat one that always gives the same answer
  await expect(ranking.last()).toContainText('Constant guess');
  await expect(page.getByText('older data steps')).toHaveCount(0);
});

test('Stop ends a neural-network run and the engine can train again', async ({ page }) => {
  await toModelScreen(page);
  await page.getByRole('radio', { name: /^Neural network/ }).click();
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
