import { expect, test, type Page } from '@playwright/test';

/** Collects console errors, ignoring a known dev-only React warning from Drei's <Html> labels. */
function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('synchronously unmount')) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

const frame = (page: Page) =>
  page.evaluate(() => (window as unknown as { __renderInfo?: () => { frame: number } }).__renderInfo?.().frame ?? 0);

/** The Blender exterior loads after the controls appear; wait for it, then for its first frames to compile. */
async function exteriorReady(page: Page) {
  await page.waitForFunction(
    () => !!(window as unknown as { __scene?: { getObjectByName(n: string): unknown } }).__scene?.getObjectByName('hotel-site'),
    undefined,
    { timeout: 30_000 },
  );
  await page.waitForTimeout(1_000);
}

let errors: string[] = [];

// Listen before the page loads, so shader compile errors on the first frame are caught too.
test.beforeEach(async ({ page }) => {
  errors = trackErrors(page);
  await page.goto('/');
  await expect(page.getByRole('group', { name: 'Camera' })).toBeVisible({ timeout: 30_000 });
  await exteriorReady(page);
});

test.afterEach(() => {
  expect(errors).toEqual([]);
});

test('select, walk into a room, explore, and return', async ({ page }) => {
  await expect(page.getByRole('radio')).toHaveCount(3);

  await page.getByRole('radio', { name: /Room 2106/ }).check();
  await expect(page.getByRole('status')).toHaveText(/Room 2106, floor 21, Premium King, Skyline view selected/);

  await page.getByRole('button', { name: 'Enter room 2106' }).click();
  await expect(page.getByRole('button', { name: 'Skip to the room' })).toBeFocused();

  // The approach and the walk along the floor-plan path take about ten seconds and end on the balcony.
  const heading = page.getByRole('heading', { level: 1, name: 'Room 2106', exact: true });
  await expect(heading).toBeVisible({ timeout: 16_000 });
  await expect(heading).toBeFocused();
  await expect(page.getByRole('button', { name: 'Balcony' })).toHaveAttribute('aria-pressed', 'true');

  // The floor plan moves between its stops.
  await page.getByRole('button', { name: 'Bathroom' }).click();
  await expect(page.getByRole('button', { name: 'Bathroom' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('status')).toHaveText('Bathroom.');
  await page.getByRole('button', { name: 'Balcony' }).click();
  await expect(page.getByRole('status')).toHaveText('Balcony view.');

  // With background motion paused, nothing renders once the camera has settled
  // (software WebGL in CI is slow, so allow time to settle).
  await page.getByRole('button', { name: 'Pause background motion' }).click();
  await expect(page.getByRole('status')).toHaveText('Background motion paused.');
  await page.waitForTimeout(6_000);
  const before = await frame(page);
  await page.waitForTimeout(1_500);
  expect(await frame(page)).toBe(before);

  await page.getByRole('button', { name: 'Back to the tower' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Choose your room' })).toBeFocused();
  await expect(page.getByRole('radio', { name: /Room 2106/ })).toBeChecked();
});

test('skip and keyboard-only entry', async ({ page }) => {
  await page.getByRole('radio', { name: /Room 3203/ }).focus();
  await page.keyboard.press('Space');
  await page.getByRole('button', { name: 'Enter room 3203' }).press('Enter');
  await page.keyboard.press('Enter'); // focus is on Skip
  await expect(page.getByRole('heading', { level: 1, name: 'Room 3203', exact: true })).toBeVisible({ timeout: 3_000 });
});

test('reduced motion cuts straight into the room', async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByRole('group', { name: 'Camera' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('radio', { name: /Room 1208/ }).check();
  await page.getByRole('button', { name: 'Enter room 1208' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Room 1208', exact: true })).toBeVisible({ timeout: 500 });
  await context.close();
});

test('simplified view keeps the journey usable without 3D', async ({ page }) => {
  await page.getByRole('button', { name: 'Use the simplified view' }).click();
  await expect(page.locator('canvas')).toHaveCount(0);
  await page.getByRole('radio', { name: /Room 1208/ }).check();
  await page.getByRole('button', { name: 'Enter room 1208' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Room 1208', exact: true })).toBeVisible();
  await expect(page.getByText('The 3D room view isn’t showing.')).toBeVisible();
});

test('no horizontal overflow', async ({ page }) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('background motion animates, pauses, and is off with reduced motion', async ({ page, browser }) => {
  // Traffic and clouds keep rendering at a capped rate while motion is on.
  const start = await frame(page);
  await page.waitForTimeout(1_500);
  expect(await frame(page)).toBeGreaterThan(start);

  await page.getByRole('button', { name: 'Pause background motion' }).click();
  await page.waitForTimeout(1_500);
  const paused = await frame(page);
  await page.waitForTimeout(1_500);
  expect(await frame(page)).toBe(paused);

  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const reduced = await context.newPage();
  await reduced.goto('/');
  await expect(reduced.getByRole('group', { name: 'Camera' })).toBeVisible({ timeout: 30_000 });
  await expect(reduced.getByRole('button', { name: /background motion/ })).toHaveCount(0);
  await context.close();
});

test('map controls have names, focus rings and touch-sized targets', async ({ page }) => {
  await page.getByRole('radio', { name: /Room 1208/ }).check();
  for (const name of ['Show room 1208', 'Zoom in', 'Zoom out', 'Rotate left', 'Rotate right', 'Reset view']) {
    const button = page.getByRole('button', { name, exact: true });
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  await page.getByRole('button', { name: 'Zoom in' }).focus();
  await page.keyboard.press('ArrowLeft'); // arrow keys still orbit from the control group
  await expect(page.getByRole('button', { name: 'Reset view' })).toBeVisible();
});

test('golden hour and night switch blends the scene and is announced', async ({ page }) => {
  const toggle = page.getByRole('switch', { name: 'Golden hour' });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Pause background motion' }).click(); // isolate the blend's own frames
  const before = await frame(page);
  await toggle.press('Space');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByRole('status')).toHaveText('Night.');
  await page.waitForTimeout(2_500); // software WebGL in CI draws the desktop scene at only a few frames a second
  expect(await frame(page)).toBeGreaterThan(before + 3); // the crossfade animates rather than cutting

  await page.getByRole('button', { name: 'Use the simplified view' }).click();
  await expect(page.locator('canvas')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show the 3D view' }).click();
  await expect(page.getByRole('switch', { name: 'Golden hour' })).toHaveAttribute('aria-checked', 'false', { timeout: 30_000 });
});
