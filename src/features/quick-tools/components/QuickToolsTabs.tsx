// file-pro/src/features/quick-tools/components/QuickToolsTabs.tsx
// Front-end: Quick Tools persistent tabbed UI with WAI-ARIA tablist,
// deduplicated tool tabs, real tool icons, and quick-launcher popover.

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { Plus, X, Zap, LayoutGrid } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { getQuickToolPageMeta } from "@/components/layout/toolInfoContent";
import { cn } from "@/lib/utils";
import { QuickToolsHub } from "../QuickToolsHub";
import { getToolById, toolsConfig } from "../config/tools";

import { SqlFormatter } from "../pages/SqlFormatter";
import { UnitConverter } from "../pages/UnitConverter";
import { PromptOptimizer } from "../pages/PromptOptimizer";
import { DuplicateFinder } from "../pages/DuplicateFinder";
import { AudioTranscription } from "../pages/AudioTranscription";
import { CalculatorTool } from "../pages/Calculator";
import { FileConverter } from "../pages/FileConverter";

/** Fixed id for the pinned Tools Hub tab (always first, not closeable). */
const HUB_TAB_ID = "quick-tools-hub";

interface QuickToolTab {
  id: string;
  type: "hub" | "tool";
  toolId?: string;
  name: string;
}

const HUB_TAB: QuickToolTab = {
  id: HUB_TAB_ID,
  type: "hub",
  name: "Tools Hub",
};

function generateTabId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/** Normalize saved tabs: ensure Tools Hub is first and only once; drop extra empty hub tabs. */
function normalizeTabs(saved: QuickToolTab[] | null): QuickToolTab[] {
  if (!saved || !Array.isArray(saved) || saved.length === 0) return [HUB_TAB];
  const rest = saved.filter(
    (t) =>
      t &&
      typeof t.id === "string" &&
      t.id !== HUB_TAB_ID &&
      t.type === "tool" &&
      Boolean(t.toolId),
  );
  return [HUB_TAB, ...rest];
}

