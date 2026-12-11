import { randomBytes } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

// Test-only credentials for the local TURN server (tests/helpers/live-share-turn-server.js), made up
// fresh for each run. Set on process.env so the global setup and every worker agree on them.
process.env.LIVE_SHARE_TEST_TURN_USERNAME ||= `test-${randomBytes(4).toString('hex')}`;
process.env.LIVE_SHARE_TEST_TURN_CREDENTIAL ||= randomBytes(18).toString('base64url');

export default defineConfig({
  testDir: './tests/e2e',
  // A loopback-only TURN server for the Live Share specs' relayed-path tests.
  globalSetup: './tests/helpers/live-share-turn-server.js',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // CI retries a failed test to record a trace (see `trace: 'on-first-retry'`), but a test that only
  // passes on a retry still fails the run: retries give evidence, they never turn a flaky test green.
  retries: process.env.CI ? 2 : 0,
  failOnFlakyTests: true,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'html',
  use: {
    baseURL: 'http://localhost:3100',
    // The app formats numbers with the browser's default locale; the tests expect en-US output (e.g. "7,345").
    locale: 'en-US',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],

  // Web server to serve static files - needed for absolute paths like /js/...
  //
  // --no-etag is required for a full run. serve enables ETags by default, and serve-handler (6.1.6)
  // opens a file's read stream before comparing the ETag; on a match it answers 304 and never closes
  // that stream. Browsers revalidate cached scripts on every reload and second tab (about 8,200 times
  // per full run), so the server leaked one file descriptor per 304 and crashed with EMFILE near the
  // Windows limit of 8,192 open files; every later test then failed with ERR_CONNECTION_REFUSED.
  // Without ETags the handler always sends 200 and closes every file (measured: at most ~20 open).
  //
  // Port 3100 is the test server's own, never the dev server's 3000 (`npx serve .` in the README, which
  // keeps ETags on). Locally Playwright reuses whatever already listens on its port without checking its
  // flags, so sharing 3000 would let a running dev server take the place of this one and bring the leak back.
  //
  // The second server is the local Live Share signaling relay (relay/node-relay.mjs) on its own test
  // port, 8788, so Live Share tests never depend on the deployed Cloudflare relay or a dev relay on 8787.
  // Its /turn-credentials endpoint hands out the local TURN server's test credentials (DEV_TURN_*). It is
  // always started fresh, never reused, so it can't be a relay started without those credentials.
  webServer: [
    {
      command: 'npx serve -l 3100 --no-etag',
      url: 'http://localhost:3100',
      reuseExistingServer: !process.env.CI,
      timeout: 120000,
    },
    {
      command: 'node relay/node-relay.mjs --port 8788',
      url: 'http://localhost:8788/health',
      reuseExistingServer: false,
      timeout: 30000,
      env: {
        DEV_TURN_URLS: 'turn:127.0.0.1:3479?transport=udp',
        DEV_TURN_USERNAME: process.env.LIVE_SHARE_TEST_TURN_USERNAME,
        DEV_TURN_CREDENTIAL: process.env.LIVE_SHARE_TEST_TURN_CREDENTIAL,
        // Every test page fetches TURN credentials from the same loopback address, so the per-client
        // limit (relay/turn-credentials.mjs TURN_REQUEST_LIMIT, 60 a minute) would be shared by every
        // parallel test. The limit itself is covered by the relay's unit and integration tests.
        LIVE_SHARE_TURN_REQUESTS_PER_MINUTE: '100000',
      },
    },
  ],
});
