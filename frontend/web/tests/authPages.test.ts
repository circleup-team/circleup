import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import { AuthClient, type FetchImplementation } from '../src/shared/auth/authClient.ts';
import {
  confirmationProblem,
  emailProblem,
  newPasswordProblem,
  presentAuthError,
} from '../src/shared/auth/errorMapping.ts';
import { COUNTRIES, fullPhoneNumber, phoneProblem } from '../src/shared/auth/phoneNumber.ts';
import { AuthApiError, type AuthSession } from '../src/shared/auth/types.ts';

let vite: ViteDevServer;

test.before(async () => {
  vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
});

test.after(async () => {
  await vite.close();
});

async function render(page: string, props: Record<string, unknown> = {}): Promise<string> {
  const { AuthClient: Client, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');
  const { ToastProvider } = await vite.ssrLoadModule('/src/components/ui/index.ts');
  const pages = await vite.ssrLoadModule('/src/features/auth/index.ts');
  return renderToStaticMarkup(React.createElement(ToastProvider, null, React.createElement(
    AuthProvider, { client: new Client({ storage: null }), initialSession: null },
    React.createElement(pages[page], props),
  )));
}

function clientWith(fetchImpl: FetchImplementation) {
  return new AuthClient({ apiBaseUrl: 'https://gw.test/api/v1', fetchImpl, storage: null });
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

test('sign in: Google first, then email, password, eye toggle and the forgot link', async () => {
  const html = await render('LoginPage');
  const order = ['Continue with Google', '>or<', 'name="email"', 'name="password"', 'Show password',
    'Forgot password?', '>Sign in<', 'New here?'].map((text) => html.indexOf(text));
  assert.ok(order.every((at) => at > 0), String(order));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.match(html, /type="password"[^>]*name="password"|name="password"[^>]*type="password"/);
  assert.match(html, /CircleUp/);
});

test('the admin sign in has no Google button, forgot link or sign up', async () => {
  const html = await render('LoginPage', { admin: true });
  assert.match(html, /Administrator sign in/);
  assert.doesNotMatch(html, /Google|Forgot password|Create an account/);
});

test('create account: every field has a label and the right autocomplete', async () => {
  const html = await render('RegisterPage');
  assert.match(html, /Sign up with Google/);
  for (const [label, name, autocomplete] of [
    ['Full name', 'name', 'name'], ['Email', 'email', 'email'], ['Phone', 'phone', 'tel'],
    ['Date of birth', 'dateOfBirth', 'bday'], ['Password', 'password', 'new-password'],
    ['Confirm password', 'confirmPassword', 'new-password'],
  ]) {
    const input = [...html.matchAll(/<input[^>]*>/g)].map(([tag]) => tag).find((tag) => tag.includes(`name="${name}"`));
    assert.ok(input, name);
    assert.match(input, new RegExp(`autoComplete="${autocomplete}"`, 'i'));
    const id = /id="([^"]+)"/.exec(input)?.[1];
    assert.ok(html.includes(`for="${id}">${label}</label>`), label);
  }
  assert.match(html, /<option value="IN" selected="">India \(\+91\)<\/option>/);
});

test('phone numbers get the chosen country code once', () => {
  assert.equal(fullPhoneNumber('IN', '98765 43210'), '+919876543210');
  assert.equal(fullPhoneNumber('IN', '09876543210'), '+919876543210');
  assert.equal(fullPhoneNumber('IN', '+91 98765-43210'), '+919876543210');
  assert.equal(fullPhoneNumber('IN', '+44 20 7946 0958'), '+442079460958');
  assert.equal(fullPhoneNumber('US', '(415) 555-0132'), '+14155550132');
  assert.equal(fullPhoneNumber('IN', '  '), '');

  assert.equal(phoneProblem('IN', '9876543210'), '');
  assert.equal(phoneProblem('US', '(415) 555-0132'), '');
  assert.match(phoneProblem('IN', '98765'), /10-digit/);
  assert.match(phoneProblem('IN', 'call me'), /only digits/);
  assert.match(phoneProblem('IN', ''), /required/);
  assert.match(phoneProblem('GB', '1234567890123456'), /valid/);

  assert.equal(new Set(COUNTRIES.map((country) => country.iso)).size, COUNTRIES.length);
  assert.ok(COUNTRIES.length > 200 && COUNTRIES.every((country) => /^\d{1,3}$/.test(country.code)));
});

