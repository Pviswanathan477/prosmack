export interface DriveAuthErrorDiagnosis {
  code: string;
  title: string;
  message: string;
  showRedirectOption: boolean;
  unauthorizedDomain?: string;
  openInExternalBrowser?: boolean;
}

const MOBILE_UA_REGEX = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i;
const IN_APP_WEBVIEW_REGEX = /FBAN|FBAV|Instagram|WhatsApp|Line\/|Twitter|LinkedInApp|Snapchat|Telegram|MicroMessenger|; wv\)/i;

export function isMobileUserAgent(userAgent: string): boolean {
  return MOBILE_UA_REGEX.test(String(userAgent || ''));
}

export function isInAppWebView(userAgent: string): boolean {
  return IN_APP_WEBVIEW_REGEX.test(String(userAgent || ''));
}

export function isEmbeddedIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function extractFirebaseAuthCode(err: unknown): string {
  if (err && typeof err === 'object') {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' && code.trim()) {
      return code.trim();
    }
    const message = (err as { message?: unknown }).message;
    if (typeof message === 'string') {
      const match = message.match(/auth\/[a-z0-9-]+/i);
      if (match) return match[0].toLowerCase();
    }
  }
  return '';
}

/**
 * Determines whether a failed popup sign-in should automatically fall back
 * to full-page Firebase redirect (safe on top-level mobile/Vercel tabs, never inside iframes).
 */
export function shouldAutoFallbackToRedirect(errorCode: string, isIframe: boolean): boolean {
  if (isIframe) return false;
  return (
    errorCode === 'auth/popup-blocked' ||
    errorCode === 'auth/operation-not-supported-in-this-environment'
  );
}

/**
 * Maps Firebase Auth / Google Sign-In errors into clear, actionable guidance
 * tailored to Vercel custom domains and mobile browsers.
 */
export function classifyDriveAuthError(
  err: unknown,
  options: {
    hostname?: string;
    userAgent?: string;
    isIframe?: boolean;
    firebaseProjectId?: string;
  } = {}
): DriveAuthErrorDiagnosis {
  const code = extractFirebaseAuthCode(err);
  const hostname = String(options.hostname || '').trim();
  const userAgent = String(options.userAgent || '');
  const isIframe = Boolean(options.isIframe);
  const isMobile = isMobileUserAgent(userAgent);
  const inAppBrowser = isInAppWebView(userAgent);
  const projectLabel = options.firebaseProjectId || 'your Firebase project';

  if (inAppBrowser) {
    return {
      code: code || 'in-app-webview',
      title: 'Open in Chrome or Safari',
      message:
        'Google blocks sign-in inside in-app browsers (WhatsApp, Instagram, etc.). Tap the menu and open this link directly in Chrome or Safari.',
      showRedirectOption: false,
      openInExternalBrowser: true,
    };
  }

  if (code === 'auth/unauthorized-domain') {
    return {
      code,
      title: 'Authorize your Vercel domain in Firebase',
      message: hostname
        ? `Add "${hostname}" to Firebase Console → ${projectLabel} → Authentication → Settings → Authorized domains, then tap Sign in with Google again.`
        : `Add this app's Vercel domain to Firebase Console → ${projectLabel} → Authentication → Settings → Authorized domains.`,
      showRedirectOption: false,
      unauthorizedDomain: hostname || undefined,
    };
  }

  if (
    code === 'auth/popup-blocked' ||
    code === 'auth/operation-not-supported-in-this-environment' ||
    code === 'auth/cancelled-popup-request'
  ) {
    return {
      code,
      title: isMobile ? 'Mobile browser blocked the Google popup' : 'Sign-in popup was blocked',
      message: isIframe
        ? 'Allow popups for this page in your browser settings, then tap Sign in with Google again.'
        : 'Use the mobile full-page redirect button below to sign in without a popup.',
      showRedirectOption: !isIframe,
    };
  }

  if (code === 'auth/popup-closed-by-user') {
    return {
      code,
      title: isMobile ? 'Google sign-in popup closed' : 'Sign-in window closed',
      message:
        isMobile && !isIframe
          ? 'Mobile browsers sometimes close OAuth popups early. Try signing in with the full-page redirect button below.'
          : 'Google sign-in was closed before completion. Tap Sign in with Google to try again.',
      showRedirectOption: isMobile && !isIframe,
    };
  }

  if (code === 'auth/web-storage-unsupported' || code === 'auth/missing-initial-state') {
    return {
      code,
      title: 'Browser storage or cookies blocked',
      message:
        'Enable cookies/site data in your mobile browser (and exit Private/Incognito mode), then try Sign in with Google again.',
      showRedirectOption: false,
    };
  }

  const rawMessage =
    err instanceof Error && err.message
      ? err.message
      : 'Google Drive sign-in could not be completed. Please try again.';

  return {
    code: code || 'unknown',
    title: 'Google Drive sign-in failed',
    message: rawMessage,
    showRedirectOption: isMobile && !isIframe,
  };
}
