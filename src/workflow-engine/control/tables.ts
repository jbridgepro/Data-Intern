/**
 * Lightweight structured Tables for workflow state and analytics records.
 * Includes InMemoryTableStore, FileTableStore (JSON-backed), and TableConnector
 * so workflows can insert, query, and update rows natively.
 */

import crypto from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ConnectorError, type Connector } from '../connectors/types.ts';

export type ColumnType = 'string' | 'number' | 'boolean' | 'json';

export interface TableColumn {
  name: string;
  type: ColumnType;
  required?: boolean;
}

export interface TableSchema {
  name: string;
  columns: TableColumn[];
}

export interface TableRow {
  id: string;
  createdAt: string;
  updatedAt: string;
  data: Record<string, unknown>;
}

export interface TableStore {
  defineTable(schema: TableSchema): Promise<void>;
  insertRow(tableName: string, data: Record<string, unknown>): Promise<TableRow>;
  queryRows(tableName: string, filter?: Record<string, unknown>): Promise<TableRow[]>;
  updateRow(tableName: string, rowId: string, patch: Record<string, unknown>): Promise<TableRow>;
}

function validateRowAgainstSchema(schema: TableSchema, data: Record<string, unknown>, isPartial: boolean): void {
  for (const col of schema.columns) {
    const val = data[col.name];
    if (val === undefined || val === null) {
      if (!isPartial && col.required) {
        throw new ConnectorError(`Table "${schema.name}" missing required column "${col.name}".`, { retryable: false });
      }
      continue;
    }
    if (col.type === 'string' && typeof val !== 'string') {
      throw new ConnectorError(`Table "${schema.name}" column "${col.name}" expects string.`, { retryable: false });
    }
    if (col.type === 'number' && typeof val !== 'number') {
      throw new ConnectorError(`Table "${schema.name}" column "${col.name}" expects number.`, { retryable: false });
    }
    if (col.type === 'boolean' && typeof val !== 'boolean') {
      throw new ConnectorError(`Table "${schema.name}" column "${col.name}" expects boolean.`, { retryable: false });
    }
  }
}

export class InMemoryTableStore implements TableStore {
  private readonly schemas = new Map<string, TableSchema>();
  private readonly rows = new Map<string, TableRow[]>();

  async defineTable(schema: TableSchema): Promise<void> {
    this.schemas.set(schema.name, structuredClone(schema));
    if (!this.rows.has(schema.name)) {
      this.rows.set(schema.name, []);
    }
  }

  async insertRow(tableName: string, data: Record<string, unknown>): Promise<TableRow> {
    const schema = this.schemas.get(tableName);
    if (schema) validateRowAgainstSchema(schema, data, false);

    const now = new Date().toISOString();
    const row: TableRow = {
      id: `row_${crypto.randomUUID()}`,
      createdAt: now,
      updatedAt: now,
      data: structuredClone(data),
    };
    const list = this.rows.get(tableName) ?? [];
    list.push(row);
    this.rows.set(tableName, list);
    return structuredClone(row);
  }

  async queryRows(tableName: string, filter?: Record<string, unknown>): Promise<TableRow[]> {
    const list = this.rows.get(tableName) ?? [];
    if (!filter || Object.keys(filter).length === 0) {
      return structuredClone(list);
    }
    return structuredClone(
      list.filter(row =>
        Object.entries(filter).every(([k, expected]) => row.data[k] === expected),
      ),
    );
  }

  async updateRow(tableName: string, rowId: string, patch: Record<string, unknown>): Promise<TableRow> {
    const schema = this.schemas.get(tableName);
    if (schema) validateRowAgainstSchema(schema, patch, true);

    const list = this.rows.get(tableName) ?? [];
    const target = list.find(r => r.id === rowId);
    if (!target) {
      throw new ConnectorError(`Row "${rowId}" not found in table "${tableName}".`, { retryable: false });
    }
    target.data = { ...target.data, ...structuredClone(patch) };
    target.updatedAt = new Date().toISOString();
    return structuredClone(target);
  }
}

