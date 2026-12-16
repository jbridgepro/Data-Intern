/**
 * Unified Workspace & Bot durable memory store + Project Context Container loader.
 * Mirrors Claude Duet's inherited memory and Grok Bot's pinned project context.
 */

import { readTextFile } from '@tauri-apps/plugin-fs';

const STORAGE_KEY = 'filepro-bot-memory-v1';
const MAX_SNIPPET_CHARS = 6_000;
const MAX_CONTEXT_FILES = 5;

export type MemoryScope = 'workspace' | 'bot';
export type MemoryCategory = 'preference' | 'rule' | 'fact' | 'project';

export interface BotMemoryItem {
  id: string;
  scope: MemoryScope;
  botId?: string;
  category: MemoryCategory;
  content: string;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

type MemoryListener = (items: BotMemoryItem[]) => void;

class BotMemoryStore {
  private items: BotMemoryItem[] = [];
  private listeners = new Set<MemoryListener>();

  constructor() {
    this.load();
  }

  private load() {
    if (typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) this.items = parsed;
      }
    } catch {
      this.items = [];
    }
  }

  private save() {
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.items));
      } catch {
        // ignore storage quota errors
      }
    }
    this.notify();
  }

  private notify() {
    const snapshot = [...this.items];
    for (const l of this.listeners) l(snapshot);
  }

  subscribe(listener: MemoryListener): () => void {
    this.listeners.add(listener);
    listener([...this.items]);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getAll(): BotMemoryItem[] {
    return [...this.items].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
  }

  getForBot(botId: string): BotMemoryItem[] {
    return this.getAll().filter((m) => m.scope === 'workspace' || m.botId === botId);
  }

  add(input: {
    scope: MemoryScope;
    botId?: string;
    category: MemoryCategory;
    content: string;
    pinned?: boolean;
  }): BotMemoryItem {
    const now = Date.now();
    const item: BotMemoryItem = {
      id: `bmem-${now}-${Math.random().toString(36).slice(2, 7)}`,
      scope: input.scope,
      botId: input.scope === 'bot' ? input.botId : undefined,
      category: input.category,
      content: input.content.trim(),
      pinned: input.pinned ?? false,
      createdAt: now,
      updatedAt: now,
    };
    this.items.unshift(item);
    this.save();
    return item;
  }

  togglePin(id: string) {
    const idx = this.items.findIndex((m) => m.id === id);
    if (idx === -1) return;
    this.items[idx] = {
      ...this.items[idx],
      pinned: !this.items[idx].pinned,
      updatedAt: Date.now(),
    };
    this.save();
  }

  remove(id: string) {
    this.items = this.items.filter((m) => m.id !== id);
    this.save();
  }

  /** Builds a concise prompt block of workspace + Bot memories for injection into `botRunner`. */
  buildMemoryPromptBlock(botId: string, maxItems = 20): string {
    const relevant = this.getForBot(botId).slice(0, maxItems);
    if (relevant.length === 0) return '';
    const lines = relevant.map(
      (m) => `- [${m.scope}/${m.category}${m.pinned ? '/pinned' : ''}] ${m.content}`,
    );
    return `Durable Workspace & Bot Memory:\n${lines.join('\n')}`;
  }
}

export const botMemoryStore = new BotMemoryStore();

/**
 * Loads bounded text excerpts from a Bot's pinned Project Context Container files.
 */
export async function loadContextContainerSnippets(paths?: string[]): Promise<string> {
  if (!paths || paths.length === 0) return '';
  const blocks: string[] = [];

  for (const filePath of paths.slice(0, MAX_CONTEXT_FILES)) {
    try {
      const text = await readTextFile(filePath);
      const clipped =
        text.length > MAX_SNIPPET_CHARS
          ? `${text.slice(0, MAX_SNIPPET_CHARS)}\n... [truncated]`
          : text;
      blocks.push(`### Context File: ${filePath}\n\`\`\`\n${clipped}\n\`\`\``);
    } catch {
      blocks.push(`### Context Path: ${filePath} (referenced directory or unreadable file)`);
    }
  }

  return blocks.length > 0 ? `Pinned Project Context:\n${blocks.join('\n\n')}` : '';
}
