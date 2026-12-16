/**
 * Pluggable RunHistoryStore for persisting deterministic run records.
 * Includes InMemoryRunHistoryStore (tests/ephemeral) and FileRunHistoryStore
 * (local/self-hosted JSON persistence). Cloud DB adapters implement the same interface.
 */

import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { RunRecord } from '../format/types.ts';

export interface RunHistoryStore {
  save(record: RunRecord): Promise<void>;
  get(runId: string): Promise<RunRecord | undefined>;
  list(workflowId?: string): Promise<RunRecord[]>;
}

export class InMemoryRunHistoryStore implements RunHistoryStore {
  private readonly records = new Map<string, RunRecord>();

  async save(record: RunRecord): Promise<void> {
    this.records.set(record.runId, structuredClone(record));
  }

  async get(runId: string): Promise<RunRecord | undefined> {
    const rec = this.records.get(runId);
    return rec ? structuredClone(rec) : undefined;
  }

  async list(workflowId?: string): Promise<RunRecord[]> {
    const all = [...this.records.values()].map(r => structuredClone(r));
    return workflowId ? all.filter(r => r.workflowId === workflowId) : all;
  }
}

export class FileRunHistoryStore implements RunHistoryStore {
  private readonly directory: string;

  constructor(directory: string) {
    this.directory = directory;
  }

  private filePath(runId: string): string {
    const safeId = runId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.directory, `${safeId}.run.json`);
  }

  async save(record: RunRecord): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    await writeFile(this.filePath(record.runId), `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  }

  async get(runId: string): Promise<RunRecord | undefined> {
    try {
      const text = await readFile(this.filePath(runId), 'utf8');
      return JSON.parse(text) as RunRecord;
    } catch {
      return undefined;
    }
  }

  async list(workflowId?: string): Promise<RunRecord[]> {
    try {
      const files = await readdir(this.directory);
      const records: RunRecord[] = [];
      for (const file of files) {
        if (!file.endsWith('.run.json')) continue;
        const text = await readFile(path.join(this.directory, file), 'utf8');
        const parsed = JSON.parse(text) as RunRecord;
        if (!workflowId || parsed.workflowId === workflowId) {
          records.push(parsed);
        }
      }
      return records.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    } catch {
      return [];
    }
  }
}