export class FileTableStore implements TableStore {
  private readonly directory: string;
  private readonly schemas = new Map<string, TableSchema>();

  constructor(directory: string) {
    this.directory = directory;
  }

  private tablePath(tableName: string): string {
    const safe = tableName.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.directory, `${safe}.table.json`);
  }

  private async readRows(tableName: string): Promise<TableRow[]> {
    try {
      const raw = await readFile(this.tablePath(tableName), 'utf8');
      return JSON.parse(raw) as TableRow[];
    } catch {
      return [];
    }
  }

  private async writeRows(tableName: string, rows: TableRow[]): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    await writeFile(this.tablePath(tableName), `${JSON.stringify(rows, null, 2)}\n`, 'utf8');
  }

  async defineTable(schema: TableSchema): Promise<void> {
    this.schemas.set(schema.name, structuredClone(schema));
  }

  async insertRow(tableName: string, data: Record<string, unknown>): Promise<TableRow> {
    const schema = this.schemas.get(tableName);
    if (schema) validateRowAgainstSchema(schema, data, false);

    const rows = await this.readRows(tableName);
    const now = new Date().toISOString();
    const row: TableRow = {
      id: `row_${crypto.randomUUID()}`,
      createdAt: now,
      updatedAt: now,
      data: structuredClone(data),
    };
    rows.push(row);
    await this.writeRows(tableName, rows);
    return row;
  }

  async queryRows(tableName: string, filter?: Record<string, unknown>): Promise<TableRow[]> {
    const rows = await this.readRows(tableName);
    if (!filter || Object.keys(filter).length === 0) return rows;
    return rows.filter(row => Object.entries(filter).every(([k, expected]) => row.data[k] === expected));
  }

  async updateRow(tableName: string, rowId: string, patch: Record<string, unknown>): Promise<TableRow> {
    const schema = this.schemas.get(tableName);
    if (schema) validateRowAgainstSchema(schema, patch, true);

    const rows = await this.readRows(tableName);
    const target = rows.find(r => r.id === rowId);
    if (!target) {
      throw new ConnectorError(`Row "${rowId}" not found in table "${tableName}".`, { retryable: false });
    }
    target.data = { ...target.data, ...structuredClone(patch) };
    target.updatedAt = new Date().toISOString();
    await this.writeRows(tableName, rows);
    return target;
  }
}

export class TableConnector implements Connector {
  readonly type = 'table' as const;
  private readonly store: TableStore;

  constructor(store: TableStore) {
    this.store = store;
  }

  async execute(action: string, params: Record<string, unknown>): Promise<unknown> {
    const table = String(params.table ?? '').trim();
    if (!table) {
      throw new ConnectorError('Table connector requires a "table" param.', { retryable: false });
    }

    if (action === 'insert') {
      const data = params.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new ConnectorError('Table insert requires a "data" object.', { retryable: false });
      }
      return this.store.insertRow(table, data as Record<string, unknown>);
    }

    if (action === 'query') {
      const filter =
        params.filter && typeof params.filter === 'object' && !Array.isArray(params.filter)
          ? (params.filter as Record<string, unknown>)
          : undefined;
      const rows = await this.store.queryRows(table, filter);
      return { count: rows.length, rows };
    }

    if (action === 'update') {
      const rowId = String(params.rowId ?? '').trim();
      const patch = params.patch;
      if (!rowId || !patch || typeof patch !== 'object' || Array.isArray(patch)) {
        throw new ConnectorError('Table update requires "rowId" and "patch" object.', { retryable: false });
      }
      return this.store.updateRow(table, rowId, patch as Record<string, unknown>);
    }

    throw new ConnectorError(`Unknown table action "${action}". Use insert, query, or update.`, {
      retryable: false,
    });
  }
}
