import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import path from 'node:path';

const SAMPLE_LOST_IMG = path.resolve('tests/fixtures/sample-lost-bottle.png');
const SAMPLE_FOUND_IMG = path.resolve('tests/fixtures/sample-found-bottle.png');

test.describe('Recovr Accessibility, Responsive Drawer, Validation & Edge Workflows', () => {
  test('WCAG 2.2 AA axe-core audit across public & authenticated routes + 360/768/1280 + reduced motion', async ({
    page,
  }) => {
    const viewports = [
      { width: 360, height: 800 },
      { width: 768, height: 1024 },
      { width: 1280, height: 800 },
    ];

    for (const vp of viewports) {
      await page.setViewportSize(vp);
      await page.goto('/');
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(overflow).toBe(false);
    }

    // 360px mobile drawer accessibility: aria-expanded + Escape key close + Skip link
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/');
    await page.keyboard.press('Tab');
    const skipLink = page.getByRole('link', { name: /Skip to main content/i });
    await expect(skipLink).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main-content')).toBeFocused();

    const menuToggle = page.getByRole('button', { name: /Open navigation menu/i });
    await expect(menuToggle).toHaveAttribute('aria-expanded', 'false');
    await menuToggle.click();
    const mobileDialog = page.getByRole('dialog', { name: /Mobile navigation menu/i });
    await expect(mobileDialog).toBeVisible();
    await expect(mobileDialog).toHaveAttribute('aria-modal', 'true');
    await expect(page.getByRole('button', { name: /Close navigation menu/i })).toHaveAttribute(
      'aria-expanded',
      'true'
    );

    // Focus should enter the drawer and wrap on Shift+Tab back to the last focusable item inside drawer
    const drawerContainsFocusOnOpen = await mobileDialog.evaluate((el) =>
      el.contains(document.activeElement)
    );
    expect(drawerContainsFocusOnOpen).toBe(true);
    await page.keyboard.press('Shift+Tab');
    const drawerContainsFocusAfterWrap = await mobileDialog.evaluate((el) =>
      el.contains(document.activeElement)
    );
    expect(drawerContainsFocusAfterWrap).toBe(true);

    // Escape closes drawer and restores focus cleanly to the menu trigger button
    await page.keyboard.press('Escape');
    await expect(page.locator('#mobile-nav')).toBeHidden();
    await expect(page.getByRole('button', { name: /Open navigation menu/i })).toBeFocused();

    // prefers-reduced-motion disables 3D floating cube animation
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const animName = await page
      .locator('.cube-3d')
      .evaluate((el) => getComputedStyle(el).animationName);
    expect(animName).toBe('none');
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    // Axe audit on public pages at desktop viewport
    await page.setViewportSize({ width: 1280, height: 800 });
    for (const route of ['/', '/explore', '/auth']) {
      await page.goto(route);
      await page.waitForLoadState('networkidle');
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      const severe = results.violations.filter(
        (v) => v.impact === 'critical' || v.impact === 'serious'
      );
      expect(
        severe,
        `Serious/critical axe violations on ${route}: ${JSON.stringify(severe, null, 2)}`
      ).toEqual([]);
    }

    // Axe audit on authenticated dashboard & admin routes
    const adminEmail = process.env.E2E_ADMIN_EMAIL;
    const adminPass = process.env.E2E_ADMIN_PASSWORD;
    if (adminEmail && adminPass) {
      await page.goto('/auth');
      await page.getByLabel('Campus Email').fill(adminEmail);
      await page.getByLabel('Password').fill(adminPass);
      await page.locator('form').getByRole('button', { name: /^Sign in$/i }).click();
      await expect(page).toHaveURL(/\/dashboard/);

      for (const route of ['/dashboard', '/admin']) {
        await page.goto(route);
        await page.waitForLoadState('networkidle');
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        const severe = results.violations.filter(
          (v) => v.impact === 'critical' || v.impact === 'serious'
        );
        expect(
          severe,
          `Serious/critical axe violations on ${route}: ${JSON.stringify(severe, null, 2)}`
        ).toEqual([]);
      }
    }
  });

  test('form validation, HTTP 429 retry banner & recovery, and non-admin /admin restriction', async ({
    page,
  }) => {
    const emailA = process.env.E2E_STUDENT_A_EMAIL;
    const passA = process.env.E2E_STUDENT_A_PASSWORD;
    test.skip(!emailA || !passA, 'Live E2E credentials not configured.');

    await page.goto('/auth');
    await page.getByLabel('Campus Email').fill(emailA!);
    await page.getByLabel('Password').fill(passA!);
    await page.locator('form').getByRole('button', { name: /^Sign in$/i }).click();
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 });

    // Non-admin Student A cannot access /admin console
    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: /Administrator Access Only/i })).toBeVisible();

    // Missing photo / short title validation in ReportWizard
    await page.goto('/report/lost');
    await page.getByLabel('Item Title').fill('Bottle');
    await page.getByLabel('Public Description').fill('Navy bottle left in library study room');
    await page.getByRole('button', { name: /^Next$/i }).click();
    await expect(page.getByRole('alert')).toContainText(/upload a clear photograph/i);

    // Intercept first process-report request with HTTP 429, verify visible feedback & retry recovery
    let interceptCount = 0;
    await page.route('**/functions/v1/process-report', async (route) => {
      interceptCount++;
      if (interceptCount === 1) {
        await route.fulfill({
          status: 429,
          contentType: 'application/json',
          body: JSON.stringify({
            error:
              'Gemini Vision API rate limit (HTTP 429) exceeded after 3 retries. Next step: Wait 30-60 seconds and retry AI analysis.',
            code: 'GEMINI_429',
          }),
        });
      } else {
        await route.continue();
      }
    });

    await page.getByLabel('Item Title').fill(`429 Test Bottle ${Date.now().toString().slice(-4)}`);
    await page.getByLabel(/Item Photograph/i).setInputFiles(SAMPLE_LOST_IMG);
    await page.getByRole('button', { name: /^Next$/i }).click();
    await page.getByLabel('Campus Location').fill('Engineering Hall');
    await page.getByRole('button', { name: /^Next$/i }).click();
    await page.locator('#clue-ans-0').fill('Sticker A');
    await page.locator('#clue-ans-1').fill('Strap B');
    await page.locator('#clue-ans-2').fill('Scratch C');

    await page.getByRole('button', { name: /Submit Lost Report/i }).click();
    await expect(page.getByRole('alert')).toContainText(/429/i, { timeout: 20_000 });
    await expect(page.getByRole('button', { name: /Retry AI Analysis/i })).toBeVisible();

    // Retry invokes the real Edge Function and succeeds
    await page.getByRole('button', { name: /Retry AI Analysis/i }).click();
    await expect(page.getByText(/Lost Report Analyzed & Saved/i)).toBeVisible({ timeout: 60_000 });
  });

  test('claim rejection + retry recovery, and 2/3 admin review approval & rejection live E2E', async ({
    page,
  }) => {
    const emailA = process.env.E2E_STUDENT_A_EMAIL;
    const passA = process.env.E2E_STUDENT_A_PASSWORD;
    const emailB = process.env.E2E_STUDENT_B_EMAIL;
    const passB = process.env.E2E_STUDENT_B_PASSWORD;
    const adminEmail = process.env.E2E_ADMIN_EMAIL;
    const adminPass = process.env.E2E_ADMIN_PASSWORD;
    test.skip(
      !emailA || !passA || !emailB || !passB || !adminEmail || !adminPass,
      'Live E2E credentials not configured.'
    );

    const tag = Date.now().toString().slice(-5);
    const lostRetryTitle = `Retry Bottle ${tag}`;
    const lostAdminTitle = `Admin Approve Bottle ${tag}`;
    const lostRejectTitle = `Admin Reject Bottle ${tag}`;
    const foundTitle = `Matched Blue Bottle ${tag}`;

    // 1. Student A creates lost reports (retry, admin approve, admin reject)
    await page.goto('/auth');
    await page.getByLabel('Campus Email').fill(emailA!);
    await page.getByLabel('Password').fill(passA!);
    await page.locator('form').getByRole('button', { name: /^Sign in$/i }).click();
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 });

    for (const t of [lostRetryTitle, lostAdminTitle, lostRejectTitle]) {
      await page.goto('/report/lost');
      await page.getByLabel('Item Title').fill(t);
      await page.getByLabel('Category').selectOption('bottles');
      await page
        .getByLabel('Public Description')
        .fill('Navy blue insulated water bottle near Science Library');
      await page.getByLabel(/Item Photograph/i).setInputFiles(SAMPLE_LOST_IMG);
      await page.getByRole('button', { name: /^Next$/i }).click();
      await page.getByLabel('Campus Location').fill('Science Library');
      await page.getByRole('button', { name: /^Next$/i }).click();
      await page.locator('#clue-ans-0').fill('Apollo sticker');
      await page.locator('#clue-ans-1').fill('Paracord loop');
      await page.locator('#clue-ans-2').fill('Bottom rim dent');
      await page.getByRole('button', { name: /Submit Lost Report/i }).click();
      await expect(page.getByText(/Lost Report Analyzed & Saved/i)).toBeVisible({ timeout: 60_000 });
    }
    await page.getByRole('button', { name: /Sign out/i }).click();

    // 2. Student B reports matching found bottle
    await page.goto('/auth');
    await page.getByLabel('Campus Email').fill(emailB!);
    await page.getByLabel('Password').fill(passB!);
    await page.locator('form').getByRole('button', { name: /^Sign in$/i }).click();
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 });

    await page.goto('/report/found');
    await page.getByLabel('Item Title').fill(foundTitle);
    await page.getByLabel('Category').selectOption('bottles');
    await page
      .getByLabel('Public Description')
      .fill('Found navy blue insulated water bottle at Science Library');
    await page.getByLabel(/Item Photograph/i).setInputFiles(SAMPLE_FOUND_IMG);
    await page.getByRole('button', { name: /^Next$/i }).click();
    await page.getByLabel('Campus Location').fill('Science Library');
    await page.getByRole('button', { name: /^Next$/i }).click();
    await page.locator('#clue-ans-0').fill('Apollo sticker');
    await page.locator('#clue-ans-1').fill('Paracord loop');
    await page.locator('#clue-ans-2').fill('Bottom rim dent');
    await page.getByRole('button', { name: /Submit Found Report/i }).click();
    await expect(page.getByText(/Found Report Analyzed & Saved/i)).toBeVisible({ timeout: 60_000 });
    await page.getByRole('button', { name: /Sign out/i }).click();

    // 3. Student A claims lostRetryTitle: 0/3 fail -> Try Again -> 3/3 Approved
    await page.goto('/auth');
    await page.getByLabel('Campus Email').fill(emailA!);
    await page.getByLabel('Password').fill(passA!);
    await page.locator('form').getByRole('button', { name: /^Sign in$/i }).click();
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 });

    await page.goto('/matches');
    await page
      .locator('.recovr-card', { hasText: lostRetryTitle })
      .filter({ hasText: foundTitle })
      .getByRole('link', { name: /Inspect Match/i })
      .first()
      .click();
    await page.getByRole('button', { name: /Claim this item/i }).click();
    await expect(page).toHaveURL(/\/claims\//, { timeout: 25_000 });

    // Wrong 0/3 attempt
    await page.locator('#verify-q-0').fill('Wrong Sticker');
    await page.getByRole('button', { name: /Next Question/i }).click();
    await page.locator('#verify-q-1').fill('Wrong Strap');
    await page.getByRole('button', { name: /Next Question/i }).click();
    await page.locator('#verify-q-2').fill('Wrong Dent');
    await page.getByRole('button', { name: /Review Answers/i }).click();
    await page.getByRole('button', { name: /Submit for Server Check/i }).click();
    await expect(page.getByText(/Verification Unsuccessful \(0\/3\)/i)).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: /Try Again \(2 attempts left\)/i }).click();

    // Retry with 2/3 to test partial + or 3/3? Let's complete 3/3 here:
    await page.locator('#verify-q-0').fill('Apollo sticker');
    await page.getByRole('button', { name: /Next Question/i }).click();
    await page.locator('#verify-q-1').fill('Paracord loop');
    await page.getByRole('button', { name: /Next Question/i }).click();
    await page.locator('#verify-q-2').fill('Bottom rim dent');
    await page.getByRole('button', { name: /Review Answers/i }).click();
    await page.getByRole('button', { name: /Submit for Server Check/i }).click();
    await expect(page.getByText(/Ownership Approved \(3\/3 Verified\)/i)).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(emailB!)).toBeVisible();

    // 4. Student A claims lostAdminTitle and lostRejectTitle with 2/3 -> admin_review
    const adminApproveClaimIds: string[] = [];
    for (const targetLost of [lostAdminTitle, lostRejectTitle]) {
      await page.goto('/matches');
      await page
        .locator('.recovr-card', { hasText: targetLost })
        .filter({ hasText: foundTitle })
        .getByRole('link', { name: /Inspect Match/i })
        .first()
        .click();
      await page.getByRole('button', { name: /Claim this item/i }).click();
      await expect(page).toHaveURL(/\/claims\//, { timeout: 25_000 });
      adminApproveClaimIds.push(page.url().split('/').pop()!.slice(0, 8));

      await page.locator('#verify-q-0').fill('Apollo sticker');
      await page.getByRole('button', { name: /Next Question/i }).click();
      await page.locator('#verify-q-1').fill('Paracord loop');
      await page.getByRole('button', { name: /Next Question/i }).click();
      await page.locator('#verify-q-2').fill('Wrong scratch answer');
      await page.getByRole('button', { name: /Review Answers/i }).click();
      await page.getByRole('button', { name: /Submit for Server Check/i }).click();
      await expect(page.getByText(/Sent to Administrator Review \(2\/3\)/i)).toBeVisible({
        timeout: 20_000,
      });
    }
    const [approveIdShort, rejectIdShort] = adminApproveClaimIds;
    await page.getByRole('button', { name: /Sign out/i }).click();

    // 5. Admin logs in, approves one 2/3 claim and rejects the other 2/3 claim
    await page.goto('/auth');
    await page.getByLabel('Campus Email').fill(adminEmail!);
    await page.getByLabel('Password').fill(adminPass!);
    await page.locator('form').getByRole('button', { name: /^Sign in$/i }).click();
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 });

    await page.goto('/admin');
    const approveRow = page
      .locator('div.rounded-2xl', { hasText: `Claim ${approveIdShort}` })
      .filter({ hasText: 'admin_review' })
      .first();
    await expect(approveRow).toBeVisible({ timeout: 15_000 });
    await approveRow.getByRole('button', { name: /^Approve$/i }).click();
    await expect(
      page.locator('div.rounded-2xl', { hasText: `Claim ${approveIdShort}` }).filter({
        hasText: 'approved',
      })
    ).toBeVisible({ timeout: 15_000 });

    const rejectRow = page
      .locator('div.rounded-2xl', { hasText: `Claim ${rejectIdShort}` })
      .filter({ hasText: 'admin_review' })
      .first();
    await expect(rejectRow).toBeVisible({ timeout: 15_000 });
    await rejectRow.getByRole('button', { name: /^Reject$/i }).click();
    await expect(
      page.locator('div.rounded-2xl', { hasText: `Claim ${rejectIdShort}` })
    ).toBeHidden({ timeout: 15_000 });
  });
});
