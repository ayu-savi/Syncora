import { test, expect } from '@playwright/test';

const OWNER_EMAIL = 'syncora.test.owner@example.com';
const MEMBER_EMAIL = 'syncora.test.member@example.com';
const OUTSIDER_EMAIL = 'syncora.test.outsider@example.com';
const TEST_PASSWORD = process.env.SYNCORA_TEST_PASSWORD || 'DevTestingPassword2026!';

const TEST_WORKSPACE_NAME = `[E2E] Automated Smoke Workspace`;

test.describe('Syncora Real-Browser Smoke Suite', () => {
  let createdWorkspaceId = null;

  test('full multi-user workflow across isolated contexts with meeting UI, live room, presence, and authorization', async ({ browser }) => {
    const consoleErrors = [];
    const trackErrors = (page, contextLabel) => {
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          const text = msg.text();
          // Filter out benign browser network errors (favicon, expected 401 unauthenticated check, expected 404 access denial)
          if (!text.includes('favicon.ico') && !text.includes('404') && !text.includes('401')) {
            consoleErrors.push(`[${contextLabel}] ${text}`);
          }
        }
      });
    };

    // =========================================================================
    // CONTEXT 1: PRIMARY TEST USER (OWNER)
    // =========================================================================
    const ownerContext = await browser.newContext({ permissions: ['camera', 'microphone'] });
    const ownerPage = await ownerContext.newPage();
    trackErrors(ownerPage, 'Owner');

    // 1. Confirm login page loads
    await ownerPage.goto('/login');
    await expect(ownerPage).toHaveTitle(/Syncora/i);
    await expect(ownerPage.locator('h1.auth-title')).toHaveText('Good to see you.');
    await expect(ownerPage.locator('input#login-email')).toBeVisible();
    await expect(ownerPage.locator('input#login-password')).toBeVisible();
    await ownerPage.screenshot({ path: 'test-results/01-login-page.png' });

    // 2. Log in as primary test user
    await ownerPage.fill('input#login-email', OWNER_EMAIL);
    await ownerPage.fill('input#login-password', TEST_PASSWORD);
    await ownerPage.click('button[type="submit"]');

    // 3. Verify dashboard renders and session persists
    await ownerPage.waitForURL('**/dashboard');
    await expect(ownerPage.locator('h1')).toContainText('Make space');
    await expect(ownerPage.locator('.sidebar-profile__copy')).toContainText(OWNER_EMAIL);
    await ownerPage.screenshot({ path: 'test-results/02-owner-dashboard.png' });

    // Verify session persistence on page reload
    await ownerPage.reload();
    await ownerPage.waitForURL('**/dashboard');
    await expect(ownerPage.locator('h1')).toContainText('Make space');

    // 4. Open workspace list and enter or create dedicated test workspace
    await ownerPage.click('a.workspace-switcher');
    await ownerPage.waitForURL('**/workspaces');
    await expect(ownerPage.locator('h1')).toContainText('Workspaces');

    const existingWsLink = ownerPage.locator(`a:has-text("${TEST_WORKSPACE_NAME}")`);
    if (await existingWsLink.count() === 0) {
      await ownerPage.click('button.workspace-action:has-text("Create workspace")');
      await ownerPage.fill('input#workspace-name', TEST_WORKSPACE_NAME);
      await ownerPage.fill('textarea#workspace-description', 'Temporary automated test workspace for Playwright smoke test');
      await ownerPage.click('button[type="submit"]:has-text("Create workspace")');
    } else {
      await existingWsLink.first().click();
    }

    // Wait for workspace detail page
    await ownerPage.waitForURL(/\/workspaces\/[a-f0-9]{24}/);
    const urlParts = ownerPage.url().split('/');
    createdWorkspaceId = urlParts[urlParts.indexOf('workspaces') + 1].split('?')[0];
    expect(createdWorkspaceId).toBeTruthy();

    // 5. Open the Meetings page / tab
    await ownerPage.click('button[role="tab"]:has-text("Meetings")');
    await expect(ownerPage.getByRole('heading', { name: 'Meetings', exact: true })).toBeVisible();
    await ownerPage.screenshot({ path: 'test-results/03-meetings-view.png' });

    // 6. Verify existing meeting list toolbar, filters, and action buttons render without errors
    await expect(ownerPage.locator('[data-testid="schedule-meeting-btn"]')).toBeVisible();
    await expect(ownerPage.locator('[data-testid="start-instant-meeting-btn"]')).toBeVisible();
    await expect(ownerPage.locator('[data-testid="filter-upcoming"]')).toBeVisible();
    await expect(ownerPage.locator('[data-testid="filter-live"]')).toBeVisible();
    await expect(ownerPage.locator('[data-testid="filter-past"]')).toBeVisible();
    await expect(ownerPage.locator('[data-testid="filter-all"]')).toBeVisible();

    // Test filter tab clicks
    await ownerPage.click('[data-testid="filter-live"]');
    await expect(ownerPage.locator('[data-testid="filter-live"]')).toHaveAttribute('aria-selected', 'true');
    await ownerPage.click('[data-testid="filter-past"]');
    await expect(ownerPage.locator('[data-testid="filter-past"]')).toHaveAttribute('aria-selected', 'true');
    await ownerPage.click('[data-testid="filter-all"]');
    await expect(ownerPage.locator('[data-testid="filter-all"]')).toHaveAttribute('aria-selected', 'true');
    await ownerPage.click('[data-testid="filter-upcoming"]');
    await expect(ownerPage.locator('[data-testid="filter-upcoming"]')).toHaveAttribute('aria-selected', 'true');

    // 7. Add member test user to this workspace (via Members tab)
    await ownerPage.click('button[role="tab"]:has-text("Members")');
    await expect(ownerPage.getByRole('heading', { name: 'Team members', exact: true })).toBeVisible();

    const memberRow = ownerPage.locator(`text=${MEMBER_EMAIL}`);
    if (await memberRow.count() === 0) {
      await ownerPage.click('button.workspace-action:has-text("Add member")');
      await ownerPage.fill('input#member-email', MEMBER_EMAIL);
      await ownerPage.selectOption('select#member-role', 'member');
      await ownerPage.click('button[type="submit"]:has-text("Add member")');
      await expect(ownerPage.locator(`text=${MEMBER_EMAIL}`)).toBeVisible();
    }

    // 8. Return to Meetings tab and start an instant meeting as Owner
    await ownerPage.click('button[role="tab"]:has-text("Meetings")');
    await expect(ownerPage.getByRole('heading', { name: 'Meetings', exact: true })).toBeVisible();

    await ownerPage.click('[data-testid="start-instant-meeting-btn"]');
    await expect(ownerPage.locator('[data-testid^="join-meeting-btn-"]').first()).toBeVisible({ timeout: 10000 });
    const joinBtn = ownerPage.locator('[data-testid^="join-meeting-btn-"]').first();
    const href = await joinBtn.getAttribute('href');
    const createdMeetingId = href.split('/').pop();
    expect(createdMeetingId).toBeTruthy();

    // 9. Owner enters the meeting room
    await joinBtn.click();
    await ownerPage.waitForURL(new RegExp(`/meetings/${createdMeetingId}`));
    await expect(ownerPage.locator('[data-testid="meeting-room-live-layout"]')).toBeVisible();
    await expect(ownerPage.locator('[data-testid="meeting-room-live-pill"]')).toContainText('Live');
    await expect(ownerPage.locator('[data-testid="meeting-room-title"]')).toContainText('Instant Meeting');
    await expect(ownerPage.locator('[data-testid="participant-grid"]')).toBeVisible();
    await expect(ownerPage.locator('[data-testid^="participant-tile-"]').first()).toBeVisible();
    await expect(ownerPage.locator('[data-testid="end-meeting-btn"]')).toBeVisible();

    // Verify local video preview and media controls in Owner view (Phase 5.2C)
    await expect(ownerPage.locator('[data-testid="local-video-preview"]')).toBeVisible({ timeout: 10000 });
    await expect(ownerPage.locator('[data-testid="meeting-media-controls"]')).toBeVisible();
    await expect(ownerPage.locator('[data-testid="local-mic-badge"]')).toContainText('Mic: On');
    await expect(ownerPage.locator('[data-testid="local-cam-badge"]')).toContainText('Camera: On');

    // Test mute mic toggle
    await ownerPage.click('[data-testid="toggle-mic-btn"]');
    await expect(ownerPage.locator('[data-testid="local-mic-badge"]')).toContainText('Mic: Muted');
    await ownerPage.click('[data-testid="toggle-mic-btn"]');
    await expect(ownerPage.locator('[data-testid="local-mic-badge"]')).toContainText('Mic: On');

    // Test camera toggle
    await ownerPage.click('[data-testid="toggle-camera-btn"]');
    await expect(ownerPage.locator('[data-testid="local-cam-badge"]')).toContainText('Camera: Off');
    await ownerPage.click('[data-testid="toggle-camera-btn"]');
    await expect(ownerPage.locator('[data-testid="local-cam-badge"]')).toContainText('Camera: On');
    await expect(ownerPage.locator('[data-testid="local-video-preview"]')).toBeVisible({ timeout: 10000 });

    await ownerPage.screenshot({ path: 'test-results/03b-owner-in-meeting-room.png' });

    // =========================================================================
    // CONTEXT 2: SECOND TEST USER (MEMBER) - ISOLATED BROWSER CONTEXT
    // =========================================================================
    const memberContext = await browser.newContext({ permissions: ['camera', 'microphone'] });
    const memberPage = await memberContext.newPage();
    trackErrors(memberPage, 'Member');

    // Log in as member
    await memberPage.goto('/login');
    await memberPage.fill('input#login-email', MEMBER_EMAIL);
    await memberPage.fill('input#login-password', TEST_PASSWORD);
    await memberPage.click('button[type="submit"]');

    // Verify member dashboard
    await memberPage.waitForURL('**/dashboard');
    await expect(memberPage.locator('.sidebar-profile__copy')).toContainText(MEMBER_EMAIL);

    // Navigate to the test workspace
    await memberPage.goto(`/workspaces/${createdWorkspaceId}`);
    await expect(memberPage.locator(`h1:has-text("${TEST_WORKSPACE_NAME}")`)).toBeVisible();

    // Verify member can open meetings and filter live
    await memberPage.click('button[role="tab"]:has-text("Meetings")');
    await expect(memberPage.getByRole('heading', { name: 'Meetings', exact: true })).toBeVisible();
    await memberPage.click('[data-testid="filter-live"]');
    await expect(memberPage.locator(`[data-testid="join-meeting-btn-${createdMeetingId}"]`)).toBeVisible();

    // Member joins the meeting room
    await memberPage.click(`[data-testid="join-meeting-btn-${createdMeetingId}"]`);
    await memberPage.waitForURL(new RegExp(`/meetings/${createdMeetingId}`));
    await expect(memberPage.locator('[data-testid="meeting-room-live-layout"]')).toBeVisible();
    await expect(memberPage.locator('[data-testid="meeting-room-live-pill"]')).toContainText('Live');

    // Verify local video preview in Member view (turn on camera if started in audio fallback)
    await expect(memberPage.locator('[data-testid="local-cam-badge"]')).toBeVisible({ timeout: 10000 });
    const camBadgeText = await memberPage.locator('[data-testid="local-cam-badge"]').innerText();
    if (camBadgeText.includes('Off')) {
      await memberPage.click('[data-testid="toggle-camera-btn"]');
    }
    await expect(memberPage.locator('[data-testid="local-video-preview"]')).toBeVisible({ timeout: 10000 });

    // Assert participant count in Member page is 2
    await expect(memberPage.locator('[data-testid^="participant-tile-"]')).toHaveCount(2, { timeout: 10000 });

    // Assert participant presence updated in Owner page as well via socket to 2
    await expect(ownerPage.locator('[data-testid^="participant-tile-"]')).toHaveCount(2, { timeout: 10000 });

    // Assert WebRTC signaling mesh indicator and peer signaling status in both contexts
    await expect(memberPage.locator('[data-testid="signaling-mesh-indicator"]')).toBeVisible({ timeout: 10000 });
    await expect(ownerPage.locator('[data-testid="signaling-mesh-indicator"]')).toBeVisible({ timeout: 10000 });
    await expect(memberPage.locator('[data-testid^="signaling-status-"]').first()).toBeVisible();
    await expect(ownerPage.locator('[data-testid^="signaling-status-"]').first()).toBeVisible();

    // Real WebRTC Audio & Video Verification (Phase 5.2C)
    // 1. Verify remote video element is attached and playing in both browser contexts
    await expect(memberPage.locator('[data-testid^="remote-video-"]').first()).toBeVisible({ timeout: 15000 });
    await expect(ownerPage.locator('[data-testid^="remote-video-"]').first()).toBeVisible({ timeout: 15000 });

    // 2. Verify actual RTCPeerConnection reached connected state in both contexts
    await expect(memberPage.locator('[data-testid^="webrtc-status-"]').first()).toHaveAttribute('data-connection-state', 'connected', { timeout: 15000 });
    await expect(ownerPage.locator('[data-testid^="webrtc-status-"]').first()).toHaveAttribute('data-connection-state', 'connected', { timeout: 15000 });

    // 3. Verify Screen Sharing (Phase 1): owner shares screen, member sees presenter stage, stop restores camera
    await expect(ownerPage.locator('[data-testid="toggle-screen-share-btn"]')).toBeEnabled();
    await ownerPage.click('[data-testid="toggle-screen-share-btn"]');

    await expect(ownerPage.locator('[data-testid="screen-share-stage"]')).toBeVisible({ timeout: 10000 });
    await expect(ownerPage.locator('[data-testid="screen-share-banner"]')).toContainText('You are sharing your screen');
    await expect(ownerPage.locator('[data-testid="local-screen-preview"]')).toBeVisible({ timeout: 10000 });

    await expect(memberPage.locator('[data-testid="screen-share-stage"]')).toBeVisible({ timeout: 10000 });
    await expect(memberPage.locator('[data-testid="screen-share-banner"]')).toContainText('is sharing their screen');
    await expect(memberPage.locator('[data-testid^="remote-screen-video-"]').first()).toBeVisible({ timeout: 10000 });

    // Stop sharing and verify stage closes cleanly on both peers and camera remains active
    await ownerPage.click('[data-testid="toggle-screen-share-btn"]');
    await expect(ownerPage.locator('[data-testid="screen-share-stage"]')).toHaveCount(0, { timeout: 10000 });
    await expect(memberPage.locator('[data-testid="screen-share-stage"]')).toHaveCount(0, { timeout: 10000 });
    await expect(ownerPage.locator('[data-testid="local-cam-badge"]')).toContainText('Camera: On');

    await memberPage.screenshot({ path: 'test-results/04b-member-in-meeting-room.png' });
    await ownerPage.screenshot({ path: 'test-results/04c-owner-webrtc-connected.png' });

    // Member leaves the meeting room
    await memberPage.click('[data-testid="leave-meeting-btn"]');
    await memberPage.waitForURL(new RegExp(`/workspaces/${createdWorkspaceId}/meetings`));
    await expect(memberPage.getByRole('heading', { name: 'Meetings', exact: true })).toBeVisible();

    // In Owner page, assert participant count drops back to 1 and remote video tile is cleaned up
    await expect(ownerPage.locator('[data-testid^="participant-tile-"]')).toHaveCount(1, { timeout: 10000 });
    await expect(ownerPage.locator('[data-testid^="remote-video-"]')).toHaveCount(0, { timeout: 10000 });
    await expect(ownerPage.locator('[data-testid="signaling-mesh-indicator"]')).toHaveCount(0, { timeout: 10000 });

    // Verify member does NOT have access to workspace Settings (owner/admin only)
    await expect(memberPage.locator('button[role="tab"]:has-text("Settings")')).toHaveCount(0);
    await memberPage.screenshot({ path: 'test-results/04-member-workspace.png' });

    // Log out member
    await memberPage.click('button.logout-button');
    await memberPage.waitForURL('**/login');
    await memberContext.close();

    // =========================================================================
    // CONTEXT 3: UNAUTHORIZED USER (OUTSIDER) - ISOLATED BROWSER CONTEXT
    // =========================================================================
    const outsiderContext = await browser.newContext({ permissions: ['camera', 'microphone'] });
    const outsiderPage = await outsiderContext.newPage();
    trackErrors(outsiderPage, 'Outsider');

    // Log in as outsider
    await outsiderPage.goto('/login');
    await outsiderPage.fill('input#login-email', OUTSIDER_EMAIL);
    await outsiderPage.fill('input#login-password', TEST_PASSWORD);
    await outsiderPage.click('button[type="submit"]');

    // Verify outsider dashboard
    await outsiderPage.waitForURL('**/dashboard');
    await expect(outsiderPage.locator('.sidebar-profile__copy')).toContainText(OUTSIDER_EMAIL);

    // Attempt direct navigation to the private meeting room
    await outsiderPage.goto(`/meetings/${createdMeetingId}`);
    await expect(outsiderPage.locator('[data-testid="meeting-room-error"]')).toBeVisible();
    await expect(outsiderPage.locator('text=This meeting could not be found or you do not have access to it.')).toBeVisible();
    await expect(outsiderPage.locator('[data-testid="back-to-workspaces-btn"]')).toBeVisible();
    await outsiderPage.screenshot({ path: 'test-results/05b-outsider-meeting-denied.png' });

    // Also attempt direct navigation to the private workspace
    await outsiderPage.goto(`/workspaces/${createdWorkspaceId}`);
    const accessDeniedMsg = outsiderPage.locator('text=This workspace could not be found or you do not have access to it.');
    await expect(accessDeniedMsg).toBeVisible();
    await expect(outsiderPage.locator('button[role="tab"]:has-text("Meetings")')).toHaveCount(0);
    await outsiderPage.screenshot({ path: 'test-results/05-outsider-access-denied.png' });

    // Log out outsider
    await outsiderPage.click('button.logout-button');
    await outsiderPage.waitForURL('**/login');
    await outsiderContext.close();

    // =========================================================================
    // OWNER RESUMES IN CONTEXT 1: ENDS LIVE MEETING & CLEANS UP WORKSPACE
    // =========================================================================
    // Owner ends the live meeting
    await ownerPage.click('[data-testid="end-meeting-btn"]');
    await expect(ownerPage.locator('[data-testid="end-meeting-modal"]')).toBeVisible();
    await ownerPage.click('[data-testid="confirm-end-meeting-btn"]');

    // Asserts ended state banner and return button
    await expect(ownerPage.locator('[data-testid="meeting-room-ended"]')).toBeVisible();
    await expect(ownerPage.getByRole('heading', { name: 'This meeting has ended' })).toBeVisible();
    await expect(ownerPage.locator('[data-testid="return-to-workspace-btn"]')).toBeVisible();
    await ownerPage.screenshot({ path: 'test-results/03c-owner-meeting-ended.png' });

    // Click return to workspace meetings
    await ownerPage.click('[data-testid="return-to-workspace-btn"]');
    await ownerPage.waitForURL(new RegExp(`/workspaces/${createdWorkspaceId}/meetings`));
    await expect(ownerPage.getByRole('heading', { name: 'Meetings', exact: true })).toBeVisible();

    // Clean up test workspace as owner
    await ownerPage.click('button[role="tab"]:has-text("Settings")');
    await ownerPage.click('button.workspace-btn-danger-outline:has-text("Delete this workspace")');
    await ownerPage.click('button.workspace-btn-danger-sm:has-text("Yes, delete workspace")');
    await ownerPage.waitForURL('**/workspaces');
    await expect(ownerPage.locator(`a:has-text("${TEST_WORKSPACE_NAME}")`)).toHaveCount(0);

    await ownerPage.click('button.logout-button');
    await ownerPage.waitForURL('**/login');
    await ownerContext.close();

    // Ensure zero critical console errors were recorded across all contexts
    expect(consoleErrors).toEqual([]);
  });

  test('Authentication UX flows: visibility toggling, validation, registration, duplicate rejection, and login', async ({ browser }) => {
    const authContext = await browser.newContext();
    const page = await authContext.newPage();

    // 1. Password visibility toggle on Registration
    await page.goto('/register');
    await expect(page.locator('h1.auth-title')).toHaveText('Make room for good work.');

    const passwordInput = page.locator('input#register-password');
    const confirmInput = page.locator('input#register-confirm-password');

    await passwordInput.fill('SecretPass123!');
    await expect(passwordInput).toHaveAttribute('type', 'password');

    // Click password toggle
    await page.click('[data-testid="toggle-password-visibility"]');
    await expect(passwordInput).toHaveAttribute('type', 'text');
    await expect(passwordInput).toHaveValue('SecretPass123!');

    // Verify confirm password remains masked (independent toggles)
    await confirmInput.fill('SecretPass123!');
    await expect(confirmInput).toHaveAttribute('type', 'password');

    // Toggle confirm password
    await page.click('[data-testid="toggle-confirm-password-visibility"]');
    await expect(confirmInput).toHaveAttribute('type', 'text');

    // Toggle password back to masked
    await page.click('[data-testid="toggle-password-visibility"]');
    await expect(passwordInput).toHaveAttribute('type', 'password');
    await expect(confirmInput).toHaveAttribute('type', 'text');

    // 2. Client-side validation: Missing fields
    await page.fill('input#register-name', '');
    await page.fill('input#register-email', '');
    await passwordInput.fill('');
    await confirmInput.fill('');
    await page.click('[data-testid="register-submit-btn"]');
    await expect(page.locator('[data-testid="auth-error-alert"]')).toHaveText('Please fill in all required fields.');

    // 3. Client-side validation: Invalid email
    await page.fill('input#register-name', 'E2E New User');
    await page.fill('input#register-email', 'invalid-email-format');
    await passwordInput.fill('ValidPassword123!');
    await confirmInput.fill('ValidPassword123!');
    await page.click('[data-testid="register-submit-btn"]');
    await expect(page.locator('[data-testid="auth-error-alert"]')).toHaveText('Please enter a valid email address.');
    await expect(page.locator('[data-testid="field-error-email"]')).toHaveText('Please enter a valid email address.');

    // 4. Client-side validation: Password mismatch
    const uniqueEmail = `e2e_user_${Date.now()}@example.com`;
    await page.fill('input#register-email', uniqueEmail);
    await confirmInput.fill('DifferentPassword456!');
    await page.click('[data-testid="register-submit-btn"]');
    await expect(page.locator('[data-testid="auth-error-alert"]')).toHaveText('Passwords do not match.');
    await expect(page.locator('[data-testid="field-error-confirm-password"]')).toHaveText('Passwords do not match.');

    // 5. Successful registration with new unique user
    await confirmInput.fill('ValidPassword123!');
    await page.click('[data-testid="register-submit-btn"]');

    // Verify redirected to dashboard and authenticated
    await page.waitForURL('**/dashboard');
    await expect(page.locator('h1')).toContainText('Make space');
    await expect(page.locator('.sidebar-profile__copy')).toContainText(uniqueEmail);

    // 6. Sign out to test immediate login with newly registered account
    await page.click('button.logout-button');
    await page.waitForURL('**/login');
    await expect(page.locator('h1.auth-title')).toHaveText('Good to see you.');

    // 7. Test password visibility toggle on Login page
    const loginPasswordInput = page.locator('input#login-password');
    await loginPasswordInput.fill('ValidPassword123!');
    await expect(loginPasswordInput).toHaveAttribute('type', 'password');

    await page.click('[data-testid="toggle-login-password-visibility"]');
    await expect(loginPasswordInput).toHaveAttribute('type', 'text');
    await expect(loginPasswordInput).toHaveValue('ValidPassword123!');

    await page.click('[data-testid="toggle-login-password-visibility"]');
    await expect(loginPasswordInput).toHaveAttribute('type', 'password');

    // 8. Test wrong password rejection on login
    await page.fill('input#login-email', uniqueEmail);
    await loginPasswordInput.fill('IncorrectPassword999!');
    await page.click('[data-testid="login-submit-btn"]');
    await expect(page.locator('[data-testid="login-error-alert"]')).toContainText('Email or password is incorrect');

    // 9. Successful immediate login with correct credentials
    await loginPasswordInput.fill('ValidPassword123!');
    await page.click('[data-testid="login-submit-btn"]');
    await page.waitForURL('**/dashboard');
    await expect(page.locator('h1')).toContainText('Make space');
    await expect(page.locator('.sidebar-profile__copy')).toContainText(uniqueEmail);

    // 10. Test duplicate signup rejection with duplicate account message and sign-in link
    await page.click('button.logout-button');
    await page.waitForURL('**/login');

    await page.goto('/register');
    await page.fill('input#register-name', 'Duplicate Tester');
    await page.fill('input#register-email', uniqueEmail);
    await page.fill('input#register-password', 'ValidPassword123!');
    await page.fill('input#register-confirm-password', 'ValidPassword123!');
    await page.click('[data-testid="register-submit-btn"]');

    await expect(page.locator('[data-testid="auth-error-alert"]')).toContainText(
      'An account with this email already exists. Please sign in instead.',
    );
    await expect(page.locator('[data-testid="field-error-email"]')).toContainText(
      'An account with this email already exists. Please sign in instead.',
    );
    await expect(page.locator('[data-testid="error-signin-link"]')).toBeVisible();

    // Click sign in link from error banner
    await page.click('[data-testid="error-signin-link"]');
    await page.waitForURL('**/login');
    await expect(page.locator('h1.auth-title')).toHaveText('Good to see you.');

    await authContext.close();
  });
});