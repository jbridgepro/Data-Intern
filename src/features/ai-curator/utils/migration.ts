import {
  saveRunDB, addAuditLogDB, addNotificationDB, saveSettingsDB,
} from './storage';
import { DEFAULT_CURATOR_SETTINGS } from '../types';
import type { CurationRun, AuditLogEntry, CurationNotification, CuratorSettings } from '../types';

const MIGRATION_FLAG = 'ai-curator-idb-migrated-v1';

export async function migrateFromLocalStorage(): Promise<void> {
  if (localStorage.getItem(MIGRATION_FLAG)) return;

  const tasks: Promise<void>[] = [];

  // Runs
  try {
    const raw = localStorage.getItem('ai-curator-runs');
    if (raw) {
      const runs: CurationRun[] = JSON.parse(raw);
      tasks.push(...runs.map((r) => saveRunDB(r)));
    }
  } catch {}

  // Audit logs
  try {
    const raw = localStorage.getItem('ai-curator-audit');
    if (raw) {
      const logs: AuditLogEntry[] = JSON.parse(raw);
      tasks.push(...logs.map((l) => addAuditLogDB(l)));
    }
  } catch {}

  // Notifications
  try {
    const raw = localStorage.getItem('ai-curator-notifications');
    if (raw) {
      const notifs: CurationNotification[] = JSON.parse(raw);
      tasks.push(...notifs.map((n) => addNotificationDB(n)));
    }
  } catch {}

  // Settings
  try {
    const raw = localStorage.getItem('ai-curator-settings');
    if (raw) {
      const settings: CuratorSettings = { ...DEFAULT_CURATOR_SETTINGS, ...JSON.parse(raw) };
      tasks.push(saveSettingsDB(settings));
    }
  } catch {}

  await Promise.allSettled(tasks);

  // Clear old localStorage keys
  localStorage.removeItem('ai-curator-runs');
  localStorage.removeItem('ai-curator-audit');
  localStorage.removeItem('ai-curator-notifications');
  localStorage.removeItem('ai-curator-settings');

  localStorage.setItem(MIGRATION_FLAG, '1');
}
