import { getDeviceId } from './indexedDb.ts';

export interface PushPrefs {
  sale_alerts: boolean;
  daily_summary: boolean;
  own_sales: boolean;
}

export interface PushState {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  subscribed: boolean;
  prefs: PushPrefs | null;
  endpoint: string | null;
}

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

/** iPhone only allows web push once the app has been added to the Home Screen. */
export function needsHomeScreenInstall(): boolean {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true;
  return ios && !standalone;
}

function headers(token: string | null): HeadersInit {
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

function urlBase64ToUint8Array(b64: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

async function api<T>(path: string, token: string | null, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { ...headers(token), ...(init?.headers || {}) } });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error || 'Request failed');
  return body;
}

export async function loadPushState(token: string | null): Promise<PushState> {
  if (!pushSupported()) {
    return { supported: false, permission: 'unsupported', subscribed: false, prefs: null, endpoint: null };
  }
  const sub = await currentSubscription();
  const endpoint = sub?.endpoint ?? null;
  let prefs: PushPrefs | null = null;
  let subscribed = false;
  if (endpoint) {
    const status = await api<{ subscribed: boolean; prefs: PushPrefs | null }>(
      `/api/push/status?endpoint=${encodeURIComponent(endpoint)}`,
      token
    );
    subscribed = status.subscribed;
    prefs = status.prefs;
  }
  return { supported: true, permission: Notification.permission, subscribed, prefs, endpoint };
}

export async function enablePush(token: string | null): Promise<void> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notifications are blocked for this site in your phone settings.');
  const { publicKey } = await api<{ publicKey: string }>('/api/push/status', token);
  const reg = await navigator.serviceWorker.ready;
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    }));
  await api('/api/push/subscribe', token, {
    method: 'POST',
    body: JSON.stringify({
      subscription: sub.toJSON(),
      device_id: await getDeviceId(),
      device_label: navigator.userAgent.slice(0, 80),
    }),
  });
}

export async function disablePush(token: string | null): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  await api('/api/push/unsubscribe', token, { method: 'POST', body: JSON.stringify({ endpoint: sub.endpoint }) });
  await sub.unsubscribe();
}

export async function savePushPrefs(token: string | null, endpoint: string, prefs: Partial<PushPrefs>): Promise<PushPrefs> {
  const res = await api<{ prefs: PushPrefs }>('/api/push/prefs', token, {
    method: 'POST',
    body: JSON.stringify({ endpoint, prefs }),
  });
  return res.prefs;
}

export async function sendTestPush(token: string | null, endpoint: string): Promise<void> {
  await api('/api/push/test', token, { method: 'POST', body: JSON.stringify({ endpoint }) });
}
