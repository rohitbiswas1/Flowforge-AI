import { expect, test } from '@playwright/test';

test.describe('FlowForge AI Phase 7 Doctor, Simulation & Analytics E2E', () => {
  const uniqueId = Date.now().toString(36);
  const email = `p7-e2e-${uniqueId}@flowforge.local`;
  const password = 'Phase7E2ePassword123!';

  test('simulate workflow without side effects, inspect Workflow Doctor & Explainer, and view Analytics', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const server500Errors: string[] = [];

    page.on('pageerror', (err) => consoleErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('response', (res) => {
      if (res.status() >= 500) server500Errors.push(`${res.status()} ${res.url()}`);
    });

    await page.goto('/register');
    await page.getByLabel('Full Name').fill('Phase 7 Tester');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.waitForURL('**/dashboard', { timeout: 15000 });

    // 1. Analytics page
    await page.goto('/analytics');
    await expect(page.getByRole('heading', { name: 'Execution Analytics' })).toBeVisible();
    await expect(page.getByText('Total Live Executions')).toBeVisible();

    // 2. Open an integration template in Editor and run Simulation & Doctor
    await page.goto('/templates');
    await page.getByPlaceholder('Search templates...').fill('GitHub Issue Tracker');
    await expect(page.getByText('GitHub Issue Tracker').first()).toBeVisible();
    await page.getByRole('button', { name: 'Use template' }).first().click();
    await page.waitForURL('**/editor', { timeout: 15000 });

    // Simulate (dry-run)
    await page.getByRole('button', { name: 'Simulate' }).click();
    await expect(page.getByText('SIMULATION (NO SIDE EFFECTS)')).toBeVisible({ timeout: 10000 });
    await page.getByRole('button', { name: 'Close', exact: true }).click();

    // Doctor & Explainer
    await page.getByRole('button', { name: 'Doctor' }).click();
    await expect(page.getByText(/Health Score:/)).toBeVisible({ timeout: 10000 });
    await page.getByRole('button', { name: /Explainer & Cost/ }).click();
    await expect(page.getByText('Step-by-Step Breakdown')).toBeVisible();
    await page.getByRole('button', { name: 'हिन्दी' }).click();
    await expect(page.getByText(/वर्कफ़्लो/)).toBeVisible();
    await page.getByRole('button', { name: 'Close dialog' }).click();

    // 3. Intelligent Data Mapping: Data Generator (199) -> Assert Data (arrayPath click-to-map -> "records")
    await page.getByPlaceholder('Search nodes...').fill('Data Generator');
    await page.getByRole('button', { name: /Data Generator/ }).first().click();
    await page.getByPlaceholder('Search nodes...').fill('Assert / Validate Data');
    await page.getByRole('button', { name: /Assert \/ Validate Data/ }).first().click();
    await page.getByPlaceholder('Search nodes...').fill('');

    expect(consoleErrors).toEqual([]);
    expect(server500Errors).toEqual([]);
  });
});
