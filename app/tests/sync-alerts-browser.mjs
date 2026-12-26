import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const url = process.env.LUSOLEX_PREVIEW_URL || 'http://127.0.0.1:4173/';
const endpoint = process.env.LUSOLEX_TEST_SUPABASE_URL;
if (!endpoint) throw new Error('Provide the configured Supabase URL through LUSOLEX_TEST_SUPABASE_URL.');
const user = { id: '11111111-1111-4111-8111-111111111111', aud: 'authenticated',
  role: 'authenticated', email: 'learner@example.test', created_at: '2026-01-01T00:00:00Z' };
const token = { access_token: 'fixture-token', refresh_token: 'fixture-refresh', token_type: 'bearer',
  expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user };
const browser = await chromium.launch({ executablePath: process.env.LUSOLEX_CHROME, headless: true,
  args: ['--disable-background-networking'] });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const authStorageKey = 'sb-' + new URL(endpoint).hostname.split('.')[0] + '-auth-token';
  await context.addInitScript(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)),
    { key: authStorageKey, value: token });
  let fail = true;
  let attempts = 0;
  await context.route(endpoint.replace(/\/$/, '') + '/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/rest/v1/rpc/sync_lusolex_v2') {
      attempts++;
      return fail
        ? route.fulfill({ status: 503, json: { message: 'Simulated sync failure' } })
        : route.fulfill({ json: { changes: [], sessions: [] } });
    }
    if (path === '/auth/v1/user') return route.fulfill({ json: user });
    if (path === '/auth/v1/token') return route.fulfill({ json: token });
    return route.fulfill({ json: [] });
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(url + '#today');
  const alert = page.getByRole('alert').filter({ hasText: 'Progress couldn’t sync with your account.' });
  await alert.waitFor();
  assert.ok(attempts > 0);
  fail = false;
  await alert.getByRole('button', { name: 'Retry sync' }).click();
  await alert.waitFor({ state: 'hidden' });
  assert.equal(await page.getByText('Synced', { exact: true }).count(), 0);
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByText('Progress syncs automatically.', { exact: true }).waitFor();
  await page.getByRole('link', { name: 'Progress', exact: true }).click();
  await page.getByText('Shared LusoLex vocabulary', { exact: true }).waitFor({ timeout: 5000 });
  const dictionarySize = await page.locator('.ll-vocabulary .ll-track').getAttribute('aria-valuemax');
  assert.ok(Number(dictionarySize) > 1);
  await context.setOffline(true);
  await page.getByRole('link', { name: 'Today', exact: true }).click();
  await page.getByText('Offline', { exact: true }).waitFor();
  assert.equal(await alert.count(), 0);
  await context.unrouteAll();
  await page.getByRole('link', { name: 'Progress', exact: true }).click();
  await page.getByText(/Last synced version/).waitFor({timeout:5000});
  assert.equal(await page.locator('.ll-vocabulary .ll-track').getAttribute('aria-valuemax'),dictionarySize);
  assert.deepEqual(errors, []);
  console.log('PASS sync failure is visible on Today, successful retry clears the warning, ordinary sync and offline operation are quiet');
} finally { await browser.close(); }
