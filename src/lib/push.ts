import { api } from './api';

export type PushPrefs = { work: boolean; reports: boolean; news: boolean; fun: boolean };
export type PushConfig = { enabled: boolean; publicKey: string | null; devices: number; prefs: PushPrefs };
export type PushSupport = 'ok' | 'unsupported' | 'ios-install';

export function isIOS(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
export function isStandalone(): boolean {
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true;
}

export function pushSupport(): PushSupport {
  const ok = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (ok) return 'ok';
  // iPhone/iPad only allow web push for apps added to the Home Screen (iOS 16.4+).
  return isIOS() && !isStandalone() ? 'ios-install' : 'unsupported';
}

function keyToBytes(base64url: string): Uint8Array {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration('/');
  if (!existing) await navigator.serviceWorker.register('/sw.js');
  return navigator.serviceWorker.ready;
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== 'ok') return null;
  const reg = await navigator.serviceWorker.getRegistration('/');
  return reg ? reg.pushManager.getSubscription() : null;
}

/** Ask permission, subscribe this device and register it with the server. */
export async function enablePush(publicKey: string): Promise<void> {
  if (pushSupport() !== 'ok') throw new Error('This browser does not support notifications.');
  const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (perm !== 'granted') {
    throw new Error(perm === 'denied'
      ? 'Notifications are blocked for this site. Allow them in your browser or phone settings, then try again.'
      : 'Notification permission was not granted.');
  }
  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  const key = keyToBytes(publicKey);
  // Re-subscribe if the server's key changed.
  const current = sub?.options?.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey as ArrayBuffer) : null;
  if (sub && current && (current.length !== key.length || current.some((b, i) => b !== key[i]))) { await sub.unsubscribe(); sub = null; }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key as BufferSource });
  await api('/push/subscribe', { body: { subscription: sub.toJSON() } });
}

export async function disablePush(): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  await api('/push/unsubscribe', { body: { endpoint: sub.endpoint } }).catch(() => {});
  await sub.unsubscribe();
}

/** Keep the server's copy of this device's subscription fresh (called after login). */
export async function syncPushSubscription(): Promise<void> {
  try {
    if (pushSupport() !== 'ok' || Notification.permission !== 'granted') return;
    const sub = await currentSubscription();
    if (sub) await api('/push/subscribe', { body: { subscription: sub.toJSON() } });
  } catch { /* best effort */ }
}
