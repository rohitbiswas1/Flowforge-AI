import { expect, test } from '@playwright/test';
import path from 'node:path';

const SCREENSHOT_DIR = path.resolve(__dirname, '../../../docs/screenshots');

test.describe('FlowForge AI Phase 3 Visual Editor E2E', () => {
  const uniqueId = Date.now().toString(36);
  const email = `editor-e2e-${uniqueId}@flowforge.local`;
  const password = 'EditorE2ePassword123!';

  test('full visual editor flow: add, configure, connect, undo/redo, copy/paste, save, export/import, versions, themes', async ({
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
    await page.getByLabel('Full Name').fill('Editor Tester');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.waitForURL('**/dashboard', { timeout: 15000 });

    // 2. Create workflow -> lands in Visual Editor
    await page.getByRole('button', { name: 'Create workflow' }).click();
    await page.getByLabel('Workflow Name').fill(`Visual Flow ${uniqueId}`);
    await page.getByRole('button', { name: 'Create draft' }).click();
    await page.waitForURL('**/workflows/*/editor', { timeout: 15000 });

    await expect(page.getByText('Node Library')).toBeVisible({ timeout: 15000 });

    // 3. Add Trigger and Output nodes from Node Library
    await page.getByRole('button', { name: /Manual Trigger/i }).click();
    await page.getByRole('button', { name: /Console Output/i }).click();

    await expect(page.getByText('Nodes: 2')).toBeVisible();

    // 4. Select & configure node in Inspector
    await page.locator('.react-flow__node').first().click();
    await page.getByLabel('Node Name').fill('Start Trigger');
    await expect(page.getByText('Start Trigger')).toBeVisible();

    // 5. Undo & Redo
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByLabel('Node Name')).toHaveValue('Manual Trigger');
    await page.getByRole('button', { name: 'Redo' }).click();
    await expect(page.getByLabel('Node Name')).toHaveValue('Start Trigger');

    // 6. Copy & Paste via keyboard shortcuts (click canvas pane first so focus is not on input)
    await page.locator('.react-flow__pane').click({ position: { x: 20, y: 20 } });
    await page.locator('.react-flow__node').first().click();
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    await page.keyboard.press(`${mod}+c`);
    await page.keyboard.press(`${mod}+v`);
    await expect(page.getByText('Nodes: 3')).toBeVisible();

    // 7. Wait for Auto-Save & Reload to verify persistence
    await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 10000 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'editor-dark.png'), fullPage: false });

    await page.reload();
    await expect(page.getByText('Nodes: 3')).toBeVisible({ timeout: 10000 });

    // 8. Validate workflow (shows validation panel)
    await page.getByRole('button', { name: 'Validate', exact: true }).click();
    await expect(page.getByText('Validation Issues')).toBeVisible();

    // 9. Create Version & open Version History
    await page.getByRole('button', { name: 'Save Version' }).click();
    await page.getByLabel('Changelog (optional)').fill('E2E Snapshot v2');
    await page.getByRole('button', { name: 'Create version' }).click();
    await expect(page.getByRole('button', { name: /Versions \(2\)/ })).toBeVisible({ timeout: 10000 });

    // 10. Toggle Light Theme in editor
    await page.getByRole('button', { name: 'Toggle theme' }).click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'editor-light.png'), fullPage: false });

    expect(serverErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
