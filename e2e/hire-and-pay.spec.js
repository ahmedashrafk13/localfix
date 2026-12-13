// The core marketplace journey, end to end, through the real UI with two separate browser sessions:
// a customer posts a job, a verified provider bids, the customer hires and pays into escrow,
// the provider works through the job, and the customer confirms, which releases the payment.
import { expect, test } from '@playwright/test';
import { login, uniqueTitle, USERS } from './helpers.js';

test('post a job, receive an offer, hire, pay into escrow and release on completion', async ({ browser }) => {
  test.slow();
  const title = uniqueTitle('Bathroom tap leaking at the base');
  const customerCtx = await browser.newContext();
  const providerCtx = await browser.newContext();
  const customer = await customerCtx.newPage();
  const provider = await providerCtx.newPage();

  // 1. Customer posts a request in three steps.
  await login(customer, USERS.customer);
  await customer.goto('/post-request');
  await customer.getByRole('radiogroup').getByText('Plumbing', { exact: true }).click();
  await customer.getByRole('combobox', { name: 'Title', exact: true }).fill(title);
  await customer
    .getByRole('textbox', { name: 'Describe the problem', exact: true })
    .fill('Water seeps out from the base of the bathroom mixer tap whenever it is turned on. Probably a worn O-ring.');
  await customer.getByRole('button', { name: 'Continue' }).click();

  await customer.getByLabel('City').selectOption('Islamabad');
  const area = customer.getByLabel('Area');
  await area.selectOption({ index: 1 });
  await customer.getByRole('button', { name: 'Continue' }).click();
  await customer.getByRole('button', { name: 'Post request' }).click();

  await expect(customer).toHaveURL(/\/requests\/[a-f0-9]{24}$/);
  const requestUrl = customer.url();
  await expect(customer.getByRole('heading', { level: 1 })).toHaveText(title);

  // 2. A verified plumber finds it and sends an offer.
  await login(provider, USERS.provider);
  await provider.goto(requestUrl);
  await provider.getByRole('spinbutton', { name: 'Your price (Rs)' }).fill('1800');
  await provider.getByLabel('You can arrive').selectOption({ index: 1 });
  await provider.getByRole('textbox', { name: 'What is included' }).fill('Replace the cartridge O-rings and reseal the base. Labour and seals included.');
  await provider.getByRole('button', { name: 'Send offer' }).click();
  await expect(provider.getByText(/Rs 1,800/).first()).toBeVisible();

  // 3. The customer sees the offer and hires the provider.
  await customer.reload();
  await expect(customer.getByText('Tariq Mehmood').first()).toBeVisible();
  await customer.getByRole('button', { name: 'Accept' }).first().click();
  await customer
    .getByRole('dialog')
    .getByRole('button', { name: /^Accept Rs 1,800$/ })
    .click();

  // 4. Pay into escrow from the wallet (seeded customers have a balance).
  const pay = customer.getByRole('button', { name: /into escrow/ });
  await expect(pay).toBeEnabled();
  await pay.click();
  await expect(customer.getByText(/held safely until you confirm the job/)).toBeVisible();

  // 5. The provider works through the job and marks it as done.
  await provider.reload();
  for (const step of ['I am on my way', 'I have arrived', 'Start the work']) {
    await provider.getByRole('button', { name: step }).click();
    await expect(provider.getByRole('button', { name: step })).toHaveCount(0);
  }
  await provider.getByRole('button', { name: 'Mark job as done' }).click();
  await provider.getByRole('dialog').getByRole('button', { name: 'Mark as done' }).click();

  // 6. The customer confirms, which releases the escrowed payment.
  await customer.reload();
  await customer.getByRole('button', { name: 'Confirm completion' }).click();
  await customer.getByRole('dialog').getByRole('button', { name: 'Yes, release the payment' }).click();
  await expect(customer.getByText(/payment has been released/i)).toBeVisible();

  // 7. Server-side truth: the job is completed and the payment released.
  const id = requestUrl.split('/').pop();
  const res = await customer.request.get(`/api/requests/${id}`);
  expect(res.ok()).toBeTruthy();
  const body = await res.json();
  const r = body.request || body;
  expect(r.status).toBe('completed');
  expect(r.payment?.status).toBe('released');

  await customerCtx.close();
  await providerCtx.close();
});
