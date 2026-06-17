import { openDB, type IDBPDatabase } from 'idb';
import type {
  CurationRun, CuratorSettings, AuditLogEntry, CurationNotification,
} from '../types';

const DB_NAME = 'ai-curator';
const DB_VERSION = 1;

type CuratorDB = {
  runs: {
    key: string;
    value: CurationRun;
    indexes: { 'by-created': string };
  };
  thumbnails: {
    key: string; // `${filePath}:${mtime}`
    value: { key: string; blob: Blob; createdAt: number };
  };
  auditLogs: {
    key: string;
    value: AuditLogEntry;
    indexes: { 'by-run': string; 'by-timestamp': string };
  };
  settings: {
    key: string;
    value: { key: string; data: CuratorSettings };
  };
  notifications: {
    key: string;
    value: CurationNotification;
    indexes: { 'by-run': string; 'by-status': string };
  };
};

let dbPromise: Promise<IDBPDatabase<CuratorDB>> | null = null;

function getDB(): Promise<IDBPDatabase<CuratorDB>> {
  if (!dbPromise) {
    dbPromise = openDB<CuratorDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('runs')) {
          const runs = db.createObjectStore('runs', { keyPath: 'id' });
          runs.createIndex('by-created', 'createdAt');
        }
        if (!db.objectStoreNames.contains('thumbnails')) {
          db.createObjectStore('thumbnails', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('auditLogs')) {
          const logs = db.createObjectStore('auditLogs', { keyPath: 'id' });
          logs.createIndex('by-run', 'curationRunId');
          logs.createIndex('by-timestamp', 'timestamp');
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('notifications')) {
          const notifs = db.createObjectStore('notifications', { keyPath: 'id' });
          notifs.createIndex('by-run', 'curationRunId');
          notifs.createIndex('by-status', 'status');
        }
      },
    });
  }
  return dbPromise;
}

// ── Runs ─────────────────────────────────────────────────────────────────────

export async function saveRunDB(run: CurationRun): Promise<void> {
  const db = await getDB();
  await db.put('runs', run);
}

export async function getSavedRunsDB(limit = 50): Promise<CurationRun[]> {
  const db = await getDB();
  const all = await db.getAllFromIndex('runs', 'by-created');
  // newest first
  return all.reverse().slice(0, limit);
}

export async function getRunByIdDB(runId: string): Promise<CurationRun | null> {
  const db = await getDB();
  return (await db.get('runs', runId)) ?? null;
}

export async function deleteRunDB(runId: string): Promise<void> {
  const db = await getDB();
  await db.delete('runs', runId);
}

// ── Settings ─────────────────────────────────────────────────────────────────

export async function saveSettingsDB(settings: CuratorSettings): Promise<void> {
  const db = await getDB();
  await db.put('settings', { key: 'global', data: settings });
}

export async function loadSettingsDB(): Promise<CuratorSettings | null> {
  const db = await getDB();
  const record = await db.get('settings', 'global');
  return record?.data ?? null;
}

// ── Audit Logs ────────────────────────────────────────────────────────────────

export async function addAuditLogDB(entry: AuditLogEntry): Promise<void> {
  const db = await getDB();
  await db.put('auditLogs', entry);
  // Prune to 2000 entries
  const all = await db.getAllFromIndex('auditLogs', 'by-timestamp');
  if (all.length > 2000) {
    const toDelete = all.slice(0, all.length - 2000);
    const tx = db.transaction('auditLogs', 'readwrite');
    await Promise.all(toDelete.map((e) => tx.store.delete(e.id)));
    await tx.done;
  }
}

export async function getAuditLogsForRunDB(curationRunId: string): Promise<AuditLogEntry[]> {
  const db = await getDB();
  return db.getAllFromIndex('auditLogs', 'by-run', curationRunId);
}

export async function getAllAuditLogsDB(limit = 100): Promise<AuditLogEntry[]> {
  const db = await getDB();
  const all = await db.getAllFromIndex('auditLogs', 'by-timestamp');
  return all.reverse().slice(0, limit);
}

// ── Notifications ─────────────────────────────────────────────────────────────

export async function addNotificationDB(notification: CurationNotification): Promise<void> {
  const db = await getDB();
  await db.put('notifications', notification);
  // Prune to 200
  const all = await db.getAll('notifications');
  if (all.length > 200) {
    const sorted = all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const toDelete = sorted.slice(0, all.length - 200);
    const tx = db.transaction('notifications', 'readwrite');
    await Promise.all(toDelete.map((n) => tx.store.delete(n.id)));
    await tx.done;
  }
}

export async function markNotificationReadDB(notificationId: string): Promise<void> {
  const db = await getDB();
  const notif = await db.get('notifications', notificationId);
  if (notif) {
    await db.put('notifications', { ...notif, status: 'read' });
  }
}

export async function getAllNotificationsDB(): Promise<CurationNotification[]> {
  const db = await getDB();
  const all = await db.getAll('notifications');
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getUnreadNotificationCountDB(): Promise<number> {
  const notifications = await getAllNotificationsDB();
  return notifications.filter((n) => n.status !== 'read').length;
}

// ── Thumbnails ────────────────────────────────────────────────────────────────

export async function saveThumbnailDB(filePath: string, mtime: number, blob: Blob): Promise<void> {
  // Enforce max 200KB per thumbnail
  if (blob.size > 200 * 1024) return;
  const db = await getDB();
  const key = `${filePath}:${mtime}`;
  await db.put('thumbnails', { key, blob, createdAt: Date.now() });
}

export async function getThumbnailDB(filePath: string, mtime: number): Promise<Blob | null> {
  const db = await getDB();
  const key = `${filePath}:${mtime}`;
  const record = await db.get('thumbnails', key);
  return record?.blob ?? null;
}

export async function pruneThumbnailsDB(maxEntries = 1000): Promise<void> {
  const db = await getDB();
  const all = await db.getAll('thumbnails');
  if (all.length > maxEntries) {
    const sorted = all.sort((a, b) => a.createdAt - b.createdAt);
    const toDelete = sorted.slice(0, all.length - maxEntries);
    const tx = db.transaction('thumbnails', 'readwrite');
    await Promise.all(toDelete.map((t) => tx.store.delete(t.key)));
    await tx.done;
  }
}
