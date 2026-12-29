import type { SyncConflict } from '../shared/types.ts';
import {
  addConflicts,
  getAllLocalData,
  hydrateFromServerSnapshot,
  markQueueItemFailed,
  removeSyncedQueueItems,
} from './indexedDb.ts';

const MAX_SYNC_ATTEMPTS = 3;
// Small batches keep each request well under Cloudflare's per-request limits (every change costs several queries).
const PUSH_BATCH_SIZE = 5;
// Hiccups on the server's side say nothing about the change itself, so they are retried and never set aside.
// A request that hangs would hold the sync lock forever, so every request is abandoned after this long.
const REQUEST_TIMEOUT_MS = 30_000;
const TRANSIENT_ERROR = /too many|limit|timeout|timed out|overloaded|temporar|network|D1_|internal error|try again/i;

export type SyncStatus = 'online_synced' | 'offline' | 'syncing' | 'pending' | 'error';

export interface SyncResultSummary {
  status: SyncStatus;
  pendingCount: number;
  lastSyncedAt: string | null;
  lastError: string | null;
  newConflicts: SyncConflict[];
  /** Set when the session had expired and was quietly renewed; the app should use it from now on. */
  renewedToken?: string;
}

/** Changes queued while a sync was running are only waiting their turn; only a recorded failure is an error. */
export function queueOutcome(queue: { last_error?: string | null }[]): { status: SyncStatus; lastError: string | null } {
  const failed = queue.find((item) => item.last_error);
  if (failed) return { status: 'error', lastError: failed.last_error ?? null };
  return { status: queue.length > 0 ? 'pending' : 'online_synced', lastError: null };
}

export async function runSyncCycle(
  authToken: string | null,
  isOnline: boolean
): Promise<SyncResultSummary> {
  const local = await getAllLocalData();

  if (!isOnline || !authToken) {
    return {
      status: !isOnline ? 'offline' : local.syncQueue.length > 0 ? 'pending' : 'online_synced',
      pendingCount: local.syncQueue.length,
      lastSyncedAt: null,
      lastError: null,
      newConflicts: [],
    };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${authToken}`,
  };
  let renewedToken: string | undefined;

  // A phone that stays open all day outlives its session token. The cookie can still renew it, so a 401 is
  // answered by renewing once and repeating the request instead of reporting a sync error.
  const authedFetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const send = () => fetch(url, { ...init, headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    const resp = await send();
    if (resp.status !== 401 || renewedToken) return resp;
    const resumed = await fetch('/api/auth/resume', { method: 'POST' }).catch(() => null);
    const session = resumed?.ok ? ((await resumed.json().catch(() => ({}))) as { token?: string }) : {};
    if (!session.token) return resp;
    renewedToken = session.token;
    headers.Authorization = `Bearer ${renewedToken}`;
    return send();
  };

  const newConflicts: SyncConflict[] = [];

  try {
    for (let start = 0; start < local.syncQueue.length; start += PUSH_BATCH_SIZE) {
      const batch = local.syncQueue.slice(start, start + PUSH_BATCH_SIZE);
      const pushResp = await authedFetch('/api/sync/push', {
        method: 'POST',
        body: JSON.stringify({ operations: batch }),
      });

      if (!pushResp.ok) {
        const errData = (await pushResp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || `Sync push failed (${pushResp.status})`);
      }

      const pushData = (await pushResp.json()) as {
        results: Array<{
          client_tx_id: string;
          status: 'applied' | 'duplicate_ignored' | 'conflict_flagged' | 'failed';
          conflict_details?: string;
          error?: string;
        }>;
      };

      const ackedIds: string[] = [];
      const batchConflicts: SyncConflict[] = [];
      for (const r of pushData.results) {
        if (r.status === 'applied' || r.status === 'duplicate_ignored' || r.status === 'conflict_flagged') {
          ackedIds.push(r.client_tx_id);
          if (r.status === 'conflict_flagged' && r.conflict_details) {
            batchConflicts.push({
              id: crypto.randomUUID(),
              client_tx_id: r.client_tx_id,
              product_id: '',
              product_name: 'Inventory Discrepancy',
              expected_qty_or_version: 'Offline version mismatch',
              server_qty: 0,
              details: r.conflict_details,
              detected_at: new Date().toISOString(),
              resolved: false,
            });
          }
        } else {
          const transient = TRANSIENT_ERROR.test(r.error || '');
          const attempts = await markQueueItemFailed(r.client_tx_id, r.error || 'Server rejected operation');
          // A change the server keeps rejecting will never succeed, and it would block every later sync
          // and server refresh. After a few tries, set it aside and tell the owner instead.
          if (!transient && attempts >= MAX_SYNC_ATTEMPTS) {
            ackedIds.push(r.client_tx_id);
            batchConflicts.push({
              id: crypto.randomUUID(),
              client_tx_id: r.client_tx_id,
              product_id: '',
              product_name: 'Change rejected by the server',
              expected_qty_or_version: 'Not applied',
              server_qty: 0,
              details: `${r.error || 'The server rejected this change.'} It was removed from the sync queue so other changes can continue.`,
              detected_at: new Date().toISOString(),
              resolved: false,
            });
          }
        }
      }

      // Remove from pending queue ONLY after explicit server acknowledgement
      await removeSyncedQueueItems(ackedIds);
      if (batchConflicts.length > 0) {
        await addConflicts(batchConflicts);
        newConflicts.push(...batchConflicts);
      }
    }

    // Pull latest central D1/SQLite snapshot
    const pullResp = await authedFetch('/api/sync/pull');
    if (!pullResp.ok) {
      throw new Error(`Sync pull failed (${pullResp.status})`);
    }
    const pullData = await pullResp.json();
    await hydrateFromServerSnapshot(pullData);

    const after = await getAllLocalData();
    return {
      ...queueOutcome(after.syncQueue),
      pendingCount: after.syncQueue.length,
      lastSyncedAt: new Date().toISOString(),
      newConflicts,
      renewedToken,
    };
  } catch (err) {
    const after = await getAllLocalData();
    return {
      status: navigator.onLine ? 'error' : 'offline',
      pendingCount: after.syncQueue.length,
      lastSyncedAt: null,
      lastError:
        err instanceof Error && err.name === 'TimeoutError'
          ? 'The server took too long to answer'
          : err instanceof Error ? err.message : 'Sync failed',
      newConflicts,
      renewedToken,
    };
  }
}
