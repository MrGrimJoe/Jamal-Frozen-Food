import type { SyncConflict } from '../shared/types.ts';
import {
  addConflicts,
  getAllLocalData,
  hydrateFromServerSnapshot,
  markQueueItemFailed,
  removeSyncedQueueItems,
} from './indexedDb.ts';

const MAX_SYNC_ATTEMPTS = 3;

export type SyncStatus = 'online_synced' | 'offline' | 'syncing' | 'pending' | 'error';

export interface SyncResultSummary {
  status: SyncStatus;
  pendingCount: number;
  lastSyncedAt: string | null;
  lastError: string | null;
  newConflicts: SyncConflict[];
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

  const newConflicts: SyncConflict[] = [];

  try {
    if (local.syncQueue.length > 0) {
      const pushResp = await fetch('/api/sync/push', {
        method: 'POST',
        headers,
        body: JSON.stringify({ operations: local.syncQueue }),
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
      for (const r of pushData.results) {
        if (r.status === 'applied' || r.status === 'duplicate_ignored' || r.status === 'conflict_flagged') {
          ackedIds.push(r.client_tx_id);
          if (r.status === 'conflict_flagged' && r.conflict_details) {
            newConflicts.push({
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
          const attempts = await markQueueItemFailed(r.client_tx_id, r.error || 'Server rejected operation');
          // A change the server keeps rejecting will never succeed, and it would block every later sync
          // and server refresh. After a few tries, set it aside and tell the owner instead.
          if (attempts >= MAX_SYNC_ATTEMPTS) {
            ackedIds.push(r.client_tx_id);
            newConflicts.push({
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
      if (newConflicts.length > 0) {
        await addConflicts(newConflicts);
      }
    }

    // Pull latest central D1/SQLite snapshot
    const pullResp = await fetch('/api/sync/pull', { headers });
    if (!pullResp.ok) {
      throw new Error(`Sync pull failed (${pullResp.status})`);
    }
    const pullData = await pullResp.json();
    await hydrateFromServerSnapshot(pullData);

    const after = await getAllLocalData();
    return {
      status: after.syncQueue.length > 0 ? 'error' : 'online_synced',
      pendingCount: after.syncQueue.length,
      lastSyncedAt: new Date().toISOString(),
      lastError: after.syncQueue.length > 0 ? after.syncQueue[0].last_error : null,
      newConflicts,
    };
  } catch (err) {
    const after = await getAllLocalData();
    return {
      status: navigator.onLine ? 'error' : 'offline',
      pendingCount: after.syncQueue.length,
      lastSyncedAt: null,
      lastError: err instanceof Error ? err.message : 'Sync failed',
      newConflicts,
    };
  }
}
