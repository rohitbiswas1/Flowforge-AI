import { expect, test } from '@playwright/test';
import path from 'node:path';

const SCREENSHOT_DIR = path.resolve(__dirname, '../../../docs/screenshots');

test.describe('FlowForge AI Phase 4 Live Execution E2E', () => {
  const uniqueId = Date.now().toString(36);
  const email = `exec-e2e-${uniqueId}@flowforge.local`;
  const password = 'ExecE2ePassword123!';

  test('run workflow in visual editor, observe live SSE completion, inspect execution details & dashboard stats', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const serverErrors: string[] = [];

    page.on('pageerror', (err) => consoleErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('response', (res) => {
      if (res.status() >= 400) {
        serverErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    // 1. Register & open Dashboard
    await page.goto('/register');
    await page.getByLabel('Full Name').fill('Exec Tester');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.waitForURL('**/dashboard', { timeout: 15000 });

    // 2. Create workflow -> lands in Visual Editor
    await page.getByRole('button', { name: 'Create workflow' }).click();
    await page.getByLabel('Workflow Name').fill(`Live Exec Flow ${uniqueId}`);
    await page.getByRole('button', { name: 'Create draft' }).click();
    await page.waitForURL('**/workflows/*/editor', { timeout: 15000 });

    await expect(page.getByText('Node Library')).toBeVisible({ timeout: 15000 });

    // 3. Add Manual Trigger and Save Result nodes
    await page.getByRole('button', { name: /Manual Trigger/i }).click();
    await page.getByRole('button', { name: /Save Result/i }).click();

    await expect(page.getByText('Nodes: 2')).toBeVisible();

    // 4. Run Workflow and observe live SSE completion
    await page.getByRole('button', { name: 'Run Workflow' }).click();
    await expect(page.getByText('Inspect execution details →')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('SUCCESS').first()).toBeVisible({ timeout: 15000 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'execution-success.png'), fullPage: false });

    // 5. Navigate to Execution Details page
    await page.getByRole('link', { name: 'Inspect execution details →' }).click();
    await page.waitForURL('**/executions/*', { timeout: 15000 });
    await expect(page.getByText('Node Executions (2)')).toBeVisible({ timeout: 15000 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'execution-detail.png'), fullPage: false });

    // 6. Verify Executions list & Dashboard real metrics
    await page.locator('aside').getByRole('link', { name: 'Executions', exact: true }).click();
    await page.waitForURL('**/executions');
    await expect(page.getByText(`Live Exec Flow ${uniqueId}`).first()).toBeVisible();

    await page.locator('aside').getByRole('link', { name: 'Overview', exact: true }).click();
    await page.waitForURL('**/dashboard');
    await expect(page.getByText('100%')).toBeVisible({ timeout: 10000 });

    expect(serverErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
