import { test, expect } from '@playwright/test';

// Regressions for the P1 bugs of docs/review-2026-12.md, each driven through the real page.

// True when a click at the element's centre would reach it, i.e. nothing is drawn over it.
const isReachable = locator => locator.evaluate(el => {
  el.scrollIntoView({ block: 'center' });
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return !!hit && el.contains(hit);
});

test('Compendium: the first spell list is already SRD only', async ({ page }) => {
  // Every count the page ever shows, so a flash of the unfiltered list fails too.
  await page.addInitScript(() => {
    window.seenSpells = new Set();
    new MutationObserver(() => {
      const list = document.getElementById('spellResults')?.textContent || '';
      if (list.includes('Abi-Dalzim')) window.seenSpells.add('Abi-Dalzim');
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto('/reference.html');
  const count = page.locator('#spellCount');
  await expect(count).toHaveText(/^\d+ spells$/);
  const first = await count.textContent();
  await page.locator('#spellSearch').fill('a');
  await page.locator('#spellSearch').fill('');
  await expect(count).toHaveText(first);
  expect(await page.evaluate(() => [...window.seenSpells])).toEqual([]);
});

test('Compendium: the spell list does not wait for images to load', async ({ page }) => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/images/BGMap.png', async route => { await held; await route.abort(); });
  await page.goto('/reference.html', { waitUntil: 'commit' });
  await expect(page.locator('#spellCount')).toHaveText(/^[1-9]\d* spells$/);
  expect(await page.evaluate(() => document.readyState)).toBe('interactive'); // still before `load`
  await expect(page.locator('#spellResults')).not.toContainText('Abi-Dalzim');
  release();
});

test('Encounter Builder: XP uses the stated CR, and the estimate only without one', async ({ page }) => {
  await page.goto('/encounterbuilder.html');
  const add = async monster => {
    await page.evaluate(json => {
      document.getElementById('cm-json').value = json;
      document.getElementById('cm-json-add').click();
    }, JSON.stringify(monster));
  };
  const weak = { ac: 10, hp: 9, actions: [{ name: 'Club', toHit: 2, damage: '1d4' }] };
  const baseXP = async () => Number((await page.locator('body').innerText()).match(/Base XP: (\d+)/)[1]);

  await add({ ...weak, name: 'Acolyte', cr: 0.25 });
  expect(await baseXP()).toBe(50);
  await add({ ...weak, name: 'Text CR', cr: '1/4' });
  expect(await baseXP()).toBe(100);
  await add({ ...weak, name: 'Picked CR', cr: 0.25, cr_override: 1 });
  expect(await baseXP()).toBe(300);
  await add({ ...weak, name: 'No CR' }); // estimated as CR 0
  expect(await baseXP()).toBe(310);
  await add({ ...weak, name: 'Ancient', cr: 24 });
  expect(await baseXP()).toBe(62310);
});

test('Home: the privacy line discloses the page counter', async ({ page }) => {
  await page.goto('/index.html');
  await expect(page.locator('body')).not.toContainText('No analytics');
  await expect(page.locator('body')).toContainText('GoatCounter');
});

test('Tavern: "Open in NPC Gen" shows that NPC, once', async ({ page, context }) => {
  await page.goto('/tav.html');
  await page.locator('.tv-npc-gen-btn').first().click();
  await expect(page.locator('#npcModal')).toBeVisible();
  const secret = await page.locator('#npcModalBody p').last().textContent();
  const [npcPage] = await Promise.all([context.waitForEvent('page'), page.locator('#npcOpenInGenBtn').click()]);
  await expect(npcPage.locator('.npc-tile')).toHaveCount(1);
  await expect(npcPage.locator('.npc-tile')).toContainText(secret);
  await npcPage.reload();
  await expect(npcPage.locator('.npc-tile')).toHaveCount(12);
});

test('NPC Generator: an NPC from the Tavern is shown as text, not markup', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('tavern-npc-handoff',
    JSON.stringify({ role: 'Cook', desc: '<img src=x onerror="window.pwned=1">', secret: 'a & b', timestamp: Date.now() })));
  await page.goto('/npc.html');
  await expect(page.locator('.npc-tile')).toContainText('<img src=x');
  await expect(page.locator('.npc-tile img')).toHaveCount(0);
  expect(await page.evaluate(() => window.pwned)).toBeUndefined();
});

test.describe('Battle Map', () => {
  const addPreset = async page => {
    await page.goto('/battlemap.html');
    await page.locator('#tokenPreset').evaluate(el => { el.selectedIndex = 1; });
    await page.locator('#addPreset').evaluate(el => el.click());
    await expect(page.locator('#tokenList button')).toHaveCount(1);
  };
  // Opaque pixels on the canvases at the middle of the map, where a new token is placed.
  const pixels = page => page.evaluate(() => [...document.querySelectorAll('canvas')].map(c => {
    if (!c.width || !c.height || c.width < 100) return 0;
    const d = c.getContext('2d').getImageData(c.width / 2 - 10, c.height / 2 - 10, 20, 20).data;
    return d.reduce((n, v) => n + v, 0);
  }).join());

  test('a token is drawn when placed and erased when deleted, without panning', async ({ page }) => {
    await page.goto('/battlemap.html');
    await page.waitForTimeout(500);
    const empty = await pixels(page);
    await addPreset(page);
    await expect.poll(() => pixels(page)).not.toBe(empty);
    await page.locator('#deleteSelected').evaluate(el => el.click());
    await expect.poll(() => pixels(page)).toBe(empty);
  });

  const openTokenMenu = async page => {
    const box = await page.locator('#uiLayer').boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
  };
  // Sends from the open "Add to Initiative" dialog; returns the combatant the tracker stored.
  const sendAndRead = async (page, context) => {
    const [tracker] = await Promise.all([context.waitForEvent('page'), page.locator('#initSendBtn').click()]);
    const read = () => tracker.evaluate(() => {
      const c = JSON.parse(localStorage.getItem('initiativeTrackerData') || '{}').characters?.[0];
      return c && { name: c.name, currentHP: c.currentHP, maxHP: c.maxHP, type: c.type };
    });
    await expect.poll(read).toBeTruthy();
    return read();
  };

  for (const { hp, max } of [{ hp: 5, max: 20 }, { hp: 0, max: 20 }]) {
    test(`Add to Initiative keeps ${hp}/${max} HP and adds an NPC`, async ({ page, context }) => {
      await addPreset(page);
      await openTokenMenu(page);
      await page.locator('[data-cmd="setHp"]').click();
      await page.locator('#hpCurrent').fill(String(hp));
      await page.locator('#hpMax').fill(String(max));
      await page.locator('#hpSaveBtn').click();
      await expect(page.locator('#hpModal')).toBeHidden();
      await openTokenMenu(page);
      await page.locator('[data-cmd="addToInitiative"]').click();
      expect(await sendAndRead(page, context)).toMatchObject({ currentHP: hp, maxHP: max, type: 'NPC' });
    });
  }

  test('Add to Initiative counts a negative current HP as 0', async ({ page, context }) => {
    await addPreset(page);
    await openTokenMenu(page);
    await page.locator('[data-cmd="addToInitiative"]').click();
    await page.locator('#initMaxHp').fill('20');
    await page.locator('#initCurrentHp').fill('-5');
    expect(await sendAndRead(page, context)).toMatchObject({ currentHP: 0, maxHP: 20 });
  });

  test('a character token is still a PC after a reload, and arrives in the tracker as one', async ({ page, context }) => {
    await page.goto('/battlemap.html');
    await page.evaluate(() => {
      const c = Object.assign(document.createElement('canvas'), { width: 8, height: 8 });
      localStorage.setItem('dmtools.pendingBattleMapImport', JSON.stringify({
        tokens: [{ name: 'Tokena', type: 'PC', tokenImage: c.toDataURL() }],
      }));
    });
    await page.goto('/battlemap.html?import#autoinput');
    await expect(page.locator('#tokenList button')).toHaveCount(1);
    await page.waitForTimeout(1000); // the draft is saved shortly after a change
    await page.goto('/battlemap.html');
    await expect(page.locator('#tokenList button')).toHaveCount(1);
    await openTokenMenu(page);
    await page.locator('[data-cmd="addToInitiative"]').click();
    await page.locator('#initMaxHp').fill('20');
    expect(await sendAndRead(page, context)).toMatchObject({ name: 'Tokena', type: 'PC' });
  });

  for (const width of [320, 375, 575, 768]) {
    test(`the menu button stays inside the navbar at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      await page.goto('/battlemap.html');
      const nav = await page.locator('#mainNav').boundingBox();
      const toggler = await page.locator('.navbar-toggler').boundingBox();
      expect(toggler.y).toBeGreaterThanOrEqual(nav.y);
      expect(toggler.y + toggler.height).toBeLessThanOrEqual(nav.y + nav.height);
      expect(toggler.x + toggler.width).toBeLessThanOrEqual(width);
    });
  }
});

for (const width of [1024, 1280]) {
  test(`Loot: every action button can be clicked at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 768 });
    await page.goto('/loot.html');
    for (const id of ['lg-generate', 'lg-copy', 'lg-download', 'lg-download-md', 'lg-clear']) {
      expect(await isReachable(page.locator(`#${id}`)), id).toBe(true);
    }
  });
}

