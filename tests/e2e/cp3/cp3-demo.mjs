// T-05 Checkpoint CP3: the full demo flow on two devices through the real web app.
// A laptop-sized and a phone-sized Chrome (Android user agent, touch, 390x844) use
// https://localhost:5173 (frontend/web `npm run dev:lan`, proxied to APISIX); an admin uses a
// third laptop window. Covers: under-age sign-up refused, group + invite link, live location,
// photos (phone upload, laptop sees it), expense split + settle up, event + RSVP, group call
// (LiveKit), and an admin rule change in the Media Rules tab that applies without a restart.
//
// Run with the whole stack up (docker compose up -d --build) and `npm run dev:lan` running:
//   cd tests/e2e/cp3 && npm install
//   $env:NODE_EXTRA_CA_CERTS = "../../../infra/certs/ca/ca.crt"
//   node cp3-demo.mjs            # screenshots + run.log + results.json in ./out
// Optional: APP_URL, GATEWAY_URL, CHROME_PATH, OUT_DIR, COMPOSE_DIR (folder with the stack's .env). The admin account is made with
// `docker compose exec postgres psql` (there is no admin sign-up). The rule changes are undone at the
// end. Local stack only, unless ALLOW_SERVER_SMOKE=1 (docs/runbooks/deploy.md).
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertSafeTarget, clearRuleCaches, restoreRules, snapshotRules, stackCommands } from '../../../infra/scripts/stack-safety.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = process.env.APP_URL || 'https://localhost:5173';
const GW = process.env.GATEWAY_URL || 'https://localhost:9443';
const REPO = path.resolve(HERE, '..', '..', '..');
assertSafeTarget([APP, GW]);
const stack = stackCommands((args, { input } = {}) =>
  execFileSync('docker', ['compose', ...args], { cwd: process.env.COMPOSE_DIR || REPO, encoding: 'utf8', input }).trim());
const rulesBefore = snapshotRules(stack.sql);
const putRulesBack = () => { if (restoreRules(stack.sql, rulesBefore).length) clearRuleCaches(stack.redis); };
process.once('SIGINT', () => { try { putRulesBack(); } catch (e) { console.error(e.message); } process.exit(130); });
const OUT = path.resolve(process.env.OUT_DIR || path.join(HERE, 'out'));
fs.mkdirSync(OUT, { recursive: true });
const tag = randomBytes(3).toString('hex');
const ORG = `cp3-${tag}`;
const results = [];
const notif404 = [];
const log = (...a) => { console.log(...a); fs.appendFileSync(path.join(OUT, 'run.log'), a.join(' ') + '\n'); };

const small = path.join(OUT, 'beach.jpg');
const big = path.join(OUT, 'big.jpg');
await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 30, g: 144, b: 200 } } }).jpeg().toFile(small);
const noise = Buffer.alloc(1800 * 1800 * 3); for (let i = 0; i < noise.length; i++) noise[i] = (Math.random() * 256) | 0;
await sharp(noise, { raw: { width: 1800, height: 1800, channels: 3 } }).jpeg({ quality: 100 }).toFile(big);
log(`images: small ${fs.statSync(small).size} B, big ${fs.statSync(big).size} B`);

const user = (label, dob = '2000-01-15') => ({
  name: `CP3 ${label}`, email: `cp3-${label.toLowerCase()}-${randomBytes(3).toString('hex')}@example.com`,
  phone: `+9198${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`, password: `Cp3pass${randomBytes(3).toString('hex')}1`,
  dateOfBirth: dob, region: 'IN', orgId: ORG,
});
const A = user('Arjun'), B = user('Riya'), X = user('Admin');

