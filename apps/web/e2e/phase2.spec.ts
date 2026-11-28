import { expect, test } from '@playwright/test';
import path from 'node:path';

const SCREENSHOT_DIR = path.resolve(__dirname, '../../../docs/screenshots');

test.describe('FlowForge AI Phase 2 E2E', () => {
  const uniqueId = Date.now().toString(36);
  const email = `e2e-${uniqueId}@flowforge.local`;
  const password = 'E2ePassword123!';

  test('landing page, registration, dashboard navigation, theme toggle, and workflow persistence', async ({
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

    // 1. Public Landing Page
    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: /Automate Anything\. Code Nothing\./i }),
    ).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'landing.png'), fullPage: false });

    // 2. Register new user
    await page.goto('/register');
    await page.getByLabel('Full Name').fill('E2E Tester');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Create account' }).click();

    await page.waitForURL('**/dashboard', { timeout: 15000 });
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'dashboard.png'), fullPage: false });

    // 3. Toggle theme (Dark -> Light -> Dark)
    const themeBtn = page.getByRole('button', { name: 'Toggle theme' });
    await themeBtn.click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await themeBtn.click();
    await expect(page.locator('html')).toHaveClass(/dark/);

    // 4. Navigate to Workflows and create a workflow
    const sidebar = page.locator('aside');
    await sidebar.getByRole('link', { name: 'Workflows', exact: true }).click();
    await page.waitForURL('**/workflows');
    await page.getByRole('button', { name: 'New workflow' }).click();
    await page.getByLabel('Name').fill(`E2E Workflow ${uniqueId}`);
    await page.getByRole('button', { name: 'Create draft' }).click();

    await page.waitForURL('**/workflows/*/editor', { timeout: 15000 });
    await expect(page.getByLabel('Workflow name')).toHaveValue(`E2E Workflow ${uniqueId}`, {
      timeout: 15000,
    });

    // 5. Verify persistence after refresh and in Workflows list
    await page.reload();
    await expect(page.getByLabel('Workflow name')).toHaveValue(`E2E Workflow ${uniqueId}`, {
      timeout: 15000,
    });

    await sidebar.getByRole('link', { name: 'Workflows', exact: true }).click();
    await page.waitForURL('**/workflows');
    await expect(page.getByText(`E2E Workflow ${uniqueId}`)).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'workflows.png'), fullPage: false });

    // 6. Navigate to Templates, Integrations, Credentials, Executions, Analytics, Settings
    await sidebar.getByRole('link', { name: 'Templates', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Workflow Templates' })).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'templates.png'), fullPage: false });

    await sidebar.getByRole('link', { name: 'Integrations', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Integrations' })).toBeVisible();

    await sidebar.getByRole('link', { name: 'Credentials', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Credentials', exact: true })).toBeVisible();

    await sidebar.getByRole('link', { name: 'Executions', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Execution History' })).toBeVisible();

    await sidebar.getByRole('link', { name: 'Analytics', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Analytics' })).toBeVisible();

    await sidebar.getByRole('link', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();

    expect(serverErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