for (const width of [375, 1280]) {
  test(`Initiative Tracker: the first-visit help panel can be closed with its X at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await page.goto('/initiative.html');
    const panel = page.locator('#helpCanvas');
    await expect(panel).toHaveClass(/\bshow\b/);
    const nav = await page.locator('#mainNav').boundingBox();
    const close = await panel.locator('.btn-close').boundingBox();
    expect(close.y).toBeGreaterThanOrEqual(nav.y + nav.height);
    await panel.locator('.btn-close').click({ timeout: 5000 });
    await expect(panel).toBeHidden();
  });
}

test('Journal: the help panel can be closed with its X', async ({ page }) => {
  await page.goto('/journal.html');
  await page.locator('#helpBtn').click();
  const panel = page.locator('#journalHelpOffcanvas');
  await expect(panel).toHaveClass(/\bshow\b/);
  await panel.locator('.btn-close').click({ timeout: 5000 });
  await expect(panel).toBeHidden();
});

test('Name Generator: the settings panel sits just below the navbar', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/name.html');
  await page.locator('[data-bs-target="#settingsOffcanvas"]').click();
  const panel = page.locator('#settingsOffcanvas');
  await expect(panel).toHaveClass(/\bshow\b/);
  const nav = await page.locator('#mainNav').boundingBox();
  const title = await panel.locator('#settingsOffcanvasLabel').boundingBox();
  expect(title.y).toBeGreaterThanOrEqual(nav.y + nav.height);
  expect(title.y).toBeLessThan(nav.y + nav.height + 50);
  await panel.locator('.btn-close').click({ timeout: 5000 });
  await expect(panel).toBeHidden();
});
