/**
 * File path: ./src/features/find-replace/FindReplace.tsx
 *
 * Front-end: Main component for Find and Replace functionality.
 * Features atomic replace with backup sessions, one-click Undo, diff/deletion
 * preview in an accessible dialog, keyboard navigation, and semantic theming.
 */

import { useState, useCallback, useEffect, useMemo } from "react";
import { FindToolbar } from "./components/FindToolbar";
import { FindActions } from "./components/FindActions";
import { ResultsPreview } from "./components/ResultsPreview";
import {
  AlertCircle,
  Search,
  RotateCcw,
  Undo2,
  RefreshCw,
  CheckCircle2,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { findReplaceInfo } from "@/components/layout/toolInfoContent";
import { Button } from "@/components/ui/button";
import { open } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import {
  useFindReplace,
  type LastReplaceSummary,
} from "./context/FindReplaceContext";

interface DiffSample {
  file: string;
  line: number;
  before: string;
  after: string;
}

export const FindReplace = () => {
  const {
    selectedPath,
    setSelectedPath,
    searchQuery,
    setSearchQuery,
    replaceQuery,
    setReplaceQuery,
    options,
    setOptions,
    results,
    isSearching,
    searchStats,
    statusMessage,
    searchError,
    hasSearched,
    searchDuration,
    searchId,
    searchHistory,
    clearSearchHistory,
    selectedMatches,
    toggleMatchSelection,
    toggleFileSelection,
    selectAllMatches,
    clearSelection,
    lastReplace,
    setLastReplace,
    startSearch,
    stopSearch,
    clearResults,
  } = useFindReplace();

  const [showReplaceConfirm, setShowReplaceConfirm] = useState(false);
  const [createBackup, setCreateBackup] = useState(true);
  const [isReplacing, setIsReplacing] = useState(false);
  const [isUndoing, setIsUndoing] = useState(false);
  const [replacePreview, setReplacePreview] = useState<{
    count: number;
    files: number;
    skippedNonContent: number;
    samples: DiffSample[];
  } | null>(null);

  const [recentPaths, setRecentPaths] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem("find-replace-recent-paths");
      return saved ? (JSON.parse(saved) as string[]) : [];
    } catch {
      return [];
    }
  });

  const [replaceStatus, setReplaceStatus] = useState<string | null>(null);

  useEffect(() => {
    if (selectedPath && !recentPaths.includes(selectedPath)) {
      const updated = [selectedPath, ...recentPaths].slice(0, 10);
      setRecentPaths(updated);
      try {
        localStorage.setItem(
          "find-replace-recent-paths",
          JSON.stringify(updated),
        );
      } catch {
        // ignore
      }
    }
  }, [selectedPath, recentPaths]);

  // Escape closes confirmation modal
  useEffect(() => {
    if (!showReplaceConfirm) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowReplaceConfirm(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showReplaceConfirm]);

  const handleBrowse = async () => {
    try {
      const selected = await open({ directory: true, multiple: false });
      if (selected && typeof selected === "string") {
        setSelectedPath(selected);
      }
    } catch (e) {
      console.error("Failed to browse", e);
    }
  };

  const buildPreviewData = useCallback(
    (targetIds: Set<string>) => {
      const filesToModify = new Set<string>();
      let contentCount = 0;
      let skippedNonContent = 0;
      const samples: DiffSample[] = [];

      results.forEach((res) => {
        res.matches.forEach((m) => {
          const id = `${res.path}:${m.line}:${m.matchIndex}`;
          if (!targetIds.has(id)) return;
          if (m.source !== "content") {
            skippedNonContent += 1;
            return;
          }
          contentCount += 1;
          filesToModify.add(res.path);
          if (samples.length < 5) {
            const idx = m.matchIndexUtf16 ?? m.matchIndex;
            const len = m.lengthUtf16 ?? m.length;
            const before = m.content;
            const after =
              m.content.slice(0, idx) + replaceQuery + m.content.slice(idx + len);
            samples.push({
              file: res.path.split(/[/\\]/).pop() || res.path,
              line: m.line,
              before,
              after,
            });
          }
        });
      });

      return {
        count: contentCount,
        files: filesToModify.size,
        skippedNonContent,
        samples,
      };
    },
    [results, replaceQuery],
  );

  const handleReplaceClick = () => {
    if (selectedMatches.size === 0) return;
    const data = buildPreviewData(selectedMatches);
    if (data.count === 0) {
      setReplaceStatus(
        "Only filename/folder matches are selected. Select content matches to replace text.",
      );
      return;
    }
    setReplacePreview(data);
    setShowReplaceConfirm(true);
  };

  const handleReplaceAll = useCallback(() => {
    selectAllMatches();
    const allContentIds = new Set<string>();
    results.forEach((res) => {
      res.matches.forEach((m) => {
        if (m.source === "content") {
          allContentIds.add(`${res.path}:${m.line}:${m.matchIndex}`);
        }
      });
    });
    if (allContentIds.size === 0) {
      setReplaceStatus("No content matches available to replace.");
      return;
    }
    setReplacePreview(buildPreviewData(allContentIds));
    setShowReplaceConfirm(true);
  }, [results, selectAllMatches, buildPreviewData]);

  const handleReplace = async () => {
    if (selectedMatches.size === 0) return;

    setShowReplaceConfirm(false);
    setIsReplacing(true);

    const matchesByFile = new Map<
      string,
      Array<{
        line: number;
        match_index: number;
        old_text: string;
        new_text: string;
        source: string;
      }>
    >();

    results.forEach((res) => {
      res.matches.forEach((m) => {
        const id = `${res.path}:${m.line}:${m.matchIndex}`;
        if (selectedMatches.has(id) && m.source === "content") {
          if (!matchesByFile.has(res.path)) {
            matchesByFile.set(res.path, []);
          }
          const indexUtf16 = m.matchIndexUtf16 ?? m.matchIndex;
          const lengthUtf16 = m.lengthUtf16 ?? m.length;
          const oldText = m.content.substring(
            indexUtf16,
            indexUtf16 + lengthUtf16,
          );

          matchesByFile.get(res.path)?.push({
            line: m.line,
            match_index: m.matchIndex,
            old_text: oldText,
            new_text: replaceQuery,
            source: m.source,
          });
        }
      });
    });

    const payload = Array.from(matchesByFile.entries()).map(
      ([path, replacements]) => ({ path, replacements }),
    );

    try {
      const report = await invoke<LastReplaceSummary>("replace_in_files", {
        files: payload,
        createBackup,
        replaceOptions: {
          useRegex: options.useRegex,
          matchCase: options.matchCase,
          wholeWord: options.wholeWord,
          searchQuery,
          preserveCase: options.preserveCase ?? false,
        },
      });

      setLastReplace(report);
      setReplaceStatus(
        `Done — replaced ${report.matchesReplaced} match${report.matchesReplaced !== 1 ? "es" : ""} in ${report.filesModified} file${report.filesModified !== 1 ? "s" : ""}${
          report.matchesSkipped > 0 ? ` (${report.matchesSkipped} skipped)` : ""
        }`,
      );
      clearSelection();
    } catch (e) {
      setReplaceStatus(`Error: Replace failed — ${String(e)}`);
    } finally {
      setIsReplacing(false);
    }
  };

  const handleUndoLastReplace = async () => {
    if (!lastReplace?.backupSessionId) return;
    setIsUndoing(true);
    try {
      const restored = await invoke<number>("undo_replace_session", {
        sessionId: lastReplace.backupSessionId,
      });
      setReplaceStatus(
        `Done — restored ${restored} file${restored !== 1 ? "s" : ""} from backup`,
      );
      setLastReplace(null);
    } catch (e) {
      setReplaceStatus(`Error: Undo failed — ${String(e)}`);
    } finally {
      setIsUndoing(false);
    }
  };

  const totalResultCount = useMemo(
    () => results.reduce((acc, r) => acc + r.matches.length, 0),
    [results],
  );
  const contentResultCount = useMemo(
    () =>
      results.reduce(
        (acc, r) => acc + r.matches.filter((m) => m.source === "content").length,
        0,
      ),
    [results],
  );

  const displayStatus = replaceStatus || statusMessage;

  return (
    <div className="flex flex-col h-full bg-background text-foreground">
      <PageHeader
        icon={Search}
        title="Find & Replace"
        subtitle="Search and replace text across files with regex, diff preview, and Undo"
        info={findReplaceInfo}
        toolId="find-replace"
        right={
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              clearResults();
              setSelectedPath("");
              setSearchQuery("");
              setReplaceQuery("");
              setReplaceStatus(null);
              setLastReplace(null);
            }}
            className="text-xs gap-2 text-muted-foreground hover:text-foreground"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </Button>
        }
      />

      <FindToolbar
        currentPath={selectedPath}
        onPathChange={setSelectedPath}
        onBrowse={handleBrowse}
        recentPaths={recentPaths}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        onSearch={startSearch}
        replaceQuery={replaceQuery}
        onReplaceQueryChange={setReplaceQuery}
        matchCase={options.matchCase}
        onToggleMatchCase={() =>
          setOptions({ ...options, matchCase: !options.matchCase })
        }
        useRegex={options.useRegex}
        onToggleUseRegex={() =>
          setOptions({ ...options, useRegex: !options.useRegex })
        }
        wholeWord={options.wholeWord}
        onToggleWholeWord={() =>
          setOptions({ ...options, wholeWord: !options.wholeWord })
        }
        preserveCase={options.preserveCase ?? false}
        onTogglePreserveCase={() =>
          setOptions({ ...options, preserveCase: !options.preserveCase })
        }
        includePattern={options.includePattern}
        onIncludePatternChange={(v) =>
          setOptions({ ...options, includePattern: v })
        }
        excludePattern={options.excludePattern}
        onExcludePatternChange={(v) =>
          setOptions({ ...options, excludePattern: v })
        }
        respectGitignore={options.respectGitignore ?? true}
        onToggleRespectGitignore={() =>
          setOptions({
            ...options,
            respectGitignore: !(options.respectGitignore ?? true),
          })
        }
        includeHidden={options.includeHidden ?? false}
        onToggleIncludeHidden={() =>
          setOptions({ ...options, includeHidden: !options.includeHidden })
        }
        target={options.target}
        onTargetChange={(v) => setOptions({ ...options, target: v })}
        isSearching={isSearching}
        searchHistory={searchHistory}
        onClearSearchHistory={clearSearchHistory}
      />

      {/* Inline Search Error Banner */}
      {searchError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 px-4 py-2 bg-destructive/10 border-b border-destructive/30 text-xs text-destructive"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{searchError}</span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            onClick={() => clearResults()}
            aria-label="Dismiss error"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      )}

      {/* Post-Replace Summary Banner with Undo & Re-run Search */}
      {lastReplace && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-emerald-500/10 border-b border-emerald-500/30 text-xs text-foreground">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>
              Replaced <strong>{lastReplace.matchesReplaced}</strong> match
              {lastReplace.matchesReplaced !== 1 ? "es" : ""} in{" "}
              <strong>{lastReplace.filesModified}</strong> file
              {lastReplace.filesModified !== 1 ? "s" : ""}
              {lastReplace.matchesSkipped > 0 &&
                ` (${lastReplace.matchesSkipped} skipped)`}
              {lastReplace.errors.length > 0 &&
                ` • ${lastReplace.errors.length} error(s)`}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {lastReplace.backupSessionId && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isUndoing}
                onClick={handleUndoLastReplace}
                className="h-7 text-xs gap-1.5"
              >
                <Undo2 className="h-3.5 w-3.5" />
                {isUndoing ? "Restoring..." : "Undo Last Replace"}
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => startSearch()}
              className="h-7 text-xs gap-1.5"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Re-run Search
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={() => setLastReplace(null)}
              aria-label="Dismiss summary"
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      )}

      {/* Results Area */}
      <div className="flex-1 overflow-hidden bg-muted/20 relative">
        <ResultsPreview
          results={results}
          rootPath={selectedPath}
          searchId={searchId}
          onToggleMatch={toggleMatchSelection}
          onToggleFileSelection={toggleFileSelection}
          selectedMatches={selectedMatches}
          searchQuery={searchQuery}
          replaceQuery={replaceQuery}
          hasSearched={hasSearched}
          searchDuration={searchDuration}
        />

        {/* Accessible Replace Confirmation Dialog */}
        {showReplaceConfirm && replacePreview && (
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex items-center justify-center p-4"
            onClick={() => setShowReplaceConfirm(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="confirm-replace-title"
              onClick={(e) => e.stopPropagation()}
              className="bg-card text-card-foreground rounded-xl shadow-2xl border border-border p-6 max-w-lg w-full space-y-4"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5 text-destructive">
                  <AlertCircle className="h-5 w-5" />
                  <h3
                    id="confirm-replace-title"
                    className="text-base font-semibold text-foreground"
                  >
                    Confirm Replace
                  </h3>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={() => setShowReplaceConfirm(false)}
                  aria-label="Close dialog"
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>

              <div className="space-y-2 bg-muted/50 p-3.5 rounded-lg text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Matches:</span>
                  <span className="font-semibold tabular-nums">
                    {replacePreview.count} in {replacePreview.files} file
                    {replacePreview.files !== 1 ? "s" : ""}
                  </span>
                </div>
                <div className="flex justify-between items-center border-t border-border pt-2">
                  <span className="text-muted-foreground">Action:</span>
                  {replaceQuery === "" ? (
                    <span className="font-medium text-xs bg-destructive/15 text-destructive px-2 py-0.5 rounded">
                      Delete matched text (empty replacement)
                    </span>
                  ) : (
                    <span className="font-mono text-xs bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 px-2 py-0.5 rounded max-w-[260px] truncate">
                      {replaceQuery}
                    </span>
                  )}
                </div>
                {replacePreview.skippedNonContent > 0 && (
                  <div className="text-xs text-amber-600 dark:text-amber-400 border-t border-border pt-2">
                    Note: {replacePreview.skippedNonContent} filename/folder
                    match(es) will be skipped (content replacement only).
                  </div>
                )}
              </div>

              {/* Before / After Diff Preview */}
              {replacePreview.samples.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-muted-foreground">
                    Preview ({replacePreview.samples.length} sample
                    {replacePreview.samples.length !== 1 ? "s" : ""}):
                  </p>
                  <div className="max-h-44 overflow-y-auto rounded-lg border border-border bg-background p-2 space-y-2 font-mono text-[11px]">
                    {replacePreview.samples.map((s, idx) => (
                      <div key={idx} className="space-y-0.5">
                        <div className="text-[10px] text-muted-foreground">
                          {s.file}:{s.line}
                        </div>
                        <div className="bg-destructive/10 text-destructive px-1.5 py-0.5 rounded truncate">
                          - {s.before.trim()}
                        </div>
                        <div className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 px-1.5 py-0.5 rounded truncate">
                          + {s.after.trim()}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={createBackup}
                  onChange={(e) => setCreateBackup(e.target.checked)}
                  className="rounded border-border"
                />
                <span>
                  Create session backup for one-click <strong>Undo</strong>
                </span>
              </label>

              <div className="flex gap-2 justify-end pt-1">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowReplaceConfirm(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={isReplacing}
                  onClick={handleReplace}
                >
                  {isReplacing ? "Replacing..." : "Yes, Replace"}
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      <FindActions
        onFindAll={() => startSearch()}
        onReplaceAll={handleReplaceAll}
        onReplaceSelected={handleReplaceClick}
        onStop={stopSearch}
        onSelectAll={selectAllMatches}
        onClearSelection={clearSelection}
        resultCount={totalResultCount}
        contentResultCount={contentResultCount}
        selectedCount={selectedMatches.size}
        fileCount={results.length}
        isSearching={isSearching}
        hasSearched={hasSearched}
        statusMessage={displayStatus}
        searchDuration={searchDuration}
        scannedCount={searchStats.scanned}
      />
    </div>
  );
};
