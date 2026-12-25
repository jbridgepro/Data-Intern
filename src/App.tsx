/**
 * File: src/App.tsx
 *
 * Frontend: Main application component
 * Integrates panel configuration system for UI layout and visibility control
 * Supports resizable and minimizable panels for all major UI sections
 */

import { useState, useEffect } from "react";
import { usePersistentState } from "./hooks/usePersistentState";
import { MainLayout } from "./components/layout/MainLayout";
import { Sidebar } from "./components/layout/Sidebar";
import { FileMapper } from "./features/file-mapper/FileMapper";
import { FileCopy } from "./features/file-copy/FileCopy";
import { FolderCreation } from "./features/folder-creation/FolderCreation";
import { EmptyFiles } from "./features/empty-files/EmptyFiles";
import { Terminal } from "./features/terminal/Terminal";
import { FindReplace } from "./features/find-replace/FindReplace";
import { SQLExportWizard } from "./features/sql-export-wizard/SQLExportWizard";
import { AIFileAssistant } from "./features/ai-assistant/AIFileAssistant";
import { AICurator } from "./features/ai-curator/AICurator";
import { Automations } from "./features/automations/Automations";
import { BotCommandCenter } from "./features/agents/BotCommandCenter";
import { startAutomationScheduler } from "./features/automations/runtime";
import { Settings } from "./features/settings/Settings";
import { AgentSidebar } from "./features/agents/components/AgentSidebar";
import { AgentFloatingButton } from "./features/agents/components/AgentFloatingButton";
import { PanelConfiguration } from "./features/panel-configuration/components/PanelConfiguration";
import {
  DEFAULT_PANEL_SIZES,
  usePanelConfigurationContext,
} from "./features/panel-configuration/contexts/PanelConfigurationContext";
import { ChatPanel } from "./components/panels/ChatPanel";
import { QuickToolsTabs } from "./features/quick-tools/components/QuickToolsTabs";

import { BottomPanel } from "./components/panels/BottomPanel";
import { TitleBar } from "./components/layout/TitleBar";
import { StatusBar } from "./components/layout/StatusBar";
import { ResizablePanel } from "./components/ui/resizable-panel";

import { AgentSelectionProvider } from "./features/agents/contexts/AgentSelectionContext";
import { agentScheduler } from "./features/agents/services/agentScheduler";
import { ChatProvider } from "./features/chat/contexts/ChatContext";
import { AudioTranscriptionProvider } from "./features/quick-tools/contexts/AudioTranscriptionContext";
import { FindReplaceProvider } from "./features/find-replace/context/FindReplaceContext";
import { FavoritesProvider } from "./contexts/FavoritesContext";
import {
  applyThemePreferences,
  loadThemePreferences,
} from "./lib/themePreferences";
import { UpdateChecker } from "./components/common/UpdateChecker";
import { Toaster } from "@/components/ui/toaster";
import { ConfirmHost } from "@/components/ui/confirm";

