// Regenerates the README screenshots from a running server (default: the e2e server on :5055).
//   node e2e/server.mjs &   then   node e2e/screenshots.mjs [baseUrl]
// Images go to docs/screenshots/ at 1440x900 (desktop) and 390x844 (phone), viewport-sized.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const base = process.argv[2] || 'http://localhost:5055';
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../docs/screenshots');
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
async function shot(page, url, name, { scrollTo } = {}) {
  await page.goto(base + url, { waitUntil: 'networkidle' });
  if (scrollTo) await page.getByText(scrollTo).first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(out, `${name}.png`) });
}
async function login(ctx, email, password) {
  const page = await ctx.newPage();
  await page.goto(`${base}/login`);
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  return page;
}

const desktop = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };

const guest = await browser.newContext(desktop);
const g = await guest.newPage();
await shot(g, '/', 'home');
await guest.close();

const customer = await browser.newContext(desktop);
const c = await login(customer, 'ayesha@localfix.test', 'Demo@1234');
await shot(c, '/dashboard', 'customer-dashboard');
await shot(c, '/requests', 'browse-requests');
await c.goto(`${base}/customer/requests`);
const link = await c.locator('a[href^="/requests/"]').first().getAttribute('href');
await shot(c, link, 'compare-offers', { scrollTo: 'Compare offers' });
await shot(c, '/wallet', 'wallet');
await customer.close();

const admin = await browser.newContext(desktop);
const a = await login(admin, 'admin@localfix.test', 'Admin@1234');
await shot(a, '/admin', 'admin-console');
await shot(a, '/admin/finance', 'admin-finance');
await admin.close();

const dark = await browser.newContext({ ...desktop, colorScheme: 'dark' });
await shot(await login(dark, 'ayesha@localfix.test', 'Demo@1234'), '/requests', 'dark-mode');
await dark.close();

const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await shot(await phone.newPage(), '/', 'mobile-home');
await phone.close();

await browser.close();
console.log(`screenshots written to ${out}`);
