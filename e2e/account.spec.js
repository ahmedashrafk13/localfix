import { expect, test } from '@playwright/test';
import { login, USERS } from './helpers.js';

test('a customer verifies their mobile number with an SMS code', async ({ page }) => {
  await login(page, USERS.customer);
  await page.goto('/settings');
  const card = page.getByRole('heading', { name: 'Mobile number verification' }).locator('xpath=ancestor::div[contains(@class, "rounded-card")][1]');
  await card.getByRole('button', { name: /Verify/ }).click();

  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Mobile number/).fill('0333 4445566');
  await dialog.getByRole('button', { name: 'Send code' }).click();

  // No SMS provider in the test server, so the development code is shown in the dialog.
  const hint = dialog.getByText(/the code is shown here/);
  await expect(hint).toBeVisible();
  const code = (await hint.locator('span.font-mono').textContent()).trim();
  expect(code).toMatch(/^\d{6}$/);

  await dialog.getByLabel('6-digit code').fill(code);
  await dialog.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByText('Your mobile number is verified.')).toBeVisible();
  await expect(card.getByText('Verified', { exact: true })).toBeVisible();
  await expect(card.getByText('+923334445566')).toBeVisible();
});

test('the wallet explains card payments when Stripe is not configured', async ({ page }) => {
  await login(page, USERS.customer);
  await page.goto('/wallet');
  await page
    .getByRole('button', { name: /Add money/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Sandbox payments')).toBeVisible();
  await dialog.getByLabel(/Amount/).fill('1000');
  await dialog.getByRole('button', { name: 'Add Rs 1,000' }).click();
  await expect(page.getByText('Rs 1,000 added to your wallet.')).toBeVisible();
});
