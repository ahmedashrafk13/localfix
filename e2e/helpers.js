import { expect } from '@playwright/test';

export const USERS = {
  customer: { email: 'ayesha@localfix.test', password: 'Demo@1234', first: 'Ayesha' },
  provider: { email: 'tariq@localfix.test', password: 'Demo@1234', first: 'Tariq' },
  admin: { email: 'admin@localfix.test', password: 'Admin@1234', first: 'Ahmed' },
};

/** Logs in through the real form and waits until the app has a session. */
export async function login(page, user) {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill(user.password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

/** A unique, human-looking job title so a run never collides with seed data or earlier runs. */
export function uniqueTitle(prefix) {
  return `${prefix} ${Date.now().toString(36).slice(-5).toUpperCase()}`;
}