async function api(p, { method = 'GET', token, body } = {}) {
  const res = await fetch(GW + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await res.text(); let j = null; try { j = JSON.parse(t); } catch {}
  return { status: res.status, json: j, text: t };
}

// playwright-core drives the installed Chrome; it has no npm dependencies of its own.
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--ignore-certificate-errors', '--autoplay-policy=no-user-gesture-required'],
});
async function device(name, { width, height, ...screen }, ua) {
  const ctx = await browser.newContext({
    viewport: { width, height }, ...screen, ...(ua ? { userAgent: ua } : {}),
    ignoreHTTPSErrors: true,
    geolocation: { latitude: 15.5527, longitude: 73.7517, accuracy: 10 },
  });
  await ctx.grantPermissions(['geolocation', 'camera', 'microphone', 'notifications'], { origin: APP });
  const page = await ctx.newPage();
  page.setGeolocation = (where) => ctx.setGeolocation(where);
  // Keep puppeteer's waitForFunction(fn, options, ...args) form used below; args are JSON values.
  const waitFor = page.waitForFunction.bind(page);
  page.waitForFunction = (fn, options = {}, ...args) => waitFor(`(${fn})(...${JSON.stringify(args)})`, undefined, { timeout: options.timeout });
  page.on('pageerror', (e) => log(`[${name} pageerror] ${e.message.slice(0, 200)}`));
  page.on('console', (m) => { if (m.type() === 'error') log(`[${name} console] ${m.text().slice(0, 200)}`); });
  page.on('requestfailed', (r) => log(`[${name} requestfailed] ${r.method()} ${r.url().slice(0, 140)} ${r.failure()?.errorText}`));
  page.on('response', (r) => {
    if (r.status() < 400) return;
    log(`[${name} HTTP ${r.status()}] ${r.request().method()} ${r.url().slice(0, 140)}`);
    const { pathname } = new URL(r.url());
    if (/^\/api\/(v1\/)?notifications/.test(pathname)) notif404.push(`${name} ${r.status()} ${pathname}`);
  });
  page.setDefaultTimeout(20000);
  page.name = name;
  return page;
}
const laptop = await device('laptop', { width: 1366, height: 820 });
const phone = await device('phone', { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36');
const admin = await device('admin-laptop', { width: 1366, height: 820 });

let shot = 0;
const snap = async (page, label) => { const f = path.join(OUT, `${String(++shot).padStart(2, '0')}-${page.name}-${label}.png`); await page.screenshot({ path: f }); return path.basename(f); };
const text = (page) => page.evaluate(() => document.body.innerText);
async function waitText(page, re, timeout = 20000) {
  const src = re instanceof RegExp ? re.source : re.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  await page.waitForFunction((s) => new RegExp(s, 'i').test(document.body.innerText), { timeout }, src);
}
async function click(page, label, { selector = 'button, a, [role="tab"], [role="button"], label', exact = false } = {}) {
  const handle = await page.waitForFunction((sel, l, ex) => {
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const want = norm(l);
    const els = [...document.querySelectorAll(sel)].filter((el) => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || el.disabled) return false;
      const names = [norm(el.innerText), norm(el.getAttribute('aria-label'))];
      return names.some((n) => (ex ? n === want : n.startsWith(want)));
    });
    return els.find((e) => !e.closest('[aria-hidden="true"]')) || null;
  }, {}, selector, label, exact);
  await handle.asElement().click();
}
async function fill(page, label, value) {
  const handle = await page.waitForFunction((l) => {
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
    for (const lab of document.querySelectorAll('label')) {
      if (!norm(lab.innerText).startsWith(norm(l))) continue;
      const c = lab.control || lab.querySelector('input,select,textarea') || (lab.htmlFor && document.getElementById(lab.htmlFor));
      if (c && c.getBoundingClientRect().width) return c;
    }
    return null;
  }, {}, label);
  await setValue(handle.asElement(), value);
}
async function setValue(el, value) {
  await el.evaluate((node, v) => {
    const proto = node instanceof HTMLSelectElement ? HTMLSelectElement.prototype : node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(node, v);
    node.dispatchEvent(new Event('input', { bubbles: true }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}
async function fillName(page, name, value) { await setValue(await page.waitForSelector(`[name="${name}"]`), value); }

async function step(name, fn, { required = false } = {}) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail, ms: Date.now() - t0 });
    log(`[PASS] ${name}${detail ? ` - ${detail}` : ''}`);
  } catch (e) {
    const shots = [];
    for (const p of [laptop, phone, admin]) { try { shots.push(await snap(p, 'FAIL')); } catch {} }
    results.push({ name, ok: false, error: e.message, shots });
    log(`[FAIL] ${name}: ${e.message.split('\n')[0]} (screens: ${shots.join(', ')})`);
    if (required) throw e;
  }
}

