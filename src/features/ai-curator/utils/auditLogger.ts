import type { AuditLogEntry, AuditAction } from '../types';
import { addAuditLogDB, getAuditLogsForRunDB, getAllAuditLogsDB } from './storage';

export async function addAuditLog(
  curationRunId: string,
  action: AuditAction,
  details: string,
  metadata?: Record<string, unknown>
): Promise<AuditLogEntry> {
  const entry: AuditLogEntry = {
    id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    curationRunId,
    action,
    details,
    metadata,
    timestamp: new Date().toISOString(),
  };
  await addAuditLogDB(entry);
  return entry;
}

export async function getAuditLogsForRun(curationRunId: string): Promise<AuditLogEntry[]> {
  return getAuditLogsForRunDB(curationRunId);
}

export async function getAllAuditLogs(limit = 100): Promise<AuditLogEntry[]> {
  return getAllAuditLogsDB(limit);
}
