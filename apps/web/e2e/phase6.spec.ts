import { expect, test } from '@playwright/test';
import path from 'node:path';

const SCREENSHOT_DIR = path.resolve(__dirname, '../../../docs/screenshots');

test.describe('FlowForge AI Phase 6 External Integrations E2E', () => {
  const uniqueId = Date.now().toString(36);
  const email = `p6-e2e-${uniqueId}@flowforge.local`;
  const password = 'Phase6E2ePassword123!';

  test('browse Integrations Marketplace, manage Credentials, and inspect integration template in Editor', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const server500Errors: string[] = [];

    page.on('pageerror', (err) => consoleErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('response', (res) => {
      if (res.status() >= 500) {
        server500Errors.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto('/register');
    await page.getByLabel('Full Name').fill('Phase 6 Tester');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.waitForURL('**/dashboard', { timeout: 15000 });

    // 1. Integrations Marketplace
    await page.goto('/integrations');
    await expect(page.getByRole('heading', { name: 'Integrations Marketplace' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'GitHub' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Google Sheets' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Gmail' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Telegram' })).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'integrations-marketplace.png') });

    // Search filter
    await page.getByPlaceholder('Search integrations or operations...').fill('Telegram');
    await expect(page.getByRole('heading', { name: 'Telegram' })).toBeVisible();

    // 2. Credentials Management
    await page.goto('/credentials');
    await expect(page.getByRole('heading', { name: 'Credentials' })).toBeVisible();
    await page.getByRole('button', { name: 'Add credential' }).click();
    await page.locator('#cred-provider').selectOption('github');
    await page.getByLabel('Credential Name').fill('E2E GitHub PAT');
    await page.getByLabel('Fine-Grained Personal Access Token').fill('github_pat_e2e_secret_123456');
    await page.getByRole('button', { name: 'Encrypt & Save' }).click();

    await expect(page.getByText('E2E GitHub PAT')).toBeVisible();
    await expect(page.getByText('github_pat_e2e_secret_123456')).toHaveCount(0);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'credentials-vault.png') });

    // 3. Import Phase 6 Template & Open in Visual Editor
    await page.goto('/templates');
    await expect(page.getByText('GitHub Issue Tracker')).toBeVisible();
    await page.getByPlaceholder('Search templates...').fill('GitHub Issue Tracker');
    await page.getByRole('button', { name: 'Use template' }).first().click();
    await page.waitForURL('**/editor', { timeout: 15000 });

    await expect(page.getByText('GitHub List Issues').first()).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'integration-editor.png') });

    expect(consoleErrors).toEqual([]);
    expect(server500Errors).toEqual([]);
  });
});