function App() {
  // Use persistent state for active tab
  const [activeTab, setActiveTab] = usePersistentState(
    "app-active-tab",
    "mapper",
  );

  // When navigating to Settings with a section (e.g. from "Open AI Settings" link), scroll to that section
  const [pendingSettingsSection, setPendingSettingsSection] = useState<
    string | null
  >(null);

  // Panel configuration hook - manages UI visibility, layout, and panel sizes
  const {
    configuration,
    togglePanelVisibility,
    setPanelVisibility,
    setPanelSize,
    togglePanelMinimized,
    setPanelMinimized,
  } = usePanelConfigurationContext();

  // Agent sidebar state - synced with panel configuration
  const [agentSidebarOpen, setAgentSidebarOpen] = useState(() => {
    const saved = localStorage.getItem("agent-sidebar-open");
    return saved === "true";
  });

  const [themeMode, setThemeMode] = useState<"light" | "dark">(() => {
    // 1. Check saved preference
    const saved = localStorage.getItem("theme-mode") as "light" | "dark" | null;
    if (saved) return saved;
    // 2. Check system preference
    if (window.matchMedia("(prefers-color-scheme: dark)").matches) {
      return "dark";
    }
    return "light";
  });

  // Sync agent sidebar with panel configuration visibility
  // This ensures the sidebar state matches the panel configuration
  useEffect(() => {
    setAgentSidebarOpen(configuration.visibility.agents);
  }, [configuration.visibility.agents]);

  // Run scheduled and on-change agents in the background while the app is open
  useEffect(() => {
    agentScheduler.start();
    return () => agentScheduler.stop();
  }, []);

  // Handle manual agent sidebar toggle - updates both state and configuration
  const handleToggleAgentSidebar = () => {
    const newState = !agentSidebarOpen;
    setAgentSidebarOpen(newState);
    setPanelVisibility("agents", newState);
  };

  useEffect(() => {
    // Apply theme to html element
    const root = window.document.documentElement;
    root.classList.remove("light", "dark");
    root.classList.add(themeMode);

    // Persist choice
    localStorage.setItem("theme-mode", themeMode);
  }, [themeMode]);

  useEffect(() => {
    applyThemePreferences(loadThemePreferences());
  }, []);

  useEffect(() => {
    // Persist agent sidebar state
    localStorage.setItem("agent-sidebar-open", agentSidebarOpen.toString());
  }, [agentSidebarOpen]);

  const toggleTheme = () => {
    setThemeMode((prev) => (prev === "light" ? "dark" : "light"));
  };

  // Keyboard shortcuts for panel toggles
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isMac = navigator.platform.toUpperCase().indexOf("MAC") >= 0;
      const modKey = isMac ? e.metaKey : e.ctrlKey;

      // Toggle Agents sidebar: ⌘⇧S / Ctrl+Shift+S
      if (modKey && e.shiftKey && e.key === "S") {
        e.preventDefault();
        togglePanelVisibility("agents");
        return;
      }

      // Toggle Chat panel: ⌘⇧B / Ctrl+Shift+B
      if (modKey && e.shiftKey && e.key === "B") {
        e.preventDefault();
        togglePanelVisibility("chat");
        return;
      }

      // Toggle bottom Panel: ⌘J / Ctrl+J
      if (modKey && !e.shiftKey && e.key === "j") {
        e.preventDefault();
        togglePanelVisibility("panel");
        return;
      }

      // Toggle main Sidebar: ⌘B / Ctrl+B
      if (modKey && !e.shiftKey && e.key === "b") {
        e.preventDefault();
        togglePanelVisibility("sidebar");
        return;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [togglePanelVisibility]);

  // Handle custom navigation events (e.g. from Tool Info "Open AI Settings" link)
  useEffect(() => {
    const handleNavigation = (
      e: CustomEvent<{ tab?: string; section?: string }>,
    ) => {
      if (e.detail?.tab) {
        setActiveTab(e.detail.tab);
        if (e.detail.tab === "settings" && e.detail.section) {
          setPendingSettingsSection(e.detail.section);
        } else {
          setPendingSettingsSection(null);
        }
      }
    };

    window.addEventListener(
      "filepro:navigate",
      handleNavigation as EventListener,
    );
    return () =>
      window.removeEventListener(
        "filepro:navigate",
        handleNavigation as EventListener,
      );
  }, []);

  // Handle URL parameters for navigation
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const toolParam = params.get("tool");
    if (toolParam === "quick-tools") {
      setActiveTab("quick-tools");
    }
  }, [setActiveTab]);

  // Automations with a schedule run while the app is open, whatever page is showing.
  useEffect(() => startAutomationScheduler(), []);

  const renderContent = () => {
    switch (activeTab) {
      case "mapper":
        return <FileMapper />;
      case "copy":
        return <FileCopy />;
      case "folder":
        return <FolderCreation />;
      case "empty":
        return <EmptyFiles />;
      case "terminal":
        return null; // Kept persistently mounted below so PTY sessions survive view switches
      case "find-replace":
        return <FindReplace />;
      case "sql-export":
        return <SQLExportWizard />;
      case "ai-assistant":
        return <AIFileAssistant />;
      case "ai-curator":
        return <AICurator />;
      case "automations":
        return <Automations />;
      case "bot-command-center":
        return <BotCommandCenter />;
      case "settings":
        return (
          <Settings
            themeMode={themeMode}
            toggleTheme={toggleTheme}
            onNavigateToPanelConfig={() => setActiveTab("panel-config")}
            initialSection={pendingSettingsSection ?? undefined}
            onInitialSectionHandled={() => setPendingSettingsSection(null)}
          />
        );
      case "panel-config":
        return (
          <PanelConfiguration
            onNavigateToSettings={() => setActiveTab("settings")}
          />
        );
      case "quick-tools":
        return <QuickToolsTabs />;
      default:
        return <FileMapper />;
    }
  };

  // Determine agent sidebar position and visibility
  const agentSidebarVisible =
    configuration.visibility.agents &&
    configuration.layout.agentSidebarPosition !== "hidden" &&
    agentSidebarOpen;

  // Determine if agent sidebar should be shown based on panel configuration and its own state
  const shouldShowAgentSidebar = agentSidebarVisible;

  return (
    <FindReplaceProvider>
      <FavoritesProvider>
        <AudioTranscriptionProvider>
          <AgentSelectionProvider>
            <ChatProvider>
              <div className="flex h-screen flex-col bg-background font-sans text-foreground overflow-hidden">
                    <a
                      href="#main-content"
                      onClick={(e) => {
                        e.preventDefault();
                        document.getElementById("main-content")?.focus();
                      }}
                      className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[100] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground"
                    >
                      Skip to content
                    </a>
                    {/* Auto-update checker */}
                    <UpdateChecker />
                    <Toaster />
                    <ConfirmHost />
                    {/* Title Bar */}
                    <TitleBar
                      isVisible={configuration.layout.showTitleBar}
                      onSettingsClick={() => setActiveTab("settings")}
                    />

                    <div className="flex flex-1 overflow-hidden min-h-0">
                      {/* Main Content Area */}
                      <div className="flex flex-1 overflow-hidden min-h-0 relative">
                        {/* Main Sidebar - Resizable */}
                        {configuration.visibility.sidebar && (
                          <ResizablePanel
                            size={configuration.panelSizes.sidebar.size}
                            defaultSize={DEFAULT_PANEL_SIZES.sidebar.size}
                            label="sidebar"
                            minSize={configuration.panelSizes.sidebar.minSize}
                            maxSize={configuration.panelSizes.sidebar.maxSize}
                            isMinimized={
                              configuration.panelSizes.sidebar.isMinimized
                            }
                            onSizeChange={(size) =>
                              setPanelSize("sidebar", size)
                            }
                            // Frontend: keep ResizablePanel minimized state in sync with panel configuration
                            // Use the boolean value provided by the resizable panel instead of always toggling.
                            onMinimizeChange={(minimized) =>
                              setPanelMinimized("sidebar", minimized)
                            }
                            direction="right"
                            className="z-50 overflow-visible"
                            renderChildrenWhenMinimized={true}
                          >
                            <Sidebar
                              activeTab={activeTab}
                              setActiveTab={setActiveTab}
                              themeMode={themeMode}
                              toggleTheme={toggleTheme}
                              agentSidebarOpen={agentSidebarOpen}
                              onToggleAgentSidebar={handleToggleAgentSidebar}
                              isMinimized={
                                configuration.panelSizes.sidebar.isMinimized
                              }
                              // Frontend: explicit toggle so sidebar hover/auto-hide tracks configuration correctly
                              onToggleMinimize={() =>
                                setPanelMinimized(
                                  "sidebar",
                                  !configuration.panelSizes.sidebar.isMinimized,
                                )
                              }
                            />
                          </ResizablePanel>
                        )}

                        {/* Agent Sidebar - Left Position - Resizable; render when minimized so AgentSidebar shows its collapsed UI */}
                        {configuration.layout.agentSidebarPosition === "left" &&
                          shouldShowAgentSidebar && (
                            <ResizablePanel
                              size={configuration.panelSizes.agents.size}
                              defaultSize={DEFAULT_PANEL_SIZES.agents.size}
                              label="agents panel"
                              minSize={configuration.panelSizes.agents.minSize}
                              maxSize={configuration.panelSizes.agents.maxSize}
                              isMinimized={
                                configuration.panelSizes.agents.isMinimized
                              }
                              onSizeChange={(size) =>
                                setPanelSize("agents", size)
                              }
                              onMinimizeChange={() =>
                                togglePanelMinimized("agents")
                              }
                              direction="right"
                              className="shrink-0"
                              renderChildrenWhenMinimized={true}
                            >
                              <AgentSidebar
                                isOpen={true}
                                onClose={handleToggleAgentSidebar}
                                position="left"
                                isMinimized={
                                  configuration.panelSizes.agents.isMinimized
                                }
                                onToggleMinimize={() =>
                                  togglePanelMinimized("agents")
                                }
                              />
                            </ResizablePanel>
                          )}

                        {/* Main View Area */}
                        <main
                          id="main-content"
                          tabIndex={-1}
                          className="flex-1 min-w-0 overflow-hidden relative flex flex-col min-h-0 h-full outline-none"
                        >
                          <MainLayout>
                            {/* Keep Terminal mounted so active PTY sessions persist across sidebar navigation */}
                            <div
                              className={
                                activeTab === "terminal"
                                  ? "h-full w-full flex flex-col"
                                  : "hidden"
                              }
                            >
                              <Terminal />
                            </div>
                            {activeTab !== "terminal" && renderContent()}
                          </MainLayout>
                        </main>

                        {/* Chat Panel (Right Side) - Resizable; render when minimized so ChatPanel shows its collapsed UI */}
                        {configuration.visibility.chat && (
                          <ResizablePanel
                            size={configuration.panelSizes.chat.size}
                            defaultSize={DEFAULT_PANEL_SIZES.chat.size}
                            label="chat panel"
                            minSize={configuration.panelSizes.chat.minSize}
                            maxSize={configuration.panelSizes.chat.maxSize}
                            isMinimized={
                              configuration.panelSizes.chat.isMinimized
                            }
                            onSizeChange={(size) => setPanelSize("chat", size)}
                            onMinimizeChange={() =>
                              togglePanelMinimized("chat")
                            }
                            direction="left"
                            className="shrink-0"
                            renderChildrenWhenMinimized={true}
                          >
                            <ChatPanel
                              isVisible={configuration.visibility.chat}
                              onClose={() => setPanelVisibility("chat", false)}
                              isMinimized={
                                configuration.panelSizes.chat.isMinimized
                              }
                              onToggleMinimize={() =>
                                togglePanelMinimized("chat")
                              }
                            />
                          </ResizablePanel>
                        )}

                        {/* Agent Sidebar - Right Position - Resizable; render when minimized so AgentSidebar shows its collapsed UI */}
                        {configuration.layout.agentSidebarPosition ===
                          "right" &&
                          shouldShowAgentSidebar && (
                            <ResizablePanel
                              size={configuration.panelSizes.agents.size}
                              defaultSize={DEFAULT_PANEL_SIZES.agents.size}
                              label="agents panel"
                              minSize={configuration.panelSizes.agents.minSize}
                              maxSize={configuration.panelSizes.agents.maxSize}
                              isMinimized={
                                configuration.panelSizes.agents.isMinimized
                              }
                              onSizeChange={(size) =>
                                setPanelSize("agents", size)
                              }
                              onMinimizeChange={() =>
                                togglePanelMinimized("agents")
                              }
                              direction="left"
                              className="shrink-0"
                              renderChildrenWhenMinimized={true}
                            >
                              <AgentSidebar
                                isOpen={true}
                                onClose={handleToggleAgentSidebar}
                                position="right"
                                isMinimized={
                                  configuration.panelSizes.agents.isMinimized
                                }
                                onToggleMinimize={() =>
                                  togglePanelMinimized("agents")
                                }
                              />
                            </ResizablePanel>
                          )}
                      </div>
                    </div>

                    {/* Bottom Panel - Resizable; render when minimized so BottomPanel shows its collapsed UI */}
                    {configuration.visibility.panel && (
                      <ResizablePanel
                        size={configuration.panelSizes.panel.size}
                        defaultSize={DEFAULT_PANEL_SIZES.panel.size}
                        label="bottom panel"
                        minSize={configuration.panelSizes.panel.minSize}
                        maxSize={configuration.panelSizes.panel.maxSize}
                        isMinimized={configuration.panelSizes.panel.isMinimized}
                        onSizeChange={(size) => setPanelSize("panel", size)}
                        onMinimizeChange={() => togglePanelMinimized("panel")}
                        direction="top"
                        className="border-t border-slate-200/50 dark:border-slate-800/50"
                        minimizedSize={40}
                        renderChildrenWhenMinimized={true}
                      >
                        <BottomPanel
                          isVisible={configuration.visibility.panel}
                          onClose={() => setPanelVisibility("panel", false)}
                          isMinimized={
                            configuration.panelSizes.panel.isMinimized
                          }
                          onToggleMinimize={() => togglePanelMinimized("panel")}
                        />
                      </ResizablePanel>
                    )}

                    {/* Status Bar */}
                    <StatusBar isVisible={configuration.layout.showStatusBar} />

                    {/* Agent Sidebar - Bottom Position - Resizable; render when minimized so AgentSidebar shows its collapsed UI */}
                    {configuration.layout.agentSidebarPosition === "bottom" &&
                      shouldShowAgentSidebar && (
                        <ResizablePanel
                          size={configuration.panelSizes.agents.size}
                          defaultSize={DEFAULT_PANEL_SIZES.agents.size}
                          label="agents panel"
                          minSize={configuration.panelSizes.agents.minSize}
                          maxSize={configuration.panelSizes.agents.maxSize}
                          isMinimized={
                            configuration.panelSizes.agents.isMinimized
                          }
                          onSizeChange={(size) => setPanelSize("agents", size)}
                          onMinimizeChange={() =>
                            togglePanelMinimized("agents")
                          }
                          direction="top"
                          className="shrink-0 border-t border-slate-200/50 dark:border-slate-800/50"
                          minimizedSize={40}
                          renderChildrenWhenMinimized={true}
                        >
                          <AgentSidebar
                            isOpen={true}
                            onClose={handleToggleAgentSidebar}
                            position="bottom"
                            isMinimized={
                              configuration.panelSizes.agents.isMinimized
                            }
                            onToggleMinimize={() =>
                              togglePanelMinimized("agents")
                            }
                          />
                        </ResizablePanel>
                      )}

                    {/* Floating Action Button for Agents (Mobile/Collapsed) */}
                    {!shouldShowAgentSidebar &&
                      configuration.visibility.agents && (
                        <AgentFloatingButton
                          onClick={handleToggleAgentSidebar}
                          isOpen={agentSidebarOpen}
                        />
                      )}
              </div>
            </ChatProvider>
          </AgentSelectionProvider>
        </AudioTranscriptionProvider>
      </FavoritesProvider>
    </FindReplaceProvider>
  );
}

export default App;
