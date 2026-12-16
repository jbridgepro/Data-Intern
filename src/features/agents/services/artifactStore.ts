/**
 * Versioned Artifact store for Bots & Missions (OpenBot pattern).
 * Bots publish reports, plans, SQL, CSV, JSON, or code with full version history and disk export.
 */

import { save } from '@tauri-apps/plugin-dialog';
import { writeTextFile } from '@tauri-apps/plugin-fs';

const STORAGE_KEY = 'filepro-bot-artifacts-v1';
const MAX_ARTIFACTS = 100;

export type ArtifactKind = 'markdown' | 'json' | 'csv' | 'sql' | 'code' | 'plan';

export interface ArtifactVersion {
  version: number;
  content: string;
  summary?: string;
  createdAt: number;
}

export interface BotArtifact {
  id: string;
  title: string;
  kind: ArtifactKind;
  botId: string;
  botName: string;
  missionId?: string;
  versions: ArtifactVersion[];
  createdAt: number;
  updatedAt: number;
}

type ArtifactListener = (artifacts: BotArtifact[]) => void;

const KIND_EXT: Record<ArtifactKind, string> = {
  markdown: 'md',
  json: 'json',
  csv: 'csv',
  sql: 'sql',
  code: 'txt',
  plan: 'md',
};

class ArtifactStore {
  private artifacts: BotArtifact[] = [];
  private listeners = new Set<ArtifactListener>();

  constructor() {
    this.load();
  }

  private load() {
    if (typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) this.artifacts = parsed;
      }
    } catch {
      this.artifacts = [];
    }
  }

  private save() {
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.artifacts.slice(0, MAX_ARTIFACTS)));
      } catch {
        // ignore quota errors
      }
    }
    this.notify();
  }

  private notify() {
    const snap = [...this.artifacts];
    for (const l of this.listeners) l(snap);
  }

  subscribe(listener: ArtifactListener): () => void {
    this.listeners.add(listener);
    listener([...this.artifacts]);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getAll(): BotArtifact[] {
    return [...this.artifacts].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  getById(id: string): BotArtifact | undefined {
    return this.artifacts.find((a) => a.id === id);
  }

  publish(input: {
    artifactId?: string;
    title: string;
    kind: ArtifactKind;
    content: string;
    summary?: string;
    botId: string;
    botName: string;
    missionId?: string;
  }): BotArtifact {
    const now = Date.now();
    if (input.artifactId) {
      const existing = this.artifacts.find((a) => a.id === input.artifactId);
      if (existing) {
        const nextVersion = existing.versions.length + 1;
        existing.title = input.title || existing.title;
        existing.kind = input.kind || existing.kind;
        existing.versions.push({
          version: nextVersion,
          content: input.content,
          summary: input.summary,
          createdAt: now,
        });
        existing.updatedAt = now;
        this.save();
        return existing;
      }
    }

    const artifact: BotArtifact = {
      id: `art-${now}-${Math.random().toString(36).slice(2, 7)}`,
      title: input.title.trim() || 'Untitled Artifact',
      kind: input.kind,
      botId: input.botId,
      botName: input.botName,
      missionId: input.missionId,
      versions: [
        {
          version: 1,
          content: input.content,
          summary: input.summary,
          createdAt: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };
    this.artifacts.unshift(artifact);
    this.save();
    return artifact;
  }

  remove(id: string) {
    this.artifacts = this.artifacts.filter((a) => a.id !== id);
    this.save();
  }

  async exportToDisk(artifact: BotArtifact, versionNumber?: number): Promise<string | null> {
    const v =
      (versionNumber
        ? artifact.versions.find((item) => item.version === versionNumber)
        : artifact.versions[artifact.versions.length - 1]) ?? artifact.versions[0];
    if (!v) return null;

    const safeName = artifact.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'artifact';
    const ext = KIND_EXT[artifact.kind] || 'txt';

    const targetPath = await save({
      defaultPath: `${safeName}-v${v.version}.${ext}`,
      title: `Save ${artifact.title}`,
    });
    if (!targetPath) return null;
    await writeTextFile(targetPath, v.content);
    return targetPath;
  }
}

export const artifactStore = new ArtifactStore();
