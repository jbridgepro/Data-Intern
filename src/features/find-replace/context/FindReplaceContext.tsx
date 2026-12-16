/**
 * File path: ./src/features/find-replace/context/FindReplaceContext.tsx
 *
 * Front-end: Global context for Find and Replace feature.
 * Manages search state, results, selection, search history, real backend
 * cancellation, error events, Settings defaults, and Undo session tracking.
 */

import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useRef,
  useEffect,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { FileResult, SearchOptions } from "../utils/searchLogic";

interface SearchStats {
  scanned: number;
  found: number;
  truncated?: boolean;
}

interface SearchDonePayload {
  cancelled: boolean;
  truncated: boolean;
  scanned: number;
  found: number;
}

export interface LastReplaceSummary {
  filesModified: number;
  matchesReplaced: number;
  matchesSkipped: number;
  errors: string[];
  backupSessionId: string | null;
}

interface FindReplaceContextType {
  selectedPath: string;
  setSelectedPath: (path: string) => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  replaceQuery: string;
  setReplaceQuery: (query: string) => void;
  options: SearchOptions;
  setOptions: (options: SearchOptions) => void;

  results: FileResult[];
  isSearching: boolean;
  searchStats: SearchStats;
  statusMessage: string | null;
  searchError: string | null;
  hasSearched: boolean;
  searchDuration: number | null;
  searchId: string | null;

  searchHistory: string[];
  clearSearchHistory: () => void;

  selectedMatches: Set<string>;
  toggleMatchSelection: (id: string) => void;
  toggleFileSelection: (matchIds: string[], select: boolean) => void;
  selectAllMatches: () => void;
  clearSelection: () => void;

  lastReplace: LastReplaceSummary | null;
  setLastReplace: (summary: LastReplaceSummary | null) => void;

  startSearch: (queryOverride?: string) => Promise<void>;
  stopSearch: () => Promise<void>;
  clearResults: () => void;
}

const FindReplaceContext = createContext<FindReplaceContextType | null>(null);

export const useFindReplace = () => {
  const context = useContext(FindReplaceContext);
  if (!context) {
    throw new Error("useFindReplace must be used within a FindReplaceProvider");
  }
  return context;
};

const MAX_SEARCH_HISTORY = 20;

function safeParseJSON<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function generateSearchId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function getDefaultOptions(): SearchOptions {
  const saved = safeParseJSON<Partial<SearchOptions> | null>(
    localStorage.getItem("fr-options"),
    null,
  );
  const settingsMatchCase = localStorage.getItem("find-replace-match-case") === "true";
  const settingsUseRegex = localStorage.getItem("find-replace-use-regex") === "true";
  const settingsInclude = localStorage.getItem("find-replace-default-include-pattern") || "";

  return {
    matchCase: saved?.matchCase ?? settingsMatchCase,
    useRegex: saved?.useRegex ?? settingsUseRegex,
    wholeWord: saved?.wholeWord ?? false,
    includePattern: saved?.includePattern ?? settingsInclude,
    excludePattern: saved?.excludePattern ?? "",
    target: saved?.target ?? "all",
    respectGitignore: saved?.respectGitignore ?? true,
    includeHidden: saved?.includeHidden ?? false,
    preserveCase: saved?.preserveCase ?? false,
  };
}

