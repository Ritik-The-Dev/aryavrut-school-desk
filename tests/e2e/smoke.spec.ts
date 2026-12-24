import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { config as loadEnv } from 'dotenv';

loadEnv({ path: path.resolve(__dirname, '..', '..', '.env.local'), override: false, quiet: true });

const cashierEmail = process.env.SEED_CASHIER_EMAIL ?? '';
const cashierPassword = process.env.SEED_CASHIER_PASSWORD ?? '';
const principalEmail = process.env.SEED_PRINCIPAL_EMAIL ?? '';
const principalPassword = process.env.SEED_PRINCIPAL_PASSWORD ?? '';

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
}

async function signOut(page: Page) {
  await page.locator('button[aria-label="Sign out"]').click();
  await expect(page).toHaveURL(/\/login$/);
}

test.describe('Aryavrut School Desk — browser smoke', () => {
  test.skip(
    !cashierEmail || !cashierPassword || !principalEmail || !principalPassword,
    'SEED_* credentials are required in .env.local for browser tests',
  );

  test('cashier records a part payment, gets an immutable receipt, and cannot approve reversals', async ({
    page,
  }) => {
    await signIn(page, cashierEmail, cashierPassword);
    await expect(page).toHaveURL(/\/desk$/);
    await expect(page.getByRole('heading', { name: 'Find a student' })).toBeVisible();

    // Find Aarav Mehta and open his account.
    await page.getByPlaceholder('Name, admission no. or phone').fill('Aarav');
    await page.getByRole('link', { name: /Aarav Mehta/ }).click();
    await expect(page).toHaveURL(/\/desk\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Aarav Mehta' })).toBeVisible();

    // Take a ₹3,000 part payment by UPI.
    await expect(page.getByRole('heading', { name: 'Collect at the counter' })).toBeVisible();
    const amount = page.locator('#payment-amount');
    await amount.fill('3000');
    const reference = `UPI-E2E-${Date.now()}`;
    await page.locator('input[name="method"][value="UPI"]').check({ force: true });
    await page.locator('input[name="reference"]').fill(reference);

    // The split preview explains the waterfall before saving.
    const preview = page.locator('.split-preview');
    await expect(preview).toContainText('Fees');
    await expect(preview).toContainText('Transport');

    await page.getByRole('button', { name: /Record payment/ }).click();
    await expect(page).toHaveURL(/\/receipts\/[0-9a-f-]{36}/);
    await expect(page.getByText(/^R-\d{6}$/).first()).toBeVisible();
    await expect(page.getByText(reference).first()).toBeVisible();
    // Receipts are append-only: there is no edit or delete control on a receipt.
    await expect(page.getByRole('button', { name: /edit|delete|remove/i })).toHaveCount(0);

    // The cashier UI does not expose the principal's pages…
    await page.goto('/dues');
    await expect(page).toHaveURL(/\/desk$/);

    // …and the API refuses a cashier trying to approve a reversal.
    const decision = await page.request.post('/api/reversal-requests/00000000-0000-4000-8000-000000000000/decision', {
      data: { decision: 'APPROVE', note: 'not allowed' },
    });
    expect(decision.status()).toBe(403);
    expect((await decision.json()).error.code).toBe('FORBIDDEN');

    // The ledger is still owned by the cashier's own receipt.
    await signOut(page);
  });

  test('principal reviews dues by class with CSV export, and generates a reasoned cover plan', async ({
    page,
  }) => {
    await signIn(page, principalEmail, principalPassword);
    await expect(page).toHaveURL(/\/dues$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Dues by class' })).toBeVisible();

    // Filter to Class 4 and export the filtered rows.
    await page.getByRole('link', { name: 'Class 4', exact: true }).click();
    await expect(page).toHaveURL(/class=4/);
    const exportLink = page.getByRole('link', { name: 'Export CSV' });
    const href = await exportLink.getAttribute('href');
    expect(href).toContain('class=4');
    expect(href).toContain('asOf=');

    const response = await page.request.get(href!);
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('text/csv');
    const csv = await response.text();
    expect(csv).toContain('Admission No,Student,Class');
    expect(csv).toContain('Aarav Mehta');
    expect(csv).not.toContain('Advait Joshi');
    expect(csv).toContain('Class 4');

    // A principal cannot record payments — only the cashier can.
    const payment = await page.request.post('/api/payments', {
      headers: { 'Idempotency-Key': `e2e-principal-${Date.now()}` },
      data: { studentId: '00000000-0000-4000-8000-000000000000', amountPaise: 100, method: 'CASH' },
    });
    expect(payment.status()).toBe(403);

    // Cover planner: Wednesday 6 January 2027, Anita Deshpande is absent.
    await page.goto('/cover');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/Cover/i);
    const dateInput = page.locator('#cover-date');
    await dateInput.fill('2027-01-06');
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(page.getByText(/6 January 2027/).first()).toBeVisible();

    const pickerToggle = page.getByRole('button', { name: /Mark absent teachers|Hide absence list/ });
    if ((await pickerToggle.textContent())?.includes('Mark absent')) {
      await pickerToggle.click();
    }
    await page.getByPlaceholder('Search teacher, code or subject').fill('Anita');
    await page.getByRole('button', { name: /Anita Deshpande/ }).click();
    await page.getByRole('button', { name: /Suggest cover for every period|Rebuild cover plan/ }).click();

    await expect(page.getByRole('heading', { name: 'Cover suggestions' })).toBeVisible();
    const suggestions = page.locator('.cover-card');
    await expect(suggestions.first()).toBeVisible();
    // Every suggestion explains itself with one of the planner's reasons.
    await expect(suggestions.first().locator('.cover-reason')).not.toBeEmpty();
    await expect(page.locator('body')).toContainText(/Same subject|teaches Class|fewest covers|fairness|Unfilled|No free teacher/i);
    await expect(page.locator('body')).toContainText(/Anita Deshpande/);
  });
});
