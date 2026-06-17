import { useState, useCallback, useEffect } from 'react';
import {
  runCuration, cancelCuration, loadSettings, loadSettingsAsync, saveSettings,
  getSavedRuns, applyCurationResults, getRunById, updateRun, rerunCurationOnSelected,
  classifyError,
  type CurationProgress,
} from '../utils/aiCurator';
import { addAuditLog, getAuditLogsForRun } from '../utils/auditLogger';
import { getAllNotifications, getUnreadNotificationCount, markNotificationRead } from '../utils/notificationUtil';
import { migrateFromLocalStorage } from '../utils/migration';
import type {
  CurationRun, CuratorSettings, CurationMode, ServiceType,
  CuratedFile, AuditLogEntry, CurationNotification, StaffDecision, CurationError,
} from '../types';

export function useAICurator() {
  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState<CurationProgress | null>(null);
  const [currentRun, setCurrentRun] = useState<CurationRun | null>(null);
  const [pastRuns, setPastRuns] = useState<CurationRun[]>([]);
  const [settings, setSettings] = useState<CuratorSettings>(() => loadSettings());
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [notifications, setNotifications] = useState<CurationNotification[]>([]);
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);
  const [lastError, setLastError] = useState<CurationError | null>(null);

  // Migrate localStorage → IndexedDB on first mount, then hydrate state
  useEffect(() => {
    (async () => {
      await migrateFromLocalStorage();
      const [runs, settingsFromDB, notifs, unread] = await Promise.all([
        getSavedRuns(),
        loadSettingsAsync(),
        getAllNotifications(),
        getUnreadNotificationCount(),
      ]);
      setPastRuns(runs);
      setSettings(settingsFromDB);
      setNotifications(notifs);
      setUnreadNotifCount(unread);
    })();
  }, []);

  // Persist settings changes to IndexedDB
  useEffect(() => { saveSettings(settings); }, [settings]);

  // Refresh past runs and audit logs when currentRun changes
  useEffect(() => {
    (async () => {
      const runs = await getSavedRuns();
      setPastRuns(runs);
      if (currentRun) {
        const logs = await getAuditLogsForRun(currentRun.id);
        setAuditLogs(logs);
      }
    })();
  }, [currentRun]);

  // Listen for in-process notification dispatches
  useEffect(() => {
    const handler = () => {
      (async () => {
        const [notifs, unread] = await Promise.all([
          getAllNotifications(),
          getUnreadNotificationCount(),
        ]);
        setNotifications(notifs);
        setUnreadNotifCount(unread);
      })();
    };
    window.addEventListener('ai-curator-notification', handler);
    return () => window.removeEventListener('ai-curator-notification', handler);
  }, []);

  const startCuration = useCallback(
    async (dirPath: string, mode: CurationMode, serviceType: ServiceType) => {
      if (isRunning) return;
      setIsRunning(true);
      setProgress({ processed: 0, total: 0, stage: 'Starting...', percent: 0 });

      try {
        const run = await runCuration(dirPath, mode, serviceType, (p) => setProgress(p));
        setCurrentRun(run);
        return run;
      } catch (err: unknown) {
        console.error('[AI Curator] Curation failed:', err);
        setLastError(classifyError(err));
      } finally {
        setIsRunning(false);
        setProgress(null);
      }
    },
    [isRunning]
  );

  const cancel = useCallback(() => {
    cancelCuration();
    setIsRunning(false);
  }, []);

  const loadRun = useCallback(async (runId: string) => {
    const run = await getRunById(runId);
    if (run) setCurrentRun(run);
    return run;
  }, []);

  const clearCurrent = useCallback(() => {
    setCurrentRun(null);
    setAuditLogs([]);
  }, []);

  const applyResults = useCallback(
    async (results: CuratedFile[], targetBasePath: string) => {
      return await applyCurationResults(results, targetBasePath,
        (current, total, fileName) => {
          setProgress({
            processed: current, total,
            stage: `Moving ${fileName}...`, currentFile: fileName,
            percent: Math.round((current / total) * 100),
          });
        }
      );
    },
    []
  );

  const rerunSelected = useCallback(
    async (fileAssetIds: string[]) => {
      if (!currentRun || isRunning) return;
      setIsRunning(true);
      try {
        const updated = await rerunCurationOnSelected(currentRun, fileAssetIds, (p) => setProgress(p));
        setCurrentRun(updated);
        return updated;
      } finally {
        setIsRunning(false);
        setProgress(null);
      }
    },
    [currentRun, isRunning]
  );

  const recordStaffDecision = useCallback(
    (assetId: string, decision: StaffDecision, finalFolder?: string) => {
      if (!currentRun) return;
      const updated = { ...currentRun };
      const file = updated.allResults.find(r => r.assetId === assetId);
      if (!file) return;
      file.staffDecision = decision;
      if (finalFolder) file.finalFolder = finalFolder;
      void updateRun(updated);
      setCurrentRun(updated);
      void addAuditLog(currentRun.id, 'staff_modified_recommendation',
        `Staff ${decision} recommendation for ${file.fileName}${finalFolder ? ` → ${finalFolder}` : ''}`);
    },
    [currentRun]
  );

  const bulkDecide = useCallback(
    (assetIds: string[], decision: StaffDecision) => {
      if (!currentRun) return;
      const updated = { ...currentRun };
      for (const assetId of assetIds) {
        const file = updated.allResults.find(r => r.assetId === assetId);
        if (file) file.staffDecision = decision;
      }
      void updateRun(updated);
      setCurrentRun(updated);
      void addAuditLog(currentRun.id, 'staff_modified_recommendation',
        `Bulk ${decision} applied to ${assetIds.length} files`);
    },
    [currentRun]
  );

  const updateFileTags = useCallback(
    (assetId: string, tags: string[]) => {
      if (!currentRun) return;
      const updated = { ...currentRun };
      const file = updated.allResults.find(r => r.assetId === assetId);
      if (!file) return;
      file.reasonTags = tags;
      void updateRun(updated);
      setCurrentRun(updated);
      void addAuditLog(currentRun.id, 'staff_modified_recommendation',
        `Staff updated tags for ${file.fileName} to [${tags.join(', ')}]`);
    },
    [currentRun]
  );

  const markNotificationReadById = useCallback(async (notifId: string) => {
    await markNotificationRead(notifId);
    const [notifs, unread] = await Promise.all([getAllNotifications(), getUnreadNotificationCount()]);
    setNotifications(notifs);
    setUnreadNotifCount(unread);
  }, []);

  const clearError = useCallback(() => setLastError(null), []);

  return {
    isRunning, progress, currentRun, pastRuns, settings, setSettings,
    auditLogs, notifications, unreadNotifCount,
    lastError, clearError,
    startCuration, cancel, loadRun, clearCurrent, applyResults,
    rerunSelected, recordStaffDecision, bulkDecide, updateFileTags,
    markNotificationReadById,
  };
}
