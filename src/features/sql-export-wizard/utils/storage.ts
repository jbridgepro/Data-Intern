/**
 * File path: src/features/sql-export-wizard/utils/storage.ts
 *
 * Manages SQL Wizard connection metadata, export/import presets, and activity in localStorage.
 * Passwords are NEVER stored in localStorage — they are saved/deleted in Rust `sql_vault`.
 */

import { invoke } from "@tauri-apps/api/core";
import {
  ActivityEntry,
  DatabaseConnection,
  ExportTemplate,
  ImportTemplate,
} from "../types";

const STORAGE_KEYS = {
  CONNECTIONS: "sql-wizard-connections",
  EXPORT_TEMPLATES: "sql-wizard-export-templates",
  IMPORT_TEMPLATES: "sql-wizard-import-templates",
  ACTIVITY: "sql-wizard-activity",
};

function safeParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function getConnections(): DatabaseConnection[] {
  const list = safeParse<DatabaseConnection[]>(
    localStorage.getItem(STORAGE_KEYS.CONNECTIONS),
    [],
  );
  return list.map((c) => ({
    ...c,
    password: undefined,
  }));
}

export function saveConnection(connection: DatabaseConnection): void {
  const existing = getConnections();
  const passwordToVault = connection.password;

  if (passwordToVault && passwordToVault.length > 0) {
    invoke("sql_vault_save_password", {
      connectionId: connection.id,
      password: passwordToVault,
    }).catch((err) => console.error("Failed to save SQL password to vault:", err));
  }

  const sanitized: DatabaseConnection = {
    ...connection,
    password: undefined,
  };

  const idx = existing.findIndex((c) => c.id === connection.id);
  if (idx >= 0) {
    existing[idx] = sanitized;
  } else {
    existing.push(sanitized);
  }
  localStorage.setItem(STORAGE_KEYS.CONNECTIONS, JSON.stringify(existing));
}

export function deleteConnection(id: string): void {
  const existing = getConnections().filter((c) => c.id !== id);
  localStorage.setItem(STORAGE_KEYS.CONNECTIONS, JSON.stringify(existing));
  invoke("sql_vault_delete_password", { connectionId: id }).catch(() => {});
}

export function getTemplates(): ExportTemplate[] {
  return safeParse<ExportTemplate[]>(
    localStorage.getItem(STORAGE_KEYS.EXPORT_TEMPLATES),
    [],
  );
}

export function saveTemplate(template: ExportTemplate): void {
  const existing = getTemplates();
  const idx = existing.findIndex((t) => t.id === template.id);
  if (idx >= 0) {
    existing[idx] = template;
  } else {
    existing.push(template);
  }
  localStorage.setItem(STORAGE_KEYS.EXPORT_TEMPLATES, JSON.stringify(existing));
}

export function deleteTemplate(id: string): void {
  const existing = getTemplates().filter((t) => t.id !== id);
  localStorage.setItem(STORAGE_KEYS.EXPORT_TEMPLATES, JSON.stringify(existing));
}

export function getImportTemplates(): ImportTemplate[] {
  return safeParse<ImportTemplate[]>(
    localStorage.getItem(STORAGE_KEYS.IMPORT_TEMPLATES),
    [],
  );
}

export function saveImportTemplate(template: ImportTemplate): void {
  const existing = getImportTemplates();
  const idx = existing.findIndex((t) => t.id === template.id);
  if (idx >= 0) {
    existing[idx] = template;
  } else {
    existing.push(template);
  }
  localStorage.setItem(STORAGE_KEYS.IMPORT_TEMPLATES, JSON.stringify(existing));
}

export function deleteImportTemplate(id: string): void {
  const existing = getImportTemplates().filter((t) => t.id !== id);
  localStorage.setItem(STORAGE_KEYS.IMPORT_TEMPLATES, JSON.stringify(existing));
}

export function getActivityEntries(): ActivityEntry[] {
  return safeParse<ActivityEntry[]>(
    localStorage.getItem(STORAGE_KEYS.ACTIVITY),
    [],
  );
}

export function addActivityEntry(
  entry: Omit<ActivityEntry, "id" | "timestamp"> & {
    id?: string;
    timestamp?: string;
  },
): ActivityEntry {
  const next: ActivityEntry = {
    type: entry.type,
    title: entry.title,
    detail: entry.detail,
    status: entry.status,
    id:
      entry.id ||
      (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`),
    timestamp: entry.timestamp || new Date().toISOString(),
  };
  const updated = [next, ...getActivityEntries()].slice(0, 50);
  localStorage.setItem(STORAGE_KEYS.ACTIVITY, JSON.stringify(updated));
  return next;
}

export function saveActivityEntries(entries: ActivityEntry[]): void {
  localStorage.setItem(STORAGE_KEYS.ACTIVITY, JSON.stringify(entries));
}

export function clearActivityEntries(): void {
  localStorage.removeItem(STORAGE_KEYS.ACTIVITY);
}
