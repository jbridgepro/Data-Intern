/**
 * File path: src/lib/formatBytes.ts
 *
 * Frontend: shared human-readable byte formatting for file sizes.
 */

/** Formats a byte count as B, KB, MB, GB, or TB. */
export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";

  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const unitIndex = Math.floor(Math.log(bytes) / Math.log(k));

  return `${parseFloat((bytes / Math.pow(k, unitIndex)).toFixed(2))} ${sizes[unitIndex]}`;
}

/** Alias used by file-mapper and related features. */
export const formatFileSize = formatBytes;
