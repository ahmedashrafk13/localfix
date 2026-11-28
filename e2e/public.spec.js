import { expect, test } from '@playwright/test';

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

  test('open requests can be browsed and filtered by service', async ({ page }) => {
    await page.goto('/requests');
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

  test('switching to Urdu flips the page to right-to-left', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('contentinfo').getByRole('button', { name: /اردو/ }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ur');
  });

  test('unknown pages return the not-found screen, not a blank app', async ({ page }) => {
    await page.goto('/this-page-does-not-exist');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: /home/i }).first()).toBeVisible();
  });
});
