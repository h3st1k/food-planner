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
