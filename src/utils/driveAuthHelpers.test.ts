import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyDriveAuthError,
  extractFirebaseAuthCode,
  isInAppWebView,
  isMobileUserAgent,
  shouldAutoFallbackToRedirect,
} from './driveAuthHelpers';

test('isMobileUserAgent and isInAppWebView detect mobile browsers and embedded app webviews', () => {
  assert.equal(
    isMobileUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'),
    true
  );
  assert.equal(
    isMobileUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/128.0.0.0 Safari/537.36'),
    false
  );
  assert.equal(
    isInAppWebView('Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36'),
    true
  );
  assert.equal(
    isInAppWebView('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Instagram 340.0'),
    true
  );
  assert.equal(
    isInAppWebView('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Telegram/10.14'),
    true
  );
  assert.equal(
    isInAppWebView('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36'),
    false
  );
});

test('shouldAutoFallbackToRedirect only falls back outside iframes for popup-blocked errors', () => {
  assert.equal(shouldAutoFallbackToRedirect('auth/popup-blocked', false), true);
  assert.equal(shouldAutoFallbackToRedirect('auth/operation-not-supported-in-this-environment', false), true);
  assert.equal(shouldAutoFallbackToRedirect('auth/popup-blocked', true), false);
  assert.equal(shouldAutoFallbackToRedirect('auth/unauthorized-domain', false), false);
});

test('classifyDriveAuthError reports Vercel unauthorized-domain with exact hostname', () => {
  const err = Object.assign(new Error('Firebase: Error (auth/unauthorized-domain).'), {
    code: 'auth/unauthorized-domain',
  });
  const diagnosis = classifyDriveAuthError(err, {
    hostname: 'prosmack-crm.vercel.app',
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Mobile/15E148 Safari/604.1',
    isIframe: false,
    firebaseProjectId: 'gen-lang-client-0284126946',
  });
  assert.equal(diagnosis.code, 'auth/unauthorized-domain');
  assert.equal(diagnosis.unauthorizedDomain, 'prosmack-crm.vercel.app');
  assert.equal(diagnosis.showRedirectOption, false);
  assert.match(diagnosis.message, /prosmack-crm\.vercel\.app/);
  assert.match(diagnosis.message, /Authorized domains/);
});

test('classifyDriveAuthError offers mobile redirect option when popup closes on mobile Vercel', () => {
  const err = new Error('Firebase: Error (auth/popup-closed-by-user).');
  assert.equal(extractFirebaseAuthCode(err), 'auth/popup-closed-by-user');
  const diagnosis = classifyDriveAuthError(err, {
    hostname: 'prosmack-crm.vercel.app',
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36',
    isIframe: false,
  });
  assert.equal(diagnosis.showRedirectOption, true);
  assert.equal(diagnosis.code, 'auth/popup-closed-by-user');
});

test('classifyDriveAuthError warns when opened inside an in-app browser webview', () => {
  const diagnosis = classifyDriveAuthError(new Error('disallowed_useragent'), {
    hostname: 'prosmack-crm.vercel.app',
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) WhatsApp/2.24',
    isIframe: false,
  });
  assert.equal(diagnosis.openInExternalBrowser, true);
  assert.match(diagnosis.message, /Chrome or Safari/);
});