export const FindReplaceProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [selectedPath, setSelectedPath] = useState<string>(
    () => localStorage.getItem("fr-path") || "",
  );
  const [searchQuery, setSearchQuery] = useState<string>(
    () => localStorage.getItem("fr-query") || "",
  );
  const [replaceQuery, setReplaceQuery] = useState<string>(
    () => localStorage.getItem("fr-replace") || "",
  );
  const [options, setOptions] = useState<SearchOptions>(getDefaultOptions);
  const [searchHistory, setSearchHistory] = useState<string[]>(() =>
    safeParseJSON<string[]>(localStorage.getItem("fr-search-history"), []),
  );

  const [results, setResults] = useState<FileResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchStats, setSearchStats] = useState<SearchStats>({
    scanned: 0,
    found: 0,
    truncated: false,
  });
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selectedMatches, setSelectedMatches] = useState<Set<string>>(new Set());
  const [hasSearched, setHasSearched] = useState(false);
  const [searchDuration, setSearchDuration] = useState<number | null>(null);
  const [searchId, setSearchId] = useState<string | null>(null);
  const [lastReplace, setLastReplace] = useState<LastReplaceSummary | null>(null);

  const activeSearchIdRef = useRef<string | null>(null);
  const unlistenRef = useRef<(() => void)[]>([]);
  const searchStartTimeRef = useRef<number | null>(null);

  useEffect(() => {
    localStorage.setItem("fr-path", selectedPath);
  }, [selectedPath]);
  useEffect(() => {
    localStorage.setItem("fr-query", searchQuery);
  }, [searchQuery]);
  useEffect(() => {
    localStorage.setItem("fr-replace", replaceQuery);
  }, [replaceQuery]);
  useEffect(() => {
    localStorage.setItem("fr-options", JSON.stringify(options));
  }, [options]);

  const cleanupListeners = useCallback(() => {
    unlistenRef.current.forEach((u) => {
      try {
        u();
      } catch {
        // ignore
      }
    });
    unlistenRef.current = [];
  }, []);

  // Cleanup listeners & cancel active search on unmount
  useEffect(() => {
    return () => {
      if (activeSearchIdRef.current) {
        invoke("cancel_search", { searchId: activeSearchIdRef.current }).catch(() => {});
      }
      cleanupListeners();
    };
  }, [cleanupListeners]);

  const addToSearchHistory = useCallback((query: string) => {
    if (!query.trim()) return;
    setSearchHistory((prev) => {
      const deduped = prev.filter((item) => item !== query);
      const updated = [query, ...deduped].slice(0, MAX_SEARCH_HISTORY);
      try {
        localStorage.setItem("fr-search-history", JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });
  }, []);

  const clearSearchHistory = useCallback(() => {
    setSearchHistory([]);
    localStorage.removeItem("fr-search-history");
  }, []);

  const stopSearch = useCallback(async () => {
    const currentId = activeSearchIdRef.current;
    activeSearchIdRef.current = null;
    cleanupListeners();
    if (currentId) {
      await invoke("cancel_search", { searchId: currentId }).catch(() => {});
    }
    setIsSearching(false);
    if (searchStartTimeRef.current !== null) {
      setSearchDuration(Date.now() - searchStartTimeRef.current);
      searchStartTimeRef.current = null;
    }
    setStatusMessage("Search stopped.");
  }, [cleanupListeners]);

  const startSearch = useCallback(
    async (queryOverride?: string) => {
      const effectiveQuery =
        typeof queryOverride === "string" ? queryOverride : searchQuery;

      if (!selectedPath.trim()) {
        setSearchError("Select a folder to search in first.");
        return;
      }
      if (!effectiveQuery) {
        setSearchError("Enter a search query first.");
        return;
      }

      if (activeSearchIdRef.current) {
        await stopSearch();
      }

      setSearchError(null);
      setIsSearching(true);
      setHasSearched(true);
      setResults([]);
      setSearchStats({ scanned: 0, found: 0, truncated: false });
      setStatusMessage("Searching...");
      setSelectedMatches(new Set());
      setSearchDuration(null);

      searchStartTimeRef.current = Date.now();
      addToSearchHistory(effectiveQuery);

      const newSearchId = generateSearchId();
      activeSearchIdRef.current = newSearchId;
      setSearchId(newSearchId);

      try {
        const unlistenResults = await listen<FileResult[]>(
          `search-results-${newSearchId}`,
          (event) => {
            if (activeSearchIdRef.current !== newSearchId) return;
            setResults((prev) => [...prev, ...event.payload]);
          },
        );

        const unlistenProgress = await listen<SearchStats>(
          `search-progress-${newSearchId}`,
          (event) => {
            if (activeSearchIdRef.current !== newSearchId) return;
            setSearchStats(event.payload);
          },
        );

        const unlistenError = await listen<string>(
          `search-error-${newSearchId}`,
          (event) => {
            if (activeSearchIdRef.current !== newSearchId) return;
            setSearchError(event.payload);
            setStatusMessage(`Error: ${event.payload}`);
          },
        );

        const unlistenDone = await listen<SearchDonePayload>(
          `search-done-${newSearchId}`,
          (event) => {
            if (activeSearchIdRef.current !== newSearchId) return;
            activeSearchIdRef.current = null;
            setIsSearching(false);
            if (searchStartTimeRef.current !== null) {
              setSearchDuration(Date.now() - searchStartTimeRef.current);
              searchStartTimeRef.current = null;
            }
            const payload = event.payload;
            if (payload?.truncated) {
              setStatusMessage(
                `Reached match limit (${payload.found.toLocaleString()} matches). Refine filters for narrower results.`,
              );
            } else {
              setStatusMessage((prev) =>
                prev === "Searching..." ? "Done." : prev,
              );
            }
            cleanupListeners();
          },
        );

        unlistenRef.current.push(
          unlistenResults,
          unlistenProgress,
          unlistenError,
          unlistenDone,
        );

        await invoke("search_filesystem", {
          rootPath: selectedPath,
          query: effectiveQuery,
          options: {
            match_case: options.matchCase,
            use_regex: options.useRegex,
            whole_word: options.wholeWord,
            include_pattern: options.includePattern || null,
            exclude_pattern: options.excludePattern || null,
            target: options.target,
            respect_gitignore: options.respectGitignore ?? true,
            include_hidden: options.includeHidden ?? false,
          },
          searchId: newSearchId,
        });
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : String(error);
        setSearchError(msg);
        setStatusMessage(`Error: ${msg}`);
        setIsSearching(false);
        activeSearchIdRef.current = null;
        if (searchStartTimeRef.current !== null) {
          setSearchDuration(Date.now() - searchStartTimeRef.current);
          searchStartTimeRef.current = null;
        }
        cleanupListeners();
      }
    },
    [
      selectedPath,
      searchQuery,
      options,
      stopSearch,
      addToSearchHistory,
      cleanupListeners,
    ],
  );

  const clearResults = useCallback(() => {
    setResults([]);
    setSearchStats({ scanned: 0, found: 0, truncated: false });
    setStatusMessage(null);
    setSearchError(null);
    setSelectedMatches(new Set());
    setSearchDuration(null);
    setHasSearched(false);
  }, []);

  const toggleMatchSelection = useCallback((id: string) => {
    setSelectedMatches((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleFileSelection = useCallback(
    (matchIds: string[], select: boolean) => {
      setSelectedMatches((prev) => {
        const next = new Set(prev);
        matchIds.forEach((id) => {
          if (select) next.add(id);
          else next.delete(id);
        });
        return next;
      });
    },
    [],
  );

  const selectAllMatches = useCallback(() => {
    const allIds = new Set<string>();
    results.forEach((res) => {
      res.matches.forEach((m) => {
        if (m.source === "content") {
          allIds.add(`${res.path}:${m.line}:${m.matchIndex}`);
        }
      });
    });
    setSelectedMatches(allIds);
  }, [results]);

  const clearSelection = useCallback(() => setSelectedMatches(new Set()), []);

  return (
    <FindReplaceContext.Provider
      value={{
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
      }}
    >
      {children}
    </FindReplaceContext.Provider>
  );
};
