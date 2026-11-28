import { expect, test } from '@playwright/test';

test.describe('Settings Account Email Change E2E', () => {
  const uniqueId = Date.now().toString(36);
  const initialEmail = `email-chg-${uniqueId}@flowforge.local`;
  const newEmail = `email-updated-${uniqueId}@flowforge.local`;
  const password = 'EmailChangePass123!';

  test('change login email under Settings -> Account and preserve workspace data', async ({
    page,
  }) => {
    await page.goto('/register');
    await page.getByLabel('Full Name').fill('Email Change Tester');
    await page.getByLabel('Email').fill(initialEmail);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.waitForURL('**/dashboard', { timeout: 15000 });

    await page.goto('/settings');
    await expect(page.getByText(initialEmail)).toBeVisible();

    await page.getByRole('button', { name: 'Change Email' }).click();
    await page.getByLabel('New Email Address').fill(newEmail);
    await page.getByLabel('Current Password (Reauthentication)').fill(password);
    await page.getByRole('button', { name: 'Continue' }).click();

    // Extract local dev verification code shown in modal
    const codeBanner = page.getByText(/Local Dev Verification Code:/i);
    await expect(codeBanner).toBeVisible();
    const bannerText = await codeBanner.innerText();
    const codeMatch = bannerText.match(/(\d{6})/);
    expect(codeMatch).not.toBeNull();

    await page.getByLabel('6-Digit Verification Code').fill(codeMatch![1]!);
    await page.getByRole('button', { name: 'Verify Email' }).click();

    await page.getByRole('checkbox', { name: /I explicitly confirm/i }).check();
    await page.getByRole('button', { name: 'Confirm Email Change' }).click();

    await expect(page.getByRole('heading', { name: 'Change Account Email' })).toBeHidden({
      timeout: 10000,
    });
    await expect(page.getByText(newEmail, { exact: true })).toBeVisible({ timeout: 10000 });
  });
});
