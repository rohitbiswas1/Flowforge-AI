import { expect, test } from '@playwright/test';
import path from 'node:path';

const SCREENSHOT_DIR = path.resolve(__dirname, '../../../docs/screenshots');

test.describe('FlowForge AI Phase 5 AI Generator E2E', () => {
  const uniqueId = Date.now().toString(36);
  const email = `ai-e2e-${uniqueId}@flowforge.local`;
  const password = 'AiE2ePassword123!';

  test('open Generate with AI modal from Dashboard & Workflows, detect Hindi/Bengali, handle unconfigured Gemini cleanly', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const server500Errors: string[] = [];

    page.on('pageerror', (err) => consoleErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        // Ignore expected 400 GEMINI_NOT_CONFIGURED console log if triggered
        if (!text.includes('400')) {
          consoleErrors.push(text);
        }
      }
    });
    page.on('response', (res) => {
      if (res.status() >= 500) {
        server500Errors.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto('/register');
    await page.getByLabel('Full Name').fill('AI Tester');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.waitForURL('**/dashboard', { timeout: 15000 });

    // Open Generate with AI from Dashboard
    await page.getByRole('button', { name: 'Generate with AI' }).click();
    await expect(page.getByRole('heading', { name: 'Generate Workflow with AI' })).toBeVisible();

    // Test Hindi example detection
    await page.getByRole('button', { name: /Hindi/i }).click();
    await expect(page.getByText('Language: Hindi (हिन्दी)')).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'ai-generator-modal.png'), fullPage: false });

    // Test Bengali example detection
    await page.getByRole('button', { name: /Bengali/i }).click();
    await expect(page.getByText('Language: Bengali (বাংলা)')).toBeVisible();

    // Submit -> either shows friendly unconfigured error or generates a validated workflow when GEMINI_API_KEY is set
    await page.getByRole('button', { name: 'Generate', exact: true }).click();
    await expect(
      page.getByText(/Gemini API key is not configured|Validated/i).last(),
    ).toBeVisible({
      timeout: 15000,
    });

    expect(server500Errors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
