// File path: ./src/features/terminal/components/TerminalTabs.tsx
// Front-end: Persistent multi-tab PTY terminal shell with WAI-ARIA tablist,
// Settings synchronization, Light/Dark themes, font zoom, and tab renaming.

import { useState, useEffect, useCallback, useRef } from "react";
import {
  Terminal as TerminalIcon,
  Plus,
  X,
  Palette,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Pencil,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { terminalInfo } from "@/components/layout/toolInfoContent";
import { TerminalSession } from "./TerminalSession";
import { terminalThemes, getTheme } from "../utils/terminalThemes";
import { loadTheme, saveTheme } from "../utils/terminalStorage";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

interface TerminalTab {
  id: string;
  title: string;
  cwd?: string;
}

function generateId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `term-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function readFontSize(): number {
  try {
    const raw = localStorage.getItem("terminal-font-size");
    const parsed = raw ? parseInt(raw, 10) : 13;
    return Number.isFinite(parsed) && parsed >= 8 && parsed <= 24 ? parsed : 13;
  } catch {
    return 13;
  }
}

function readScrollback(): number {
  try {
    const raw = localStorage.getItem("terminal-scrollback");
    const parsed = raw ? parseInt(raw, 10) : 3000;
    return Number.isFinite(parsed) && parsed >= 100 && parsed <= 20000
      ? parsed
      : 3000;
  } catch {
    return 3000;
  }
}

export const TerminalTabs = () => {
  const [tabs, setTabs] = useState<TerminalTab[]>(() => [
    { id: generateId(), title: "Shell 1" },
  ]);
  const [activeTabId, setActiveTabId] = useState<string>(() => tabs[0].id);

  const [themeId, setThemeId] = useState<string>(() => {
    const saved = loadTheme();
    if (saved) return saved;
    return document.documentElement.classList.contains("dark")
      ? "default"
      : "light";
  });
  const [fontSize, setFontSize] = useState<number>(() => readFontSize());
  const [scrollback, setScrollback] = useState<number>(() => readScrollback());

  const [showThemePicker, setShowThemePicker] = useState(false);
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const themePickerRef = useRef<HTMLDivElement>(null);

  // Sync with Settings page changes via storage event
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === "terminal-theme" && e.newValue) {
        setThemeId(e.newValue);
      } else if (e.key === "terminal-font-size") {
        setFontSize(readFontSize());
      } else if (e.key === "terminal-scrollback") {
        setScrollback(readScrollback());
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  // Close theme popover on click outside or Escape
  useEffect(() => {
    if (!showThemePicker) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        themePickerRef.current &&
        !themePickerRef.current.contains(e.target as Node)
      ) {
        setShowThemePicker(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowThemePicker(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [showThemePicker]);

  const handleThemeChange = useCallback((nextId: string) => {
    setThemeId(nextId);
    saveTheme(nextId);
    setShowThemePicker(false);
  }, []);

  const updateFontSize = useCallback((nextSize: number) => {
    const clamped = Math.max(8, Math.min(24, nextSize));
    setFontSize(clamped);
    try {
      localStorage.setItem("terminal-font-size", String(clamped));
    } catch {
      // ignore
    }
  }, []);

  const addTab = useCallback(() => {
    const activeTab = tabs.find((t) => t.id === activeTabId);
    const newTab: TerminalTab = {
      id: generateId(),
      title: `Shell ${tabs.length + 1}`,
      cwd: activeTab?.cwd,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
  }, [tabs, activeTabId]);

  const closeTab = useCallback(
    (tabId: string) => {
      setTabs((prev) => {
        if (prev.length <= 1) return prev;
        const idx = prev.findIndex((t) => t.id === tabId);
        const next = prev.filter((t) => t.id !== tabId);
        if (activeTabId === tabId) {
          const nextIdx = Math.min(idx, next.length - 1);
          setActiveTabId(next[Math.max(0, nextIdx)].id);
        }
        return next;
      });
    },
    [activeTabId],
  );

  const startRename = (tab: TerminalTab) => {
    setRenameValue(tab.title);
    setRenamingTabId(tab.id);
  };

  /** After Enter or Escape, the keyboard goes back to the tab. */
  const focusTab = (tabId: string) =>
    requestAnimationFrame(() => document.getElementById(`terminal-tab-${tabId}`)?.focus());

  const commitRename = (tabId: string) => {
    const trimmed = renameValue.trim();
    if (trimmed) {
      setTabs((prev) =>
        prev.map((t) => (t.id === tabId ? { ...t, title: trimmed } : t)),
      );
    }
    setRenamingTabId(null);
  };

  // Terminal keyboard shortcuts: Cmd/Ctrl+= zoom in, Cmd/Ctrl+- zoom out, Cmd/Ctrl+0 reset
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod || e.altKey) return;
      if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        updateFontSize(fontSize + 1);
      } else if (e.key === "-") {
        e.preventDefault();
        updateFontSize(fontSize - 1);
      } else if (e.key === "0" && e.shiftKey) {
        e.preventDefault();
        updateFontSize(13);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fontSize, updateFontSize]);

  const activeTheme = getTheme(themeId);

  return (
    <div className="flex flex-col h-full bg-background text-foreground">
      <PageHeader
        icon={TerminalIcon}
        title="Terminal"
        subtitle="Interactive PTY shell with multi-tab sessions, ANSI colors, and search"
        info={terminalInfo}
        toolId="terminal"
        right={
          <div className="flex items-center gap-1">
            {/* Font Zoom Controls */}
            <div className="hidden sm:flex items-center rounded-lg border border-border bg-card/60 px-1 py-0.5">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6 text-muted-foreground hover:text-foreground"
                onClick={() => updateFontSize(fontSize - 1)}
                aria-label="Decrease terminal font size"
                title="Decrease font size"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </Button>
              <span className="px-1.5 text-[11px] font-mono text-muted-foreground min-w-[34px] text-center">
                {fontSize}px
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6 text-muted-foreground hover:text-foreground"
                onClick={() => updateFontSize(fontSize + 1)}
                aria-label="Increase terminal font size"
                title="Increase font size"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </Button>
              {fontSize !== 13 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6 text-muted-foreground hover:text-foreground"
                  onClick={() => updateFontSize(13)}
                  aria-label="Reset terminal font size"
                  title="Reset to 13px"
                >
                  <RotateCcw className="h-3 w-3" />
                </Button>
              )}
            </div>

            {/* Theme Picker Popover */}
            <div ref={themePickerRef} className="relative">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                onClick={() => setShowThemePicker((v) => !v)}
                aria-expanded={showThemePicker}
                aria-haspopup="menu"
                aria-label="Select terminal theme"
              >
                <Palette className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{activeTheme.name}</span>
              </Button>

              {showThemePicker && (
                <div
                  role="menu"
                  aria-label="Terminal themes"
                  className="absolute right-0 top-full mt-1.5 w-56 rounded-xl border border-border bg-popover text-popover-foreground shadow-lg p-1.5 z-50"
                >
                  <div className="px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                    Terminal Theme
                  </div>
                  {Object.values(terminalThemes).map((t) => {
                    const selected = activeTheme.id === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        onClick={() => handleThemeChange(t.id)}
                        className={cn(
                          "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors",
                          selected
                            ? "bg-primary/10 text-primary font-medium"
                            : "hover:bg-accent hover:text-accent-foreground",
                        )}
                      >
                        <span className="flex items-center gap-2 truncate">
                          <span
                            className="h-3.5 w-3.5 rounded-full border border-border shrink-0"
                            style={{ backgroundColor: t.colors.background }}
                          />
                          <span className="truncate">{t.name}</span>
                        </span>
                        <span className="text-[10px] uppercase text-muted-foreground">
                          {t.mode}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        }
      />

      {/* WAI-ARIA Tab Bar */}
      <div className="flex items-center gap-1.5 px-3 py-1.5 border-b border-border bg-card/50">
        <div
          role="tablist"
          aria-label="Terminal sessions"
          className="flex items-center gap-1 flex-1 overflow-x-auto scrollbar-hide"
        >
          {tabs.map((tab, index) => {
            const isSelected = tab.id === activeTabId;
            const isCloseable = tabs.length > 1;
            const isRenaming = renamingTabId === tab.id;

            return (
              <div
                key={tab.id}
                className={cn(
                  "group relative flex items-center rounded-lg border transition-colors shrink-0 max-w-[200px]",
                  isSelected
                    ? "bg-primary/10 text-primary border-primary/30 shadow-xs"
                    : "bg-transparent text-muted-foreground border-transparent hover:bg-muted/70 hover:text-foreground",
                )}
              >
                {isRenaming ? (
                  <input
                    autoFocus
                    onFocus={(e) => e.target.select()}
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onBlur={() => commitRename(tab.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitRename(tab.id);
                      else if (e.key === "Escape") setRenamingTabId(null);
                      else return;
                      focusTab(tab.id);
                    }}
                    aria-label="Rename terminal tab"
                    className="w-28 bg-background text-foreground text-xs px-2 py-1 mx-1 my-0.5 rounded border border-ring"
                  />
                ) : (
                  <button
                    type="button"
                    id={`terminal-tab-${tab.id}`}
                    role="tab"
                    aria-selected={isSelected}
                    tabIndex={isSelected ? 0 : -1}
                    onClick={() => setActiveTabId(tab.id)}
                    onDoubleClick={() => startRename(tab)}
                    onKeyDown={(e) => {
                      // Opening a session puts the keyboard in its shell, so arrows only move
                      // between tabs. Enter or Space opens one.
                      if (e.key === "ArrowRight") {
                        focusTab(tabs[(index + 1) % tabs.length].id);
                      } else if (e.key === "ArrowLeft") {
                        focusTab(tabs[(index - 1 + tabs.length) % tabs.length].id);
                      } else if (e.key === "F2") {
                        startRename(tab);
                      } else return;
                      e.preventDefault();
                    }}
                    title="Double-click or press F2 to rename"
                    className={cn(
                      "flex items-center gap-2 py-1.5 text-xs font-medium rounded-lg min-w-0",
                      isSelected || isCloseable ? "pl-3 pr-1.5" : "px-3",
                    )}
                  >
                    <TerminalIcon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{tab.title}</span>
                  </button>
                )}

                {isSelected && !isRenaming && (
                  <button
                    type="button"
                    aria-label={`Rename ${tab.title}`}
                    title="Rename (F2)"
                    onClick={() => startRename(tab)}
                    className="inline-flex items-center justify-center mr-1 p-0.5 rounded shrink-0 opacity-70 hover:opacity-100 hover:bg-primary/20 focus-visible:opacity-100"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                )}

                {isCloseable && !isRenaming && (
                  <button
                    type="button"
                    aria-label={`Close ${tab.title}`}
                    onClick={() => closeTab(tab.id)}
                    className={cn(
                      "inline-flex items-center justify-center mr-1.5 p-0.5 rounded transition-opacity shrink-0 focus-visible:opacity-100",
                      isSelected
                        ? "opacity-70 hover:opacity-100 hover:bg-primary/20"
                        : "opacity-0 group-hover:opacity-70 group-focus-within:opacity-100 hover-none:opacity-100 hover:opacity-100 hover:bg-muted",
                    )}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <button
          type="button"
          onClick={addTab}
          aria-label="New terminal tab"
          title="New terminal tab"
          className="inline-flex items-center justify-center p-1.5 rounded-lg text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors shrink-0"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>

      {/* Persistent Terminal Panels — all open tabs stay mounted so PTY processes survive switching */}
      <div className="flex-1 min-h-0 relative overflow-hidden flex flex-col">
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              role="tabpanel"
              aria-hidden={!isActive}
              className={cn(
                "flex-1 min-h-0 overflow-hidden",
                isActive ? "flex flex-col" : "hidden",
              )}
            >
              <TerminalSession
                tabId={tab.id}
                isActive={isActive}
                themeId={themeId}
                fontSize={fontSize}
                scrollback={scrollback}
                initialDirectory={tab.cwd}
                onCwdChange={(cwd) =>
                  setTabs((prev) =>
                    prev.map((t) => (t.id === tab.id ? { ...t, cwd } : t)),
                  )
                }
              />
            </div>
          );
        })}
      </div>
    </div>
  );
};
