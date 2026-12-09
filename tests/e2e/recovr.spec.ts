import { expect, test } from '@playwright/test';
import path from 'node:path';

const SAMPLE_LOST_IMG = path.resolve('tests/fixtures/sample-lost-bottle.png');
const SAMPLE_FOUND_IMG = path.resolve('tests/fixtures/sample-found-bottle.png');

test.describe('Recovr UI & End-to-End Flow', () => {
  test('renders Landing hero, 3D cube, trust points, 360px layout, and Explore DEMO separation', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/');
    await expect(page).toHaveTitle(/Recovr — The Lost & Found Detective/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('detective');
    await expect(page.getByRole('link', { name: /Report lost item/i })).toBeVisible();
    await expect(page.getByRole('link', { name: /Explore found items/i })).toBeVisible();
    await expect(page.getByText('AI-powered matching')).toBeVisible();
    await expect(page.getByText('Secure verification')).toBeVisible();
    await expect(page.getByText('Campus wide')).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    expect(overflow).toBe(false);

    await page.keyboard.press('Tab');
    const focusedTag = await page.evaluate(() => document.activeElement?.tagName);
    expect(focusedTag).toBeTruthy();

    await page.goto('/explore');
    await page.getByRole('button', { name: /DEMO DATA/i }).click();
    await expect(page.getByText(/DEMO DATA: Silver AirPods Pro Case/i)).toBeVisible({
      timeout: 15_000,
    });
  });

  test('full Student A -> Student B -> Match -> Verification -> Returned demonstration', async ({
    page,
  }) => {
    const emailA = process.env.E2E_STUDENT_A_EMAIL;
    const passA = process.env.E2E_STUDENT_A_PASSWORD;
    const emailB = process.env.E2E_STUDENT_B_EMAIL;
    const passB = process.env.E2E_STUDENT_B_PASSWORD;

    test.skip(!emailA || !passA || !emailB || !passB, 'Live Supabase E2E credentials not configured.');

    const uniqueTag = Date.now().toString().slice(-5);
    const lostTitle = `Navy Hydro Flask ${uniqueTag}`;
    const foundTitle = `Blue Insulated Bottle ${uniqueTag}`;

    // 1. Student A logs in and reports a lost item with a photograph
    await page.goto('/auth');
    await page.getByLabel('Campus Email').fill(emailA!);
    await page.getByLabel('Password').fill(passA!);
    await page.locator('form').getByRole('button', { name: /^Sign in$/i }).click();
    await expect(page).toHaveURL(/\/dashboard/);

    await page.goto('/report/lost');
    await page.getByLabel('Item Title').fill(lostTitle);
    await page.getByLabel('Category').selectOption('bottles');
    await page
      .getByLabel('Public Description')
      .fill('Navy blue insulated water bottle left near Science Library desk');
    await page.getByLabel(/Item Photograph/i).setInputFiles(SAMPLE_LOST_IMG);
    await page.getByRole('button', { name: /^Next$/i }).click();

    await page.getByLabel('Campus Location').fill('Science Library 2nd Floor');
    await page.getByRole('button', { name: /^Next$/i }).click();

    await page.locator('#clue-ans-0').fill('NASA Apollo rocket sticker');
    await page.locator('#clue-ans-1').fill('Black paracord loop strap');
    await page.locator('#clue-ans-2').fill('Small dent near bottom rim');
    await page.getByRole('button', { name: /Submit Lost Report/i }).click();

    await expect(page.getByText(/Lost Report Analyzed & Saved/i)).toBeVisible({ timeout: 90_000 });
    await page.getByRole('button', { name: /Sign out/i }).click();

    // 2. Student B logs in and reports a found item with a photograph
    await page.goto('/auth');
    await page.getByLabel('Campus Email').fill(emailB!);
    await page.getByLabel('Password').fill(passB!);
    await page.locator('form').getByRole('button', { name: /^Sign in$/i }).click();
    await expect(page).toHaveURL(/\/dashboard/);

    await page.goto('/report/found');
    await page.getByLabel('Item Title').fill(foundTitle);
    await page.getByLabel('Category').selectOption('bottles');
    await page
      .getByLabel('Public Description')
      .fill('Found a navy blue insulated bottle at Science Library 2nd Floor desk');
    await page.getByLabel(/Item Photograph/i).setInputFiles(SAMPLE_FOUND_IMG);
    await page.getByRole('button', { name: /^Next$/i }).click();

    await page.getByLabel('Campus Location').fill('Science Library 2nd Floor');
    await page.getByRole('button', { name: /^Next$/i }).click();

    await page.locator('#clue-ans-0').fill('NASA Apollo rocket sticker');
    await page.locator('#clue-ans-1').fill('Black paracord loop strap');
    await page.locator('#clue-ans-2').fill('Small dent near bottom rim');
    await page.getByRole('button', { name: /Submit Found Report/i }).click();

    await expect(page.getByText(/Found Report Analyzed & Saved/i)).toBeVisible({ timeout: 90_000 });
    await expect(page.getByText(/Potential Matches Found: [1-9]/i)).toBeVisible();
    await page.getByRole('button', { name: /Sign out/i }).click();

    // 3. Student A logs back in, opens the match, claims it, verifies 3/3, and marks returned
    await page.goto('/auth');
    await page.getByLabel('Campus Email').fill(emailA!);
    await page.getByLabel('Password').fill(passA!);
    await page.locator('form').getByRole('button', { name: /^Sign in$/i }).click();
    await expect(page).toHaveURL(/\/dashboard/);

    await page.goto('/matches');
    await page
      .locator('.recovr-card', { hasText: lostTitle })
      .filter({ hasText: foundTitle })
      .getByRole('link', { name: /Inspect Match/i })
      .first()
      .click();
    await expect(page).toHaveURL(/\/matches\//);
    await expect(page.getByRole('heading', { name: /Match Analysis/i })).toBeVisible();

    await page.getByRole('button', { name: /Claim this item/i }).click();
    await expect(page).toHaveURL(/\/claims\//, { timeout: 25_000 });

    // One question per screen
    await page.locator('#verify-q-0').fill('NASA Apollo rocket sticker');
    await page.getByRole('button', { name: /Next Question/i }).click();
    await page.locator('#verify-q-1').fill('Black paracord loop strap');
    await page.getByRole('button', { name: /Next Question/i }).click();
    await page.locator('#verify-q-2').fill('Small dent near bottom rim');
    await page.getByRole('button', { name: /Review Answers/i }).click();
    await page.getByRole('button', { name: /Submit for Server Check/i }).click();

    await expect(page.getByText(/Ownership Approved \(3\/3 Verified\)/i)).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(/Unlocked Handoff Contact Details/i)).toBeVisible();

    await page.getByRole('button', { name: /Mark Successfully Returned/i }).click();
    await expect(page.getByText(/Item Successfully Returned/i)).toBeVisible({ timeout: 20_000 });

    // Verify Dashboard shows Agent Activity Log & Notifications for Student A
    await page.goto('/dashboard');
    await expect(page.getByText(/Agent Activity Log/i)).toBeVisible();
    await expect(page.getByText(/Recent Notifications/i)).toBeVisible();
    await page.getByRole('button', { name: /Sign out/i }).click();

    // 4. Admin verifies audit log and claims queue
    const adminEmail = process.env.E2E_ADMIN_EMAIL;
    const adminPass = process.env.E2E_ADMIN_PASSWORD;
    if (adminEmail && adminPass) {
      await page.goto('/auth');
      await page.getByLabel('Campus Email').fill(adminEmail);
      await page.getByLabel('Password').fill(adminPass);
      await page.locator('form').getByRole('button', { name: /^Sign in$/i }).click();
      await expect(page).toHaveURL(/\/dashboard/);
      await page.goto('/admin');
      await expect(page.getByRole('heading', { name: /Coordinator Admin Console/i })).toBeVisible();
      await expect(page.getByText(/Audit Log/i)).toBeVisible();
    }
  });
});
