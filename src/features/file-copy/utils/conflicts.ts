/**
 * File: src/features/file-copy/utils/conflicts.ts
 *
 * What to do with an item whose name is already taken in the destination.
 */

export type ConflictResolution = "overwrite" | "skip" | "rename";

export interface Conflict {
  /** Path of the item being copied or moved. */
  path: string;
  name: string;
  isDirectory: boolean;
  /** For a folder: how many files inside would replace existing ones. null if unknown. */
  filesReplaced: number | null;
  /** The name is taken by another selected item, not by one already there. */
  withSelection: boolean;
}

export type ConflictDecisions = Map<string, ConflictResolution>;
