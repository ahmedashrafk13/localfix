import { expect, test } from '@playwright/test';
import { login, USERS } from './helpers.js';

test.describe('authentication and access control', () => {
  test('a wrong password is rejected without revealing whether the account exists', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email address').fill(USERS.customer.email);
    await page.getByRole('textbox', { name: 'Password', exact: true }).fill('not-the-password');
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await expect(page.getByText('Incorrect email or password.')).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test('a customer lands on their dashboard with their own figures', async ({ page }) => {
    await login(page, USERS.customer);
    await page.goto('/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(USERS.customer.first);
    await expect(page.getByText('Offers to review')).toBeVisible();
  });

  test('signed-out visitors are sent to log in for private pages', async ({ page }) => {
    await page.goto('/wallet');
    await expect(page).toHaveURL(/\/login/);
  });

  test('customers cannot open the admin console', async ({ page }) => {
    await login(page, USERS.customer);
    await page.goto('/admin');
    await expect(page).not.toHaveURL(/\/admin$/);
  });

  test('the API refuses state-changing calls without the anti-CSRF header', async ({ request }) => {
    const res = await request.post('/api/auth/login', { data: { email: USERS.customer.email, password: USERS.customer.password } });
    expect(res.status()).toBe(403);
  });

  test('admins reach the operations console', async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto('/admin');
    await expect(page.getByRole('navigation', { name: 'Admin' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  });
});
