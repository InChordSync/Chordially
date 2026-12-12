import { expect, test } from '@playwright/test';

/**
 * Installability and touch use of the production build, run in the `android-emulated` project (Chromium with a Pixel 7
 * viewport, touch and Android user agent). This is emulation: it checks what the page offers an Android browser, not
 * how Chrome for Android installs it, keeps its storage or updates its service worker on real hardware.
 */
const BUILD = 'http://localhost:4176';
test.use({ baseURL: BUILD });

/** Width and height from a PNG's IHDR header. */
const pngSize = (bytes: Buffer) => ({ w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) });

test('the web app manifest meets Chrome’s install criteria, with icons of the sizes it declares', async ({
  page,
  request,
}) => {
  await page.goto('/app/#/');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBeTruthy();
  const manifest = (await (await request.get(new URL(href!, BUILD).toString())).json()) as {
    name: string;
    short_name: string;
    start_url: string;
    scope: string;
    display: string;
    icons: { src: string; sizes: string; type: string; purpose?: string }[];
  };
  expect(manifest.name).toBe('Chordially');
  expect(manifest.short_name.length).toBeLessThanOrEqual(12);
  expect(['standalone', 'fullscreen', 'minimal-ui']).toContain(manifest.display);
  expect(manifest.start_url).toBe('/app/');
  for (const size of ['192x192', '512x512'])
    expect(manifest.icons.some((i) => i.sizes === size && i.type === 'image/png')).toBe(true);
  expect(manifest.icons.some((i) => i.purpose === 'maskable')).toBe(true);
  for (const icon of manifest.icons) {
    const res = await request.get(new URL(icon.src, BUILD).toString());
    expect(res.ok(), icon.src).toBe(true);
    const [w, h] = icon.sizes.split('x').map(Number);
    expect(pngSize(await res.body()), icon.src).toEqual({ w, h });
  }
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
    'content',
    /width=device-width/,
  );
  await expect(page.locator('meta[name="theme-color"]')).toHaveCount(1);
});

test('on a phone, the service worker takes control and a practice answer can be given by touch', async ({
  page,
  isMobile,
  hasTouch,
}) => {
  test.skip(!isMobile || !hasTouch, 'Runs only in the emulated Android project');
  await page.goto('/app/#/');
  await expect(page.getByRole('heading', { level: 1, name: 'Your learning' })).toBeVisible({
    timeout: 30_000,
  });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  await page.goto('/app/#/practise/QE1');
  await page.getByRole('button', { name: 'Start session' }).tap();
  await page.waitForTimeout(700);
  const radio = page.locator('main').getByRole('radio').first();
  if (await radio.count()) await radio.locator('xpath=ancestor::label[1]').tap();
  else await page.locator('main input[type="text"]').first().fill('3');
  await page.getByRole('button', { name: 'Check answer' }).tap();
  await expect(page.getByRole('status').first()).toBeVisible();
  // Nothing on the page is wider than the phone.
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
  ).toBe(true);
});