test('new passwords follow the rules of the server', () => {
  assert.equal(newPasswordProblem('NewPass34'), '');
  assert.match(newPasswordProblem(''), /required/);
  assert.match(newPasswordProblem('short1'), /between 8 and 128/);
  assert.match(newPasswordProblem('nodigitshere'), /number/);
  assert.match(newPasswordProblem(`${'é'.repeat(40)}1`), /too long/);
  assert.equal(confirmationProblem('NewPass34', 'NewPass34'), '');
  assert.match(confirmationProblem('NewPass34', 'NewPass35'), /do not match/);
  assert.equal(emailProblem(' a@example.com '), '');
  assert.match(emailProblem('a@'), /valid email/);
});

test('a wrong email and a wrong password read the same', () => {
  const shown = presentAuthError(new AuthApiError({ status: 401, code: 'INVALID_CREDENTIALS', message: 'x' }));
  assert.equal(shown.summary, 'Email or password is incorrect.');
  assert.deepEqual(shown.fieldErrors, {});
});

test('forgot password sends the address and nothing else', async () => {
  const seen: [string, string][] = [];
  const client = clientWith(async (url, init) => {
    seen.push([String(url), String(init?.body)]);
    return json(202, { message: 'same for everybody' });
  });
  await client.forgotPassword(' asha@example.com ');
  assert.deepEqual(seen, [['https://gw.test/api/v1/auth/password/forgot', '{"email":"asha@example.com"}']]);

  const limited = clientWith(async () => json(429, { status: 429, error: 'TOO_MANY_REQUESTS' }));
  await assert.rejects(limited.forgotPassword('asha@example.com'), (err: unknown) => {
    assert.match(presentAuthError(err).summary, /Wait 15 minutes/);
    return true;
  });
});

test('reset password ends the session of this browser only when it worked', async () => {
  let status = 400;
  const client = clientWith(async (url, init) => {
    assert.equal(String(url), 'https://gw.test/api/v1/auth/password/reset');
    assert.deepEqual(JSON.parse(String(init?.body)), { token: 'tok', newPassword: 'NewPass34' });
    return json(status, status === 400 ? { status, error: 'INVALID_OR_EXPIRED_TOKEN' } : { message: 'ok' });
  });
  client.setSession({ accessToken: 'a', refreshToken: 'r' } as AuthSession);

  await assert.rejects(client.resetPassword('tok', 'NewPass34'),
    (err: unknown) => err instanceof AuthApiError && err.code === 'INVALID_OR_EXPIRED_TOKEN');
  assert.ok(client.getSession());

  status = 200;
  await client.resetPassword('tok', 'NewPass34');
  assert.equal(client.getSession(), null);
});

test('forgot and reset pages: form, checklist, and a way out of a broken link', async () => {
  const forgot = await render('ForgotPasswordPage');
  assert.match(forgot, /Send reset link/);
  assert.match(forgot, /Back to sign in/);

  const reset = await render('ResetPasswordPage', { token: 'tok' });
  assert.match(reset, /name="password"/);
  assert.match(reset, /name="confirmPassword"/);
  assert.match(reset, /At least 8 characters/);
  assert.equal(reset.includes('tok"'), false);

  const broken = await render('ResetPasswordPage', { token: '' });
  assert.match(broken, /invalid or has expired/);
  assert.match(broken, /Request a new link/);
  assert.doesNotMatch(broken, /<form/);
});
