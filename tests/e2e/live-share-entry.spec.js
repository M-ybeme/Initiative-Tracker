// Live Share 2.4.0: the Battle Map's "Live Share" button, the way a DM finds Live Share from the normal
// Battle Map (no development flag, no Live Share page open yet). It opens the existing Live Share page
// (live-share.html), the one that owns the session; it starts nothing by itself and passes no secret.
// The rest of Live Share (sessions, players, publication) is covered by the other live-share specs.
import { test, expect } from '@playwright/test';
import {
  HOST_PAGE,
  openSessionPage,
  importMap,
  makeMap,
  save,
  watchErrors,
  liveShareState,
} from '../helpers/battlemap-live-share.js';

const ALREADY_OPEN = 'Live Share is already open in another tab of this browser: switch to that tab.';

function recordWindowOpens() {
  const open = window.open.bind(window);
  window.__opens = 0;
  window.__lastOpen = null;
  window.open = (...args) => {
    const win = open(...args);
    window.__opens += 1;
    window.__lastOpen = win;
    return win;
  };
}

function countNewPages(context) {
  let n = 0;
  context.on('page', () => (n += 1));
  return () => n;
}

async function openNormalBattleMap(context, errors) {
  const bm = await context.newPage();
  watchErrors(bm, errors);
  await bm.goto(HOST_PAGE); // the test relay only: no ?liveshare=1 panel flag
  await bm.waitForFunction(() => window.BattleMapLiveShare);
  return bm;
}

test.describe('Live Share entry point on the Battle Map (2.4.0)', () => {
  test('a DM reaches Live Share from the normal Battle Map: the visible button opens the Live Share page in a new tab, starts nothing, and the Battle Map stays usable', async ({ browser }) => {
    const context = await browser.newContext();
    await context.addInitScript(recordWindowOpens);
    const errors = [];
    const bm = await openNormalBattleMap(context, errors);
    // No Live Share page is open and no development flag is set: the corner panel is absent, but the
    // button is there, labelled, as a real button.
    await expect(bm.locator('#bm-live-share')).toHaveCount(0);
    const button = bm.getByRole('button', { name: 'Live Share (opens in a new tab)' });
    await expect(button).toBeVisible();
    await expect(button).toHaveText('Live Share');
    const created = countNewPages(context);

    // Keyboard: focus it and press Enter.
    await button.focus();
    const [live] = await Promise.all([context.waitForEvent('page'), bm.keyboard.press('Enter')]);
    watchErrors(live, errors);
    await live.waitForURL(/\/live-share(\.html)?\?/);
    // The production Live Share page, not the development page; no room id or secret in the URL.
    const url = new URL(live.url());
    expect(url.pathname).toMatch(/^\/live-share(\.html)?$/);
    expect(url.hash).toBe('');
    expect([...url.searchParams.keys()]).toEqual(['relay']); // the test relay, passed on as before
    await expect(live.getByTestId('owner-status')).toHaveAttribute('data-state', 'owner');
    // Opening it starts no session: the DM still has to press Start Session.
    await expect(live.getByTestId('start-room')).toBeEnabled();
    await live.waitForTimeout(1000);
    await expect(live.getByTestId('host-status')).toHaveAttribute('data-state', 'idle');
    await expect(live.getByTestId('host-status')).toHaveText('Not running');

    // The Battle Map is still open and usable, and now knows the Live Share page (not running yet).
    expect(bm.isClosed()).toBe(false);
    await expect(liveShareState(bm)).toHaveAttribute('data-state', 'not-running');
    await importMap(bm, await makeMap(bm), { tokens: [] });
    await bm.getByTestId('save-map').click();
    await save(bm);
    await expect(bm.getByTestId('save-map')).toHaveAttribute('data-state', /saved|clean/);

    // Pressing it again focuses the same Live Share tab: no second one, nothing reloaded.
    await live.evaluate(() => (window.__sameLoad = true));
    await bm.evaluate(() => (window.__firstOpen = window.__lastOpen));
    await button.click();
    await expect.poll(() => bm.evaluate(() => window.__opens)).toBe(2);
    expect(await bm.evaluate(() => window.__lastOpen === window.__firstOpen)).toBe(true);
    expect(await live.evaluate(() => window.__sameLoad)).toBe(true);
    expect(created()).toBe(1);
    await expect(bm.getByTestId('open-live-share-note')).toHaveText('');
    expect(errors).toEqual([]);
    await context.close();
  });

  test('Live Share already open in a tab this Battle Map cannot reach: no second Live Share page, a note says where it is, and ownership is unchanged', async ({ browser }) => {
    const context = await browser.newContext();
    const errors = [];
    const session = await openSessionPage(context, errors, { start: false }); // typed in by the DM
    const bm = await openNormalBattleMap(context, errors); // opened separately: not reachable by name
    const before = context.pages().filter((p) => !p.isClosed()).length;
    await bm.getByTestId('open-live-share').click();
    await expect(bm.getByTestId('open-live-share-note')).toHaveText(ALREADY_OPEN);
    await expect.poll(() => context.pages().filter((p) => !p.isClosed()).length).toBe(before);
    await expect(session.getByTestId('owner-status')).toHaveAttribute('data-state', 'owner');
    // A Live Share page opened by hand as well still defers to the owner (the existing Web Lock rule).
    const second = await context.newPage();
    watchErrors(second, errors);
    await second.goto(new URL(session.url()).pathname + new URL(session.url()).search);
    await expect(second.getByTestId('owner-status')).toHaveAttribute('data-state', 'busy');
    await expect(session.getByTestId('owner-status')).toHaveAttribute('data-state', 'owner');
    // Pop-ups blocked: nothing opens and the note says why.
    await bm.evaluate(() => (window.open = () => null));
    await bm.getByTestId('open-live-share').click();
    await expect(bm.getByTestId('open-live-share-note')).toHaveText('Your browser blocked the new tab. Allow pop-ups for this site to open Live Share.');
    expect(errors).toEqual([]);
    await context.close();
  });

  for (const viewport of [{ width: 375, height: 812 }, { width: 768, height: 1024 }]) {
    test(`at ${viewport.width}×${viewport.height} the button is on screen without opening Controls, and opens Live Share`, async ({ browser }) => {
      const context = await browser.newContext({ viewport, hasTouch: viewport.width < 768 });
      const errors = [];
      const bm = await openNormalBattleMap(context, errors);
      const button = bm.getByTestId('open-live-share');
      await expect(button).toBeVisible();
      await expect(button).toHaveText('Live Share');
      const box = await button.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
      expect(box.height).toBeGreaterThanOrEqual(32); // a comfortable touch target
      // Not inside the off-canvas Controls drawer, which is closed at this size.
      expect(await button.evaluate((el) => !!el.closest('#controlsDrawer'))).toBe(false);
      const [live] = await Promise.all([context.waitForEvent('page'), viewport.width < 768 ? button.tap() : button.click()]);
      watchErrors(live, errors);
      await live.waitForURL(/\/live-share(\.html)?\?/);
      await expect(live.getByTestId('owner-status')).toHaveAttribute('data-state', 'owner');
      await expect(live.getByTestId('host-status')).toHaveAttribute('data-state', 'idle');
      expect(errors).toEqual([]);
      await context.close();
    });
  }
});
