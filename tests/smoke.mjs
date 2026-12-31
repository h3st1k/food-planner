import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url));
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(html);
});
await new Promise(resolve => server.listen(4173, '127.0.0.1', resolve));

const browser = await chromium.launch({ headless: true });
const failures = [];
async function check(name, fn) {
  try { await fn(); console.log('PASS:', name); }
  catch (error) { failures.push(name + ': ' + error.message); console.error('FAIL:', name, error); }
}
async function runViewport(name, viewport) {
  const page = await browser.newPage({ viewport });
  page.on('pageerror', error => failures.push(name + ' pageerror: ' + error.message));
  page.on('console', msg => { if (msg.type() === 'error') failures.push(name + ' console: ' + msg.text()); });
  await page.goto('http://127.0.0.1:4173');
  await page.evaluate(() => localStorage.clear());
  await page.reload();

  await check(name + ' initial plans and 21 meals', async () => {
    if (await page.locator('#planBar button').count() !== 3) throw new Error('expected 3 plans');
    const varied = await page.evaluate(() => { const plans = JSON.parse(localStorage.getItem('foodPlanner5')).plans; return new Set(plans.map(plan => JSON.stringify(plan.meals))).size; });
    if (varied !== 3) throw new Error('initial plans should start with different menus');
    if (await page.locator('.meal').count() !== 21) throw new Error('expected 21 meal cards');
    if ((await page.locator('#recipeCount').innerText()).trim() !== '83 рецептов') throw new Error('expected 83 recipes');
  });
  await check(name + ' navigation tabs', async () => {
    for (const [label, id] of [['Рецепты','view-recipes'],['Корзина','view-basket'],['Запасы','view-stocks'],['Настройки','view-settings'],['Рационы','view-plans']]) {
      await page.getByRole('button', { name: label, exact: true }).click();
      if (!(await page.locator('#' + id).evaluate(el => el.classList.contains('active')))) throw new Error('tab not active: ' + label);
    }
  });
  await check(name + ' generate and replace meal', async () => {
    await page.locator('#generateMenu').click();
    if (await page.locator('.meal').count() !== 21) throw new Error('generation did not render 21 meals');
    const before = await page.locator('.meal').first().innerText();
    await page.locator('.meal').first().getByRole('button', { name: 'Заменить блюдо' }).click();
    const after = await page.locator('.meal').first().innerText();
    if (before === after) throw new Error('replacement did not change meal');
  });
  await check(name + ' plans remain independent', async () => {
    const first = await page.locator('.meal').first().innerText();
    await page.locator('#newPlan').click();
    if (await page.locator('#planBar button').count() !== 4) throw new Error('new plan not created');
    await page.locator('#planBar button').first().click();
    if (await page.locator('.meal').first().innerText() !== first) throw new Error('previous plan was modified');
  });
  await check(name + ' stock, settings and persistence', async () => {
    await page.locator('#view-stocks').evaluate(el => el.classList.add('active'));
    await page.locator('#stockName').fill('Молоко');
    await page.locator('#stockQty').fill('500');
    await page.locator('#stockUnit').selectOption('мл');
    await page.locator('#addStock').click();
    if (!(await page.locator('#stockList').innerText()).includes('Молоко')) throw new Error('stock not added');
    await page.locator('#view-settings').evaluate(el => el.classList.add('active'));
    await page.locator('#budgetInput').fill('6000');
    await page.locator('#saveSettings').click();
    await page.reload();
    if (!(await page.locator('#budgetStat').innerText()).includes('6')) throw new Error('budget not persisted');
    if (!(await page.locator('#stockList').innerText()).includes('Молоко')) throw new Error('stock not persisted');
  });

  await check(name + ' recipe search and custom recipe lifecycle', async () => {
    await page.getByRole('button', { name: 'Рецепты', exact: true }).click();
    await page.locator('#recipeSearch').fill('овсяная каша');
    if (await page.locator('#recipeLibrary .recipe').count() < 1) throw new Error('recipe search returned no matches');
    await page.locator('#recipeSearch').fill('');
    await page.locator('#customName').fill('Тестовый рецепт QA');
    await page.locator('#customType').selectOption({ label: 'Завтрак' });
    await page.locator('#customIngredients').fill('Молоко: 200 мл');
    await page.locator('#addRecipe').click();
    if (!(await page.locator('#recipeLibrary').innerText()).includes('Тестовый рецепт QA')) throw new Error('custom recipe was not added');
    const customCard = page.locator('#recipeLibrary .recipe').filter({ hasText: 'Тестовый рецепт QA' });
    await customCard.getByRole('button', { name: 'Удалить' }).click();
    if ((await page.locator('#recipeLibrary').innerText()).includes('Тестовый рецепт QA')) throw new Error('custom recipe was not deleted');
  });
  await check(name + ' copy, rename and delete plan', async () => {
    await page.getByRole('button', { name: 'Рационы', exact: true }).click();
    const before = await page.locator('#planBar button').count();
    await page.locator('#copyPlan').click();
    if (await page.locator('#planBar button').count() !== before + 1) throw new Error('copy plan did not create a plan');
    page.once('dialog', dialog => dialog.accept('QA — переименованный'));
    await page.locator('#renamePlan').click();
    if (!(await page.locator('#planBar').innerText()).includes('QA — переименованный')) throw new Error('rename plan did not update its name');
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#deletePlan').click();
    if (await page.locator('#planBar button').count() !== before) throw new Error('delete plan did not remove the active plan');
  });
  await check(name + ' shopping modes and stock deduction', async () => {
    await page.evaluate(() => {
      const saved = JSON.parse(localStorage.getItem('foodPlanner5'));
      const active = saved.plans.find(plan => plan.id === saved.activePlanId);
      active.meals[0][1] = 'chicken-buck';
      saved.stocks = saved.stocks.filter(stock => stock.name !== 'Куриное филе');
      localStorage.setItem('foodPlanner5', JSON.stringify(saved));
    });
    await page.reload();
    await page.getByRole('button', { name: 'Настройки', exact: true }).click();
    await page.locator('#purchaseMode').selectOption('mixed');
    await page.locator('#purchaseMode').selectOption('balanced');
    await page.locator('#purchaseMode').selectOption('single');
    await page.locator('#selectedStore').selectOption('1');
    await page.getByRole('button', { name: 'Корзина', exact: true }).click();
    if (!(await page.locator('#comparison').innerText()).includes('Магнит')) throw new Error('single-store selection did not update');
    const initial = await page.locator('#totalStat').innerText();
    await page.getByRole('button', { name: 'Запасы', exact: true }).click();
    await page.locator('#stockName').fill('Куриное филе');
    await page.locator('#stockQty').fill('10000');
    await page.locator('#stockUnit').selectOption('г');
    await page.locator('#addStock').click();
    await page.getByRole('button', { name: 'Корзина', exact: true }).click();
    const after = await page.locator('#totalStat').innerText();
    const number = value => Number(value.replace(/[^0-9,.-]/g, '').replace(',', '.'));
    if (!(number(after) < number(initial))) throw new Error('stock did not reduce the basket total: ' + initial + ' -> ' + after);
  });

  await check(name + ' backup export and restore', async () => {
    await page.getByRole('button', { name: 'Настройки', exact: true }).click();
    const backup = await page.evaluate(() => localStorage.getItem('foodPlanner5'));
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#exportData').click();
    const download = await downloadPromise;
    if (download.suggestedFilename() !== 'food-planner-backup.json') throw new Error('unexpected backup filename');
    const stream = await download.createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const exported = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (exported.version !== 5 || !Array.isArray(exported.plans)) throw new Error('exported backup structure is invalid');
    await page.locator('#budgetInput').fill('7777');
    await page.locator('#saveSettings').click();
    const restoreDialogPromise = page.waitForEvent('dialog');
    await page.locator('#importFile').setInputFiles({ name: 'food-planner-backup.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
    const restoreDialog = await restoreDialogPromise;
    if (!restoreDialog.message().includes('восстановлена')) throw new Error('valid backup was rejected: ' + restoreDialog.message());
    await restoreDialog.accept();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('foodPlanner5') || '{}').budget === 6000);
    if (!(await page.locator('#budgetStat').innerText()).includes('6')) throw new Error('valid backup did not restore saved settings');
    const restored = await page.evaluate(() => localStorage.getItem('foodPlanner5'));
    if (!restored || JSON.parse(restored).budget !== 6000) throw new Error('restored state differs from backup');
  });
  await check(name + ' invalid backup leaves current data intact', async () => {
    const before = await page.evaluate(() => localStorage.getItem('foodPlanner5'));
    const invalidDialogPromise = page.waitForEvent('dialog');
    await page.locator('#importFile').setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ version: 5, plans: [{ id: 'broken', name: 'broken', meals: [] }] })) });
    const invalidDialog = await invalidDialogPromise;
    if (!invalidDialog.message().includes('Не удалось импортировать')) throw new Error('invalid backup was not rejected');
    await invalidDialog.accept();
    const after = await page.evaluate(() => localStorage.getItem('foodPlanner5'));
    if (after !== before) throw new Error('invalid backup changed existing data');
  });
  await page.close();
}
try {
  await runViewport('mobile', { width: 390, height: 844, isMobile: true, hasTouch: true });
  await runViewport('desktop', { width: 1440, height: 900 });
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
if (failures.length) {
  console.error('\nQA FAILED:\n' + failures.join('\n'));
  process.exit(1);
}
console.log('\nAll browser smoke tests passed.');