export const QuickToolsTabs = () => {
  const [tabs, setTabs] = useState<QuickToolTab[]>(() => {
    try {
      const saved = localStorage.getItem("quick-tools-tabs");
      if (saved) return normalizeTabs(JSON.parse(saved));
    } catch (e) {
      console.error("Failed to load quick tools tabs", e);
    }
    return [HUB_TAB];
  });

  const [activeTabId, setActiveTabId] = useState<string>(() => {
    try {
      const savedTabs = localStorage.getItem("quick-tools-tabs");
      if (savedTabs) {
        const parsed = normalizeTabs(JSON.parse(savedTabs));
        const savedActive = localStorage.getItem("quick-tools-active-tab-id");
        if (savedActive && parsed.some((t) => t.id === savedActive)) {
          return savedActive;
        }
        return parsed[0].id;
      }
    } catch {
      // ignore corrupted storage
    }
    return HUB_TAB_ID;
  });

  const [launcherOpen, setLauncherOpen] = useState(false);
  const launcherRef = useRef<HTMLDivElement>(null);

  // Persist tabs and active tab id
  useEffect(() => {
    try {
      localStorage.setItem("quick-tools-tabs", JSON.stringify(tabs));
    } catch {
      // ignore storage quota errors
    }
  }, [tabs]);

  useEffect(() => {
    try {
      localStorage.setItem("quick-tools-active-tab-id", activeTabId);
    } catch {
      // ignore
    }
  }, [activeTabId]);

  // Close launcher popover on click outside or Escape
  useEffect(() => {
    if (!launcherOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (launcherRef.current && !launcherRef.current.contains(e.target as Node)) {
        setLauncherOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLauncherOpen(false);
    };
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [launcherOpen]);

  /** Close a tab. The pinned Tools Hub (first tab) cannot be closed. */
  const closeTab = useCallback(
    (tabId: string) => {
      if (tabId === HUB_TAB_ID) return;
      setTabs((prev) => {
        if (prev.length <= 1) return prev;
        const currentIndex = prev.findIndex((t) => t.id === tabId);
        const nextTabs = prev.filter((t) => t.id !== tabId);
        if (activeTabId === tabId) {
          const nextIndex = Math.min(currentIndex, nextTabs.length - 1);
          setActiveTabId(nextTabs[Math.max(0, nextIndex)].id);
        }
        return nextTabs;
      });
    },
    [activeTabId],
  );

  /**
   * Open a tool: focuses existing tab for that tool by default to prevent
   * unbounded duplicate tabs. Pass `forceNew: true` (e.g. Shift+Click) to open another instance.
   */
  const openTool = useCallback(
    (toolId: string, toolName: string, options?: { forceNew?: boolean }) => {
      setLauncherOpen(false);
      setTabs((prev) => {
        if (!options?.forceNew) {
          const existing = prev.find(
            (t) => t.type === "tool" && t.toolId === toolId,
          );
          if (existing) {
            setActiveTabId(existing.id);
            return prev;
          }
        }
        const newTab: QuickToolTab = {
          id: generateTabId(),
          type: "tool",
          toolId,
          name: toolName,
        };
        setActiveTabId(newTab.id);
        return [...prev, newTab];
      });
    },
    [],
  );

  const consumePendingQuickTool = useCallback(() => {
    const payload = sessionStorage.getItem("quick-tools-open-tool");
    if (!payload) return;
    try {
      const parsed = JSON.parse(payload) as { toolId?: string; name?: string };
      sessionStorage.removeItem("quick-tools-open-tool");
      if (parsed.toolId && parsed.name) {
        openTool(parsed.toolId, parsed.name);
      }
    } catch (e) {
      console.error("Failed to open quick tool from sidebar", e);
      sessionStorage.removeItem("quick-tools-open-tool");
    }
  }, [openTool]);

  useEffect(() => {
    consumePendingQuickTool();
  }, [consumePendingQuickTool]);

  useEffect(() => {
    const handleQuickToolOpen = (event: CustomEvent) => {
      if (!event.detail?.toolId || !event.detail?.name) return;
      openTool(event.detail.toolId, event.detail.name);
    };

    window.addEventListener(
      "filepro:quick-tools-open",
      handleQuickToolOpen as EventListener,
    );
    return () =>
      window.removeEventListener(
        "filepro:quick-tools-open",
        handleQuickToolOpen as EventListener,
      );
  }, [openTool]);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? HUB_TAB;
  const activeToolMeta = getToolById(activeTab.toolId);
  const pageMeta = getQuickToolPageMeta(activeTab);

  const openToolIds = useMemo(
    () =>
      new Set(
        tabs
          .filter((t) => t.type === "tool" && t.toolId)
          .map((t) => t.toolId as string),
      ),
    [tabs],
  );

  const handleTabKeyDown = (e: React.KeyboardEvent, index: number) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      const next = tabs[(index + 1) % tabs.length];
      setActiveTabId(next.id);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      const prev = tabs[(index - 1 + tabs.length) % tabs.length];
      setActiveTabId(prev.id);
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveTabId(tabs[0].id);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveTabId(tabs[tabs.length - 1].id);
    }
  };

  const renderTool = (toolId: string) => {
    switch (toolId) {
      case "sql-formatter":
        return <SqlFormatter />;
      case "unit-converter":
        return <UnitConverter />;
      case "prompt-optimizer":
        return <PromptOptimizer />;
      case "duplicate-finder":
        return <DuplicateFinder />;
      case "audio-transcription":
        return <AudioTranscription />;
      case "calculator":
        return <CalculatorTool />;
      case "file-converter":
        return <FileConverter />;
      default:
        return (
          <QuickToolsHub onOpenTool={openTool} openToolIds={openToolIds} />
        );
    }
  };

  return (
    <div className="flex flex-col h-full bg-background text-foreground">
      <PageHeader
        icon={activeToolMeta?.icon ?? Zap}
        title={pageMeta.title}
        subtitle={pageMeta.subtitle}
        info={pageMeta.info}
        toolId={
          activeTab.type === "tool" && activeTab.toolId
            ? `quick-tool:${activeTab.toolId}`
            : "quick-tools"
        }
      />

      {/* WAI-ARIA Tab Bar */}
      <div className="flex items-center gap-1.5 px-3 py-1.5 border-b border-border bg-card/40 backdrop-blur-sm">
        <div
          role="tablist"
          aria-label="Open Quick Tools"
          className="flex items-center gap-1 flex-1 overflow-x-auto scrollbar-hide"
        >
          {tabs.map((tab, index) => {
            const isSelected = activeTabId === tab.id;
            const toolMeta = getToolById(tab.toolId);
            const TabIcon = tab.type === "hub" ? LayoutGrid : (toolMeta?.icon ?? Zap);
            const isCloseable = tabs.length > 1 && tab.id !== HUB_TAB_ID;

            return (
              <div
                key={tab.id}
                className={cn(
                  "group relative flex items-center rounded-lg border transition-all duration-150 shrink-0 max-w-[200px]",
                  isSelected
                    ? "bg-primary/10 text-primary border-primary/30 shadow-xs"
                    : "bg-transparent text-muted-foreground border-transparent hover:bg-muted/70 hover:text-foreground",
                )}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  onClick={() => setActiveTabId(tab.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, index)}
                  className={cn(
                    "flex items-center gap-2 py-1.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg min-w-0",
                    isCloseable ? "pl-3 pr-1.5" : "px-3",
                  )}
                >
                  <TabIcon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{tab.name}</span>
                </button>

                {isCloseable && (
                  <button
                    type="button"
                    aria-label={`Close ${tab.name}`}
                    onClick={() => closeTab(tab.id)}
                    className={cn(
                      "mr-1.5 p-0.5 rounded transition-opacity shrink-0 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isSelected
                        ? "opacity-70 hover:opacity-100 hover:bg-primary/20"
                        : "opacity-0 group-hover:opacity-70 hover:opacity-100 hover:bg-muted",
                    )}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Quick Launcher Popover */}
        <div ref={launcherRef} className="relative shrink-0">
          <button
            type="button"
            aria-label="Open a quick tool"
            aria-expanded={launcherOpen}
            aria-haspopup="menu"
            onClick={() => setLauncherOpen((prev) => !prev)}
            className="p-1.5 rounded-lg text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            title="Open tool"
          >
            <Plus className="h-4 w-4" />
          </button>

          {launcherOpen && (
            <div
              role="menu"
              aria-label="Launch quick tool"
              className="absolute right-0 top-full mt-1.5 w-60 rounded-xl border border-border bg-popover text-popover-foreground shadow-lg p-1.5 z-50"
            >
              <div className="px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground">
                Open Quick Tool (Shift+Click for new tab)
              </div>
              {toolsConfig.map((tool) => {
                const Icon = tool.icon;
                const alreadyOpen = openToolIds.has(tool.id);
                return (
                  <button
                    key={tool.id}
                    type="button"
                    role="menuitem"
                    onClick={(e) =>
                      openTool(tool.id, tool.name, { forceNew: e.shiftKey })
                    }
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-accent hover:text-accent-foreground transition-colors"
                  >
                    <Icon className="h-4 w-4 text-primary shrink-0" />
                    <span className="truncate flex-1">{tool.name}</span>
                    {alreadyOpen && (
                      <span className="text-[10px] font-medium text-primary">
                        Open
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Persistent Tab Panels — keep mounted so state & running jobs survive tab switches */}
      <div className="flex-1 overflow-hidden relative flex flex-col min-h-0">
        {tabs.map((tab) => {
          const isActive = tab.id === activeTab.id;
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
              {tab.type === "hub" ? (
                <QuickToolsHub
                  onOpenTool={openTool}
                  openToolIds={openToolIds}
                />
              ) : (
                renderTool(tab.toolId || "")
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
