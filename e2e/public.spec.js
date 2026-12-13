import { expect, test } from '@playwright/test';
import { USERS, login } from './helpers.js';

test.describe('public site', () => {
  test('home page leads with the value proposition, the key action and live figures', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/post the job/i);
    await expect(page.getByRole('main').getByRole('link', { name: /post a request/i })).toBeVisible();
    // Live platform data from /api/stats/public, not hard-coded numbers.
    await expect(page.getByText('ID-verified providers').first()).toBeVisible();
    await expect(page.getByText(/live platform data/i)).toBeVisible();
  });

  test('every category on the home page links into the request form', async ({ page }) => {
    await page.goto('/');
    const categories = page
      .locator('#cat-heading')
      .locator('xpath=ancestor::section')
      .getByRole('link')
      .filter({ hasText: /verified/ });
    await expect(categories.first()).toBeVisible();
    await expect(categories.first()).toHaveAttribute('href', /\/post-request\?category=/);
  });

  test('guests are asked to log in before they can see open requests', async ({ page }) => {
    await page.goto('/requests');
    await expect(page).toHaveURL(/\/login\?next=%2Frequests/);
    await page.getByLabel('Email address').fill(USERS.provider.email);
    await page.getByRole('textbox', { name: 'Password', exact: true }).fill(USERS.provider.password);
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await expect(page).toHaveURL(/\/requests$/);
    await expect(page.getByRole('heading', { name: 'Open requests' })).toBeVisible();
    const cards = page.getByRole('article');
    await expect(cards.first()).toBeVisible();
    // Phones keep the filters behind a Filters button; desktop shows them in a sidebar.
    const filters = page.getByRole('button', { name: 'Filters' });
    if (await filters.isVisible()) await filters.click();
    await page.getByLabel('Service').first().selectOption({ label: 'Plumbing' });
    await expect(page).toHaveURL(/category=plumbing/);
    await expect(cards.first()).toContainText('Plumbing');
  });

  test('provider directory opens a provider profile', async ({ page }) => {
    await page.goto('/providers');
    const first = page.getByRole('article').first().getByRole('link').first();
    const name = (await first.textContent()).trim();
    await first.click();
    await expect(page).toHaveURL(/\/providers\/[a-f0-9]{24}/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(name);
  });

  test('unknown pages return the not-found screen, not a blank app', async ({ page }) => {
    await page.goto('/this-page-does-not-exist');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: /home/i }).first()).toBeVisible();
  });
});

test.describe('autocomplete', () => {
  test('the provider search suggests matching providers and opens one', async ({ page }) => {
    await page.goto('/providers');
    await page.locator('#pro-search').fill('plumb');
    const option = page.getByRole('listbox', { name: 'Providers' }).getByRole('option').first();
    await expect(option).toBeVisible();
    await option.click();
    await expect(page).toHaveURL(/\/providers\/[a-f0-9]{24}/);
  });

  test('the request title offers common jobs for the chosen service', async ({ page }) => {
    await page.goto('/post-request?category=plumbing');
    const title = page.getByRole('combobox', { name: /title/i });
    await title.fill('tap');
    const option = page.getByRole('option', { name: /tap/i }).first();
    await expect(option).toBeVisible();
    const text = (await option.textContent()).trim();
    await option.click();
    await expect(title).toHaveValue(text);
  });

  test('a provider searching requests gets matching areas and jobs', async ({ page }) => {
    await login(page, USERS.provider);
    await page.goto('/requests');
    await page.locator('#req-search').fill('Blue');
    const area = page.getByRole('option').filter({ hasText: 'Area in Islamabad' }).first();
    await expect(area).toBeVisible();
    await area.click();
    await expect(page).toHaveURL(/area=Blue\+Area/);
  });
});
