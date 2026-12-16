/**
 * File path: src/features/sql-export-wizard/utils/databaseConnection.ts
 *
 * Connection validation, parameter building, masked connection string preview,
 * and real multi-DB connection testing via Rust `test_database_connection`.
 */

import { invoke } from "@tauri-apps/api/core";
import { DatabaseConnection, ServerType } from "../types";

export function getDefaultPort(serverType: ServerType): number | undefined {
  switch (serverType) {
    case "mssql":
    case "azure-sql":
      return 1433;
    case "mysql":
      return 3306;
    case "postgresql":
      return 5432;
    case "sqlite":
      return undefined;
  }
}

export function buildConnectionParams(
  connection: Partial<DatabaseConnection>,
  databaseOverride?: string,
) {
  return {
    connectionId: connection.id || null,
    serverType: connection.serverType || "mssql",
    server: connection.server || "",
    port: connection.port ?? getDefaultPort(connection.serverType || "mssql") ?? null,
    database:
      databaseOverride ||
      connection.database ||
      connection.defaultDatabase ||
      null,
    username: connection.username || null,
    password: connection.password || null,
    authentication: connection.authentication || "sql-server",
    trustServerCertificate: connection.trustServerCertificate ?? true,
  };
}

/** Build a safe, masked connection string preview (never exposes plaintext password). */
export function buildConnectionString(
  connection: Partial<DatabaseConnection>,
): string {
  const type = connection.serverType || "mssql";
  if (type === "sqlite") {
    return `sqlite://${connection.database || connection.server || "<select-file.db>"}`;
  }
  const host = connection.server || "localhost";
  const port = connection.port ?? getDefaultPort(type);
  const db = connection.database || connection.defaultDatabase || "";
  const user = connection.username || "";
  const maskedPwd = connection.password ? "••••••••" : "";

  if (type === "postgresql") {
    return `postgresql://${user}${maskedPwd ? `:${maskedPwd}` : ""}@${host}:${port}/${db || "postgres"}`;
  }
  if (type === "mysql") {
    return `mysql://${user}${maskedPwd ? `:${maskedPwd}` : ""}@${host}:${port}/${db}`;
  }
  const parts = [`Server=${host}${port ? `,${port}` : ""}`];
  if (db) parts.push(`Database=${db}`);
  if (connection.authentication === "windows") {
    parts.push("Trusted_Connection=True");
  } else {
    if (user) parts.push(`User Id=${user}`);
    if (maskedPwd) parts.push(`Password=${maskedPwd}`);
  }
  if (connection.trustServerCertificate) {
    parts.push("TrustServerCertificate=True");
  }
  return parts.join(";");
}

export function validateConnection(connection: Partial<DatabaseConnection>): {
  valid: boolean;
  errors: string[];
  error?: string;
} {
  const errors: string[] = [];
  if (!connection.name?.trim()) {
    errors.push("Connection name is required");
  }
  if (connection.serverType === "sqlite") {
    if (!connection.database?.trim() && !connection.server?.trim()) {
      errors.push("SQLite database file path is required");
    }
  } else {
    if (!connection.server?.trim()) {
      errors.push("Server hostname or IP is required");
    }
    if (
      connection.authentication === "sql-server" &&
      !connection.username?.trim()
    ) {
      errors.push("Username is required for SQL authentication");
    }
  }
  return { valid: errors.length === 0, errors, error: errors[0] };
}

export async function testConnection(
  connection: Partial<DatabaseConnection>,
): Promise<{
  success: boolean;
  message: string;
  serverVersion?: string;
}> {
  try {
    const res = await invoke<{
      success: boolean;
      message: string;
      serverVersion?: string;
    }>("test_database_connection", {
      params: buildConnectionParams(connection),
    });
    return res;
  } catch (error: unknown) {
    return {
      success: false,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

// Legacy no-op exports kept only for backwards type compatibility (passwords now live in Rust sql_vault)
export function encryptPassword(password: string): string {
  return password;
}
export function decryptPassword(password: string): string {
  return password;
}
