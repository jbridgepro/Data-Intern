/**
 * File path: src/features/sql-export-wizard/utils/storage.ts
 *
 * Frontend utility for managing local storage of connections, templates, and activity.
 */

import {
  ActivityEntry,
  DatabaseConnection,
  ExportTemplate,
  ImportTemplate,
} from "../types";
import { encryptPassword, decryptPassword } from "./databaseConnection";

const STORAGE_KEYS = {
  CONNECTIONS: "sql-export-wizard-connections",
  TEMPLATES: "sql-export-wizard-templates",
  IMPORT_TEMPLATES: "sql-export-wizard-import-templates",
  ACTIVITY: "sql-export-wizard-activity",
};

// Connection Storage
export function saveConnection(connection: DatabaseConnection): void {
  const connections = getConnections();
  const existingIndex = connections.findIndex((c) => c.id === connection.id);

  const connectionToSave = {
    ...connection,
    password: connection.password ? encryptPassword(connection.password) : undefined,
  };

  if (existingIndex >= 0) {
    connections[existingIndex] = connectionToSave;
  } else {
    connections.push(connectionToSave);
  }

  localStorage.setItem(STORAGE_KEYS.CONNECTIONS, JSON.stringify(connections));
}

export function getConnections(): DatabaseConnection[] {
  try {
    const data = localStorage.getItem(STORAGE_KEYS.CONNECTIONS);
    if (!data) return [];

    const connections: DatabaseConnection[] = JSON.parse(data);
    return connections.map((conn) => ({
      ...conn,
      password: conn.password ? decryptPassword(conn.password) : undefined,
      lastConnected: conn.lastConnected ? new Date(conn.lastConnected) : undefined,
    }));
  } catch {
    return [];
  }
}

export function deleteConnection(connectionId: string): void {
  const connections = getConnections();
  const filtered = connections.filter((c) => c.id !== connectionId);
  localStorage.setItem(STORAGE_KEYS.CONNECTIONS, JSON.stringify(filtered));
}

export function getConnection(connectionId: string): DatabaseConnection | undefined {
  return getConnections().find((c) => c.id === connectionId);
}

// Template Storage
export function saveTemplate(template: ExportTemplate): void {
  const templates = getTemplates();
  const existingIndex = templates.findIndex((t) => t.id === template.id);

  if (existingIndex >= 0) {
    templates[existingIndex] = template;
  } else {
    templates.push(template);
  }

  localStorage.setItem(STORAGE_KEYS.TEMPLATES, JSON.stringify(templates));
}

export function getTemplates(): ExportTemplate[] {
  try {
    const data = localStorage.getItem(STORAGE_KEYS.TEMPLATES);
    if (!data) return [];

    const templates: ExportTemplate[] = JSON.parse(data);
    return templates.map((t) => ({
      ...t,
      createdAt: new Date(t.createdAt),
      lastUsed: t.lastUsed ? new Date(t.lastUsed) : undefined,
    }));
  } catch {
    return [];
  }
}

export function deleteTemplate(templateId: string): void {
  const templates = getTemplates();
  const filtered = templates.filter((t) => t.id !== templateId);
  localStorage.setItem(STORAGE_KEYS.TEMPLATES, JSON.stringify(filtered));
}

// Import Template Storage
export function saveImportTemplate(template: ImportTemplate): void {
  const templates = getImportTemplates();
  const existingIndex = templates.findIndex((t) => t.id === template.id);

  if (existingIndex >= 0) {
    templates[existingIndex] = template;
  } else {
    templates.push(template);
  }

  localStorage.setItem(STORAGE_KEYS.IMPORT_TEMPLATES, JSON.stringify(templates));
}

export function getImportTemplates(): ImportTemplate[] {
  try {
    const data = localStorage.getItem(STORAGE_KEYS.IMPORT_TEMPLATES);
    if (!data) return [];

    const templates: ImportTemplate[] = JSON.parse(data);
    return templates.map((t) => ({
      ...t,
      createdAt: new Date(t.createdAt),
      lastUsed: t.lastUsed ? new Date(t.lastUsed) : undefined,
    }));
  } catch {
    return [];
  }
}

export function deleteImportTemplate(templateId: string): void {
  const templates = getImportTemplates();
  const filtered = templates.filter((t) => t.id !== templateId);
  localStorage.setItem(STORAGE_KEYS.IMPORT_TEMPLATES, JSON.stringify(filtered));
}

// Activity Timeline Storage
export function getActivityEntries(): ActivityEntry[] {
  try {
    const data = localStorage.getItem(STORAGE_KEYS.ACTIVITY);
    if (!data) return [];

    const entries: ActivityEntry[] = JSON.parse(data);
    return entries
      .filter((entry) => entry && entry.timestamp)
      .sort(
        (a, b) =>
          new Date(b.timestamp).getTime() -
          new Date(a.timestamp).getTime(),
      );
  } catch {
    return [];
  }
}

export function addActivityEntry(entry: ActivityEntry): void {
  const entries = getActivityEntries();
  const updated = [entry, ...entries].slice(0, 30);
  localStorage.setItem(STORAGE_KEYS.ACTIVITY, JSON.stringify(updated));
}

export function clearActivityEntries(): void {
  localStorage.removeItem(STORAGE_KEYS.ACTIVITY);
}