async function register(page, u) {
  await page.goto(`${APP}/register`, { waitUntil: 'networkidle' });
  for (const k of ['name', 'email', 'phone', 'dateOfBirth', 'region', 'orgId', 'password']) await fillName(page, k, u[k]);
  await click(page, 'Create account', { selector: 'button' });
}
const pathOf = (page) => new URL(page.url()).pathname;
let groupId, eventId, inviteUrl;

try {
  log(`CP3 run ${tag}: org ${ORG}, app ${APP}, gateway ${GW}`);

  await step('phone: under-age sign-up (born 2016, age 10; minimum is 13) is refused', async () => {
    await register(phone, user('Minor', '2016-05-01'));
    await waitText(phone, /13|16|18|age|old enough|years/i);
    await new Promise((r) => setTimeout(r, 800));
    if (pathOf(phone) !== '/register') throw new Error(`left the register page: ${phone.url()}`);
    const msg = (await text(phone)).split('\n').find((l) => /age|old|years/i.test(l));
    await snap(phone, 'underage-refused');
    return `message: "${msg}"`;
  });

  await step('laptop + phone: adults Arjun and Riya sign up', async () => {
    await register(laptop, A); await register(phone, B);
    await laptop.waitForFunction(() => location.pathname !== '/register');
    await phone.waitForFunction(() => location.pathname !== '/register');
    return `laptop at ${pathOf(laptop)}, phone at ${pathOf(phone)}`;
  }, { required: true });

  await step('laptop: Arjun creates "Goa Trip" and a shareable invite link', async () => {
    await laptop.goto(`${APP}/groups`, { waitUntil: 'networkidle' });
    await click(laptop, 'New group', { selector: 'button', exact: true });
    await fill(laptop, 'Group name', `Goa Trip ${tag}`);
    await click(laptop, 'Create group', { selector: '[role="dialog"] button, .cu-modal button, button[type="submit"]' });
    await laptop.waitForFunction(() => /^\/groups\/[0-9a-f-]{36}$/.test(location.pathname), { timeout: 20000 }).catch(async () => {
      await click(laptop, `Goa Trip ${tag}`);
      await laptop.waitForFunction(() => /^\/groups\/[0-9a-f-]{36}$/.test(location.pathname));
    });
    groupId = pathOf(laptop).split('/')[2];
    await click(laptop, 'Invite', { selector: 'button', exact: true });
    await click(laptop, 'Generate invite', { selector: 'button' });
    await laptop.waitForSelector('.cu-groups-link-box .cu-groups-mono');
    inviteUrl = await laptop.$eval('.cu-groups-link-box .cu-groups-mono', (e) => e.innerText.trim());
    await snap(laptop, 'invite-link');
    await click(laptop, 'Done', { selector: 'button', exact: true });
    return `group ${groupId}, invite ${inviteUrl}`;
  }, { required: true });

  await step('phone: Riya opens the invite link and joins', async () => {
    const token = inviteUrl.split('/').pop();
    await phone.goto(`${APP}/invites/${token}`, { waitUntil: 'networkidle' });
    await click(phone, 'Accept', { selector: 'button' });
    await waitText(phone, /joined/i);
    await snap(phone, 'joined');
    await laptop.reload({ waitUntil: 'networkidle' });
    await click(laptop, 'Members', { selector: '[role="tab"], button' });
    await waitText(laptop, /2 members/);
    const named = (await text(laptop)).includes(B.name);
    await snap(laptop, 'members');
    return `laptop shows 2 members; Riya listed by ${named ? 'name' : 'user ID only (no display name)'}`;
  }, { required: true });

  await step('map: Arjun shares live location on the laptop, Riya sees his marker on the phone', async () => {
    await laptop.goto(`${APP}/groups/${groupId}`, { waitUntil: 'networkidle' });
    await click(laptop, 'Map', { selector: '[role="tab"], button' });
    await click(laptop, 'Start sharing', { selector: 'button' }).catch(() => {});
    // The share sheet may need a second confirm.
    await new Promise((r) => setTimeout(r, 800));
    if (!/stop sharing/i.test(await text(laptop))) await click(laptop, 'Start sharing', { selector: 'button[type="submit"], button' });
    await waitText(laptop, /stop sharing/i);
    await phone.goto(`${APP}/groups/${groupId}`, { waitUntil: 'networkidle' });
    await click(phone, 'Map', { selector: '[role="tab"], button' });
    const M = '.leaflet-overlay-pane path.leaflet-interactive, .leaflet-marker-icon';
    await phone.waitForFunction((m) => document.querySelectorAll(m).length > 0, { timeout: 25000 }, M);
    const where = () => phone.evaluate((m) => [...document.querySelectorAll(m)].map((e) => e.getAttribute('d') || e.style.transform).join('|'), M);
    const before = await where();
    const t0 = Date.now();
    await laptop.setGeolocation({ latitude: 15.5545, longitude: 73.7530, accuracy: 10 });
    await phone.waitForFunction((m, b) => [...document.querySelectorAll(m)].map((e) => e.getAttribute('d') || e.style.transform).join('|') !== b, { timeout: 15000 }, M, before);
    const moved = Date.now() - t0;
    await snap(laptop, 'map-sharing'); await snap(phone, 'map-marker');
    return `Arjun's marker shows on the phone and moved ${moved} ms after his laptop position changed`;
  });

  await step('photos: Riya uploads a beach photo from the phone ("Choose photo"), Arjun sees it on the laptop', async () => {
    await phone.goto(`${APP}/groups/${groupId}/media`, { waitUntil: 'networkidle' });
    await click(phone, 'Create album', { selector: 'button' });
    await fill(phone, 'Album name', 'Beach day');
    await click(phone, 'Create album', { selector: 'form button[type="submit"], [role="dialog"] button[type="submit"]' });
    await click(phone, 'Beach day', { selector: 'button, [role="button"], a, li, div.media-album-card' });
    const pickers = await phone.$$eval('label.media-picker', (ls) => ls.map((l) => `${l.innerText.trim()}${l.querySelector('input')?.getAttribute('capture') ? ` (capture=${l.querySelector('input').getAttribute('capture')})` : ''}`));
    const input = await phone.waitForSelector('label.media-picker-gallery input[type="file"]', { state: 'attached' });
    await input.setInputFiles(small);
    await phone.waitForFunction(() => [...document.querySelectorAll('img')].some((i) => i.naturalWidth > 0 && /thumb|photo|blob|minio|X-Amz|9000/i.test(i.src)), { timeout: 45000 });
    await snap(phone, 'photo-uploaded');
    await laptop.goto(`${APP}/groups/${groupId}/media`, { waitUntil: 'networkidle' });
    await click(laptop, 'Beach day', { selector: 'button, [role="button"], a, li, div.media-album-card' });
    await laptop.waitForFunction(() => [...document.querySelectorAll('img')].some((i) => i.naturalWidth > 0 && /thumb|photo|blob|minio|X-Amz|9000/i.test(i.src)), { timeout: 30000 });
    await snap(laptop, 'photo-seen');
    return `phone pickers: ${pickers.join(' / ')}; thumbnail shows on both`;
  });

  await step('expense: Arjun adds Rs 3,000 dinner split equally on the laptop; Riya sees she owes Rs 1,500 and records the payment on the phone', async () => {
    await laptop.goto(`${APP}/groups/${groupId}`, { waitUntil: 'networkidle' });
    await click(laptop, 'Expenses', { selector: '[role="tab"], button' });
    await click(laptop, 'Add expense', { selector: 'button' });
    await fillName(laptop, 'title', 'Dinner at the shack');
    await fillName(laptop, 'amount', '3000');
    await click(laptop, 'Save expense', { selector: 'button' });
    await waitText(laptop, /Dinner at the shack/);
    await snap(laptop, 'expense-added');
    await phone.goto(`${APP}/groups/${groupId}`, { waitUntil: 'networkidle' });
    await click(phone, 'Expenses', { selector: '[role="tab"], button' });
    await waitText(phone, /1,?500/);
    const owes = (await text(phone)).split('\n').find((l) => /^You\b.*1,?500/.test(l.trim())) || '';
    await snap(phone, 'balance');
    await click(phone, 'Settle up', { selector: 'button', exact: true });
    await click(phone, 'Record payment', { selector: 'button', exact: true });
    await waitText(phone, /No outstanding payments/i);
    await snap(phone, 'settled');
    return `phone showed "${owes}", then "No outstanding payments"`;
  });

  await step('event: Arjun creates an event on the laptop, Riya answers Going on the phone', async () => {
    await laptop.goto(`${APP}/groups/${groupId}`, { waitUntil: 'networkidle' });
    await click(laptop, 'Events', { selector: '[role="tab"], button' });
    await click(laptop, 'Create event', { selector: 'button' }).catch(() => click(laptop, 'New event', { selector: 'button' }));
    const start = new Date(Date.now() + 26 * 3600_000); start.setMinutes(0, 0, 0);
    const local = new Date(start.getTime() - start.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    await fill(laptop, 'Title', 'Sunset at Vagator');
    await fill(laptop, 'Starts', local);
    await click(laptop, 'Create event', { selector: '[role="dialog"] button[type="submit"], form button[type="submit"]' });
    await laptop.waitForFunction(() => /^\/events\/[0-9a-f-]{36}/.test(location.pathname) || /Sunset at Vagator/.test(document.body.innerText));
    if (!/^\/events\//.test(pathOf(laptop))) await click(laptop, 'Sunset at Vagator');
    await laptop.waitForFunction(() => /^\/events\/[0-9a-f-]{36}/.test(location.pathname));
    eventId = pathOf(laptop).split('/')[2];
    await phone.goto(`${APP}/events/${eventId}`, { waitUntil: 'networkidle' });
    await click(phone, 'Going', { selector: '[aria-label="Are you going?"] button' });
    await phone.waitForFunction(() => /You answered Going/i.test(document.body.innerText) && /2\s*going/i.test(document.querySelector('[aria-label="Answers"]')?.innerText || ''));
    await snap(phone, 'rsvp');
    await laptop.reload({ waitUntil: 'networkidle' });
    await laptop.waitForFunction(() => /2\s*going/i.test(document.querySelector('[aria-label="Answers"]')?.innerText || ''));
    return `event ${eventId}; organiser + Riya: laptop shows 2 going`;
  });

  await step('call: Arjun starts an audio call on the laptop, Riya accepts on the phone, both are in the LiveKit room', async () => {
    await phone.goto(`${APP}/groups`, { waitUntil: 'networkidle' });
    await laptop.goto(`${APP}/groups/${groupId}`, { waitUntil: 'networkidle' });
    await click(laptop, 'Start audio call', { selector: 'button' });
    await laptop.waitForFunction(() => /^\/calls\/[0-9a-f-]{36}/.test(location.pathname));
    const callId = pathOf(laptop).split('/')[2];
    await waitText(phone, /incoming|calling|is calling/i, 30000);
    await snap(phone, 'incoming');
    await click(phone, 'Accept audio call', { selector: 'button' });
    await phone.waitForFunction((id) => location.pathname === `/calls/${id}`, {}, callId);
    const tiles = async (p) => p.evaluate(() => document.querySelectorAll('.lk-participant-tile, [data-lk-participant-name], .cu-call-tile').length);
    await laptop.waitForFunction(() => document.querySelectorAll('.lk-participant-tile, [data-lk-participant-name], .cu-call-tile').length >= 2, { timeout: 30000 });
    await phone.waitForFunction(() => document.querySelectorAll('.lk-participant-tile, [data-lk-participant-name], .cu-call-tile').length >= 2, { timeout: 30000 });
    await snap(laptop, 'call'); await snap(phone, 'call');
    const res = `call ${callId}: laptop ${await tiles(laptop)} tiles, phone ${await tiles(phone)} tiles`;
    await click(laptop, 'Leave', { selector: 'button' }).catch(() => click(laptop, 'End', { selector: 'button' })).catch(() => {});
    return res;
  });

  await step('admin: Media Rules tab sets max file size to 1 MB for the org; the phone upload of a big photo is refused at once, then allowed after it is raised to 10 MB', async () => {
    const reg = await api('/api/v1/auth/register', { method: 'POST', body: X });
    if (reg.status !== 201) throw new Error(`admin register: ${reg.status} ${reg.text.slice(0, 120)}`);
    execFileSync('docker', ['compose', 'exec', '-T', 'postgres', 'psql', '-U', 'circleup', '-d', 'auth_db', '-tAc', `UPDATE users SET role='ADMIN' WHERE id='${reg.json.user.id}'`], { cwd: process.env.COMPOSE_DIR || REPO });
    await admin.goto(`${APP}/admin/login`, { waitUntil: 'networkidle' });
    await fillName(admin, 'email', X.email); await fillName(admin, 'password', X.password);
    await click(admin, 'Sign in', { selector: 'button[type="submit"]' });
    await admin.waitForFunction(() => location.pathname.startsWith('/admin') && location.pathname !== '/admin/login');
    // B-18 tabs: Expense Rules loads too.
    await click(admin, 'Expense Rules');
    await waitText(admin, /R-EXP-1/);
    await admin.waitForFunction(() => /[1-9]\d* stored/.test(document.body.innerText) && !document.querySelector('[aria-busy="true"]'), { timeout: 20000 });
    const stored = (await text(admin)).match(/(\d+) stored/)?.[1];
    await snap(admin, 'expense-rules-tab');
    await click(admin, 'Media Rules');
    await waitText(admin, /R-MED-2/);
    await admin.selectOption('select.cu-admin-select', 'ORG');
    await fill(admin, 'Organization ID', ORG);
    await fill(admin, 'Max file size (MB)', '1');
    await click(admin, 'Save', { selector: 'button[type="submit"]' });
    await waitText(admin, /Media rules saved/i);
    await snap(admin, 'media-rule-saved');

    await phone.goto(`${APP}/groups/${groupId}/media`, { waitUntil: 'networkidle' });
    await click(phone, 'Beach day', { selector: 'button, [role="button"], a, li, div.media-album-card' });
    const before = await phone.$$eval('img', (i) => i.length);
    await (await phone.waitForSelector('label.media-picker-gallery input[type="file"]', { state: 'attached' })).setInputFiles(big);
    await waitText(phone, /too large|exceeds|max(imum)? file size|R-MED-2|1 ?MB/i, 30000);
    const refusal = (await text(phone)).split('\n').find((l) => /too large|exceeds|file size|R-MED-2|1 ?MB/i.test(l));
    await snap(phone, 'big-refused');

    await fill(admin, 'Max file size (MB)', '10');
    await click(admin, 'Save', { selector: 'button[type="submit"]' });
    await new Promise((r) => setTimeout(r, 1000));
    await (await phone.waitForSelector('label.media-picker-gallery input[type="file"]', { state: 'attached' })).setInputFiles(big);
    await phone.waitForFunction((n) => [...document.querySelectorAll('img')].filter((i) => i.naturalWidth > 0).length > n, { timeout: 60000 }, before);
    await snap(phone, 'big-allowed');
    return `Expense Rules tab lists ${stored} stored rows; refused with "${refusal}", allowed after raising it to 10 MB (no restart)`;
  });
  await step('notifications: the bell list and unread count load through APISIX on every device (no 404)', async () => {
    if (notif404.length) throw new Error(`${notif404.length} notification requests failed, e.g. ${notif404[0]}`);
    return 'no failed /notifications requests during the run';
  });
} catch (e) {
  log(`stopped: ${e.message.split('\n')[0]}`);
} finally {
  putRulesBack();
  const failed = results.filter((r) => !r.ok);
  log(`\nCP3 UI ${failed.length ? 'FAILED' : 'PASSED'}: ${results.length - failed.length}/${results.length} steps passed`);
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ tag, org: ORG, groupId, eventId, results }, null, 2));
  await browser.close();
}
