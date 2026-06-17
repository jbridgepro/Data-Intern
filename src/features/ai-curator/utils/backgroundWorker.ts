import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

export interface ScannedFile {
  path: string;
  name: string;
  size: number;
  extension: string;
  mimeType: string;
  width: number;
  height: number;
  modifiedMs: number;
  simpleHash: string;
  isDuplicate: boolean;
}

export interface ScanProgress {
  scanned: number;
  total: number;
  currentFile: string;
  percent: number;
  stage: string;
}

export interface ScanResult {
  runId: string;
  dirPath: string;
  mode: string;
  serviceType: string;
  files: ScannedFile[];
  total: number;
  duplicateCount: number;
  errorCount: number;
}

export interface CurationCheckpoint {
  runId: string;
  dirPath: string;
  mode: string;
  serviceType: string;
  files: ScannedFile[];
  lastProcessedIndex: number;
  processedAssetIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CostPreview {
  fileCount: number;
  imageCount: number;
  estimatedAiCalls: number;
  estimatedCostCents: number;
}

type OnProgress = (progress: ScanProgress) => void;
type OnStage = (stage: string) => void;
type OnDone = (result: ScanResult) => void;

export interface ScanHandlers {
  onProgress?: OnProgress;
  onStage?: OnStage;
  onDone: OnDone;
}

/**
 * Start a background directory scan via the Tauri worker.
 * Returns an unsubscribe function to clean up event listeners.
 */
export async function startBackgroundScan(
  runId: string,
  dirPath: string,
  mode: string,
  serviceType: string,
  handlers: ScanHandlers
): Promise<() => void> {
  const unlisteners: UnlistenFn[] = [];

  if (handlers.onProgress) {
    const fn = handlers.onProgress;
    unlisteners.push(
      await listen<ScanProgress>(`curator-progress-${runId}`, (e) => fn(e.payload))
    );
  }

  if (handlers.onStage) {
    const fn = handlers.onStage;
    unlisteners.push(
      await listen<string>(`curator-stage-${runId}`, (e) => fn(e.payload))
    );
  }

  unlisteners.push(
    await listen<ScanResult>(`curator-scan-done-${runId}`, (e) => {
      handlers.onDone(e.payload);
      cleanup();
    })
  );

  const cleanup = () => unlisteners.forEach((u) => u());

  await invoke('start_curation_scan', { runId, dirPath, mode, serviceType });

  return cleanup;
}

/** Resume a scan from the last saved checkpoint. */
export async function resumeBackgroundScan(
  runId: string,
  handlers: ScanHandlers
): Promise<() => void> {
  const unlisteners: UnlistenFn[] = [];

  if (handlers.onProgress) {
    const fn = handlers.onProgress;
    unlisteners.push(
      await listen<ScanProgress>(`curator-progress-${runId}`, (e) => fn(e.payload))
    );
  }

  if (handlers.onStage) {
    const fn = handlers.onStage;
    unlisteners.push(
      await listen<string>(`curator-stage-${runId}`, (e) => fn(e.payload))
    );
  }

  const cleanup = () => unlisteners.forEach((u) => u());

  unlisteners.push(
    await listen<ScanResult>(`curator-scan-done-${runId}`, (e) => {
      handlers.onDone(e.payload);
      cleanup();
    })
  );

  await invoke('resume_curation_scan', { runId });

  return cleanup;
}

export async function cancelBackgroundScan(runId: string): Promise<void> {
  await invoke('cancel_curation_scan', { runId });
}

export async function updateCheckpoint(
  runId: string,
  lastProcessedIndex: number,
  processedAssetIds: string[]
): Promise<void> {
  await invoke('update_curation_checkpoint', { runId, lastProcessedIndex, processedAssetIds });
}

export async function getCheckpoint(runId: string): Promise<CurationCheckpoint | null> {
  return invoke<CurationCheckpoint | null>('get_curation_checkpoint', { runId });
}

export async function estimateCost(dirPath: string, mode: string): Promise<CostPreview> {
  return invoke<CostPreview>('estimate_curation_cost', { dirPath, mode });
}
