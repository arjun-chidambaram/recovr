import { expect, test } from '@playwright/test';
import path from 'node:path';

const SAMPLE_LOST_IMG = path.resolve('tests/fixtures/sample-lost-bottle.png');

test.describe('Email Verification & Gemini 503 Resilience Flows', () => {
  test('signup sends /auth/callback redirect, shows pending verification box, and handles resend', async ({
    page,
  }) => {
    let capturedRedirectTo: string | null = null;
    await page.route('**/auth/v1/signup**', async (route) => {
      capturedRedirectTo = new URL(route.request().url()).searchParams.get('redirect_to');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: '00000000-0000-0000-0000-000000000999',
          email: 'newstudent@campus.edu',
          confirmation_sent_at: new Date().toISOString(),
        }),
      });
    });

    await page.route('**/auth/v1/resend**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({}),
      });
    });

    await page.goto('/auth');
    await page.getByRole('button', { name: 'Register', exact: true }).click();
    await page.locator('#auth-name').fill('New Student');
    await page.locator('#auth-email').fill('newstudent@campus.edu');
    await page.locator('#auth-password').fill('CampusPass123!');
    await page.getByRole('button', { name: /Create Student Account/i }).click();

    await expect(
      page.getByText(/Confirmation email sent to newstudent@campus\.edu/i)
    ).toBeVisible();
    await expect(
      page.getByText(/Pending verification for newstudent@campus\.edu/i)
    ).toBeVisible();
    expect(capturedRedirectTo).toContain('/auth/callback');

    await page.getByRole('button', { name: /Resend verification email/i }).click();
    await expect(
      page.getByText(/Confirmation email request sent to newstudent@campus\.edu/i)
    ).toBeVisible();

    await page.getByRole('button', { name: /Back to Sign in/i }).click();
    await expect(page.getByRole('button', { name: /^Sign in$/i }).last()).toBeVisible();
  });

  test('auth callback handles expired links, missing tokens, and PKCE verification redirect cleanly', async ({
    page,
  }) => {
    // 1. Expired link error fragment
    await page.goto(
      '/auth/callback#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired'
    );
    await expect(page.getByRole('heading', { name: /Verification Link Expired/i })).toBeVisible();
    await expect(page.getByRole('link', { name: /Back to Sign in/i })).toBeVisible();

    await page.route('**/auth/v1/resend**', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });
    await page.locator('#callback-resend-email').fill('expired@campus.edu');
    await page.getByRole('button', { name: /Resend verification email/i }).click();
    await expect(page.getByText(/Confirmation email request sent to expired@campus\.edu/i)).toBeVisible();

    // 2. Missing token / code
    await page.goto('/auth/callback');
    await expect(
      page.getByRole('heading', { name: /Missing Verification Link Details/i })
    ).toBeVisible();

    // 3. Cross-browser OTP confirmation (?token_hash=...&type=signup) -> verified -> /dashboard?verified=1
    const fakeJwtHeader = Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url');
    const fakeJwtPayload = Buffer.from(
      JSON.stringify({
        sub: '00000000-0000-0000-0000-000000000777',
        email: 'verified@campus.edu',
        role: 'authenticated',
        exp: Math.floor(Date.now() / 1000) + 3600,
      })
    ).toString('base64url');
    const fakeJwt = `${fakeJwtHeader}.${fakeJwtPayload}.mock-sig`;

    await page.route('**/auth/v1/verify**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          access_token: fakeJwt,
          token_type: 'bearer',
          expires_in: 3600,
          refresh_token: 'mock-refresh',
          user: {
            id: '00000000-0000-0000-0000-000000000777',
            email: 'verified@campus.edu',
            user_metadata: { full_name: 'Verified Student' },
          },
        }),
      });
    });
    await page.route('**/auth/v1/user**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: '00000000-0000-0000-0000-000000000777',
          email: 'verified@campus.edu',
          user_metadata: { full_name: 'Verified Student' },
        }),
      });
    });
    await page.route('**/rest/v1/**', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    });

    await page.goto('/auth/callback?token_hash=valid-otp-hash-123&type=signup');
    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await expect(
      page.getByText(/Email confirmed! Your Recovr student account is verified and signed in\./i)
    ).toBeVisible();
  });

  test('Report Lost saves report cleanly on Gemini 503 and recovers on Retry AI Analysis', async ({
    page,
  }) => {
    const emailA = process.env.E2E_STUDENT_A_EMAIL;
    const passA = process.env.E2E_STUDENT_A_PASSWORD;
    test.skip(!emailA || !passA, 'E2E_STUDENT_A credentials required for live submission resilience test.');

    await page.goto('/auth');
    await page.locator('#auth-email').fill(emailA!);
    await page.locator('#auth-password').fill(passA!);
    await page.getByRole('button', { name: 'Sign in', exact: true }).last().click();
    await page.waitForURL(/\/dashboard/, { timeout: 20_000 });

    let createdLostId: string | null = null;
    let capturedAuthHeader: string | null = null;
    let capturedApikeyHeader: string | null = null;
    let restUrlBase: string | null = null;

    page.on('response', async (resp) => {
      const req = resp.request();
      if (req.method() === 'POST' && resp.url().includes('/rest/v1/lost_items') && resp.ok()) {
        const u = new URL(resp.url());
        restUrlBase = `${u.origin}/rest/v1/lost_items`;
        capturedAuthHeader = req.headers()['authorization'] ?? null;
        capturedApikeyHeader = req.headers()['apikey'] ?? null;
        const json = (await resp.json().catch(() => null)) as { id?: string } | Array<{ id?: string }> | null;
        if (Array.isArray(json) && json[0]?.id) createdLostId = json[0].id;
        else if (json && !Array.isArray(json) && json.id) createdLostId = json.id;
      }
    });

    let callCount = 0;
    await page.route('**/functions/v1/process-report', async (route) => {
      callCount += 1;
      if (callCount === 1) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            aiPending: true,
            aiErrorCode: 'GEMINI_503',
            aiError: 'gemini-4-hydrogen is currently experiencing high demand (HTTP 503). Next step: Click Retry AI Analysis.',
            aiNextStep: 'Your report is saved. Click Retry AI Analysis below or from your Dashboard.',
            vision: null,
            matches: [],
            steps: ['Report saved safely without AI attributes (AI analysis pending).'],
          }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          aiPending: false,
          vision: {
            imageSha256: 'e2e-sha-mock',
            modelName: 'gemini-3.5-flash-lite',
            cached: false,
            analysis: {
              category: 'bottles',
              colour: 'cobalt blue',
              shape: 'cylindrical',
              brand: null,
              distinguishing_features: ['stainless steel rim'],
              confidence: 0.91,
              needs_clearer_photo: false,
            },
          },
          matches: [],
          steps: [
            'Vision Detective analyzed image via gemini-3.5-flash-lite',
            'Matching Detective evaluated 0 candidates, found 0 matches (>=50)',
          ],
        }),
      });
    });

    try {
      await page.goto('/report/lost');
      await page.locator('#item-title').fill(`Resilience Probe Bottle ${Date.now().toString().slice(-4)}`);
      await page.locator('#item-category').selectOption('bottles');
      await page.locator('#item-description').fill('Blue insulated bottle resilience check.');
      await page.locator('#item-photo').setInputFiles(SAMPLE_LOST_IMG);
      await expect(page.getByText(/Compressed to/i)).toBeVisible({ timeout: 10_000 });
      await page.getByRole('button', { name: /Next/i }).click();

      await page.locator('#item-location').fill('Science Library Desk');
      await page.getByRole('button', { name: /Next/i }).click();

      await page.locator('#clue-ans-0').fill('Apollo sticker');
      await page.locator('#clue-ans-1').fill('Black strap');
      await page.locator('#clue-ans-2').fill('Small rim dent');
      await page.getByRole('button', { name: /Submit Lost Report/i }).click();

      await expect(
        page.getByRole('heading', { name: /Lost Report Saved \(AI Analysis Pending\)/i })
      ).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText(/No visual attributes have been fabricated/i)).toBeVisible();

      const retryBtn = page.getByRole('button', { name: /Retry AI Analysis/i });
      await expect(retryBtn).toBeVisible();
      await retryBtn.click();

      await expect(
        page.getByRole('heading', { name: /Lost Report Analyzed & Saved/i })
      ).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText('gemini-3.5-flash-lite', { exact: true })).toBeVisible();
      expect(callCount).toBe(2);
    } finally {
      if (createdLostId && restUrlBase && capturedAuthHeader && capturedApikeyHeader) {
        await page.request.delete(`${restUrlBase}?id=eq.${createdLostId}`, {
          headers: {
            Authorization: capturedAuthHeader,
            apikey: capturedApikeyHeader,
          },
        });
      }
    }
  });

  test('Forgot password flow and client-side invalid/oversized image validation work cleanly', async ({
    page,
  }) => {
    await page.route('**/auth/v1/recover**', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    await page.goto('/auth');
    await page.getByRole('button', { name: /Forgot password\?/i }).click();
    await page.locator('#auth-email').fill('student@campus.edu');
    await page.getByRole('button', { name: /Send Password Reset Email/i }).click();
    await expect(
      page.getByText(/Password reset email requested for student@campus\.edu/i)
    ).toBeVisible();

    // Recovery callback renders password update form
    const fakeJwtHeader = Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url');
    const fakeJwtPayload = Buffer.from(
      JSON.stringify({
        sub: '00000000-0000-0000-0000-000000000777',
        email: 'verified@campus.edu',
        role: 'authenticated',
        exp: Math.floor(Date.now() / 1000) + 3600,
      })
    ).toString('base64url');
    const fakeJwt = `${fakeJwtHeader}.${fakeJwtPayload}.mock-sig`;

    await page.route('**/auth/v1/verify**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          access_token: fakeJwt,
          token_type: 'bearer',
          expires_in: 3600,
          refresh_token: 'mock-refresh',
          user: {
            id: '00000000-0000-0000-0000-000000000777',
            email: 'verified@campus.edu',
            user_metadata: { full_name: 'Verified Student' },
          },
        }),
      });
    });
    await page.route('**/auth/v1/user**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: '00000000-0000-0000-0000-000000000777',
          email: 'verified@campus.edu',
          user_metadata: { full_name: 'Verified Student' },
        }),
      });
    });
    await page.route('**/rest/v1/**', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    });

    await page.goto('/auth/callback?token_hash=rec-hash-123&type=recovery');
    await expect(page.getByRole('heading', { name: /Set New Password/i })).toBeVisible();
    await page.locator('#recovery-new-password').fill('UpdatedPass2026!');
    await page.locator('#recovery-confirm-password').fill('UpdatedPass2026!');
    await page.getByRole('button', { name: /Update Password/i }).click();
    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });

    // Invalid and oversized image check on /report/lost
    await page.goto('/report/lost');
    await page.locator('#item-photo').setInputFiles({
      name: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('not an image'),
    });
    await expect(page.getByText(/Unsupported file type/i)).toBeVisible();

    await page.locator('#item-photo').setInputFiles({
      name: 'huge.png',
      mimeType: 'image/png',
      buffer: Buffer.alloc(5 * 1024 * 1024 + 128, 0),
    });
    await expect(page.getByText(/exceeds the 5 MB/i)).toBeVisible();
  });

  test('Explore server-side pagination counter, category filter, and search work cleanly', async ({
    page,
  }) => {
    await page.goto('/explore');
    await page.getByRole('button', { name: /DEMO DATA/i }).click();
    await expect(page.getByText(/Showing 1–\d+ of \d+ matching found reports/i)).toBeVisible({
      timeout: 15_000,
    });
    await page.locator('#explore-category').selectOption('electronics');
    await expect(page.getByText(/DEMO DATA: Silver AirPods Pro Case/i)).toBeVisible({
      timeout: 15_000,
    });
    await page.locator('#explore-search').fill('nonexistent-xyz-999');
    await expect(page.getByRole('button', { name: /Clear filters/i })).toBeVisible({
      timeout: 10_000,
    });
    await page.getByRole('button', { name: /Clear filters/i }).click();
    await expect(page.getByText(/Showing 1–\d+ of \d+ matching found reports/i)).toBeVisible({
      timeout: 15_000,
    });
  });

  test('ReportWizard automatically moves focus to Step 2 heading after advancing from Step 1', async ({
    page,
  }) => {
    const emailA = process.env.E2E_STUDENT_A_EMAIL;
    const passA = process.env.E2E_STUDENT_A_PASSWORD;
    test.skip(!emailA || !passA, 'E2E_STUDENT_A credentials required for step-focus check.');

    await page.goto('/auth');
    await page.locator('#auth-email').fill(emailA!);
    await page.locator('#auth-password').fill(passA!);
    await page.getByRole('button', { name: 'Sign in', exact: true }).last().click();
    await page.waitForURL(/\/dashboard/, { timeout: 20_000 });

    await page.goto('/report/lost');
    await page.locator('#item-title').fill('Focus Check Item');
    await page.locator('#item-description').fill('Focus accessibility check');
    await page.locator('#item-photo').setInputFiles(SAMPLE_LOST_IMG);
    await expect(page.getByText(/Compressed to/i)).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: /Next/i }).click();

    await expect(page.getByRole('heading', { name: /Step 2: Campus location/i })).toBeFocused();
  });
});
