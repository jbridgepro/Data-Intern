/**
 * File: src/features/quick-tools/QuickToolsHub.tsx
 *
 * Frontend: Searchable, filterable Quick Tools Hub with Favorites row,
 * category filter pills, semantic theme tokens, and accessible card controls.
 */

import React, { useMemo, useState } from "react";
import { ArrowRight, Search, Star, X } from "lucide-react";
import {
  TOOL_CATEGORY_LABELS,
  toolsConfig,
  type ToolCategory,
  type ToolMetadata,
} from "./config/tools";
import { useFavorites } from "@/contexts/FavoritesContext";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

interface QuickToolsHubProps {
  onOpenTool?: (
    toolId: string,
    name: string,
    options?: { forceNew?: boolean },
  ) => void;
  openToolIds?: Set<string>;
}

const CATEGORIES: Array<ToolCategory | "all"> = ["all", "dev", "data", "utility"];

export const QuickToolsHub: React.FC<QuickToolsHubProps> = ({
  onOpenTool,
  openToolIds,
}) => {
  const { isFavorite, toggleFavorite } = useFavorites();
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<ToolCategory | "all">("all");

  const filteredTools = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return toolsConfig.filter((tool) => {
      if (selectedCategory !== "all" && tool.category !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        tool.name.toLowerCase().includes(q) ||
        tool.description.toLowerCase().includes(q) ||
        tool.category.toLowerCase().includes(q) ||
        tool.keywords?.some((kw) => kw.toLowerCase().includes(q))
      );
    });
  }, [searchQuery, selectedCategory]);

  const favoriteTools = useMemo(
    () =>
      toolsConfig.filter((tool) => isFavorite(`quick-tool:${tool.id}`)),
    [isFavorite],
  );

  const showFavoritesSection =
    !searchQuery.trim() && selectedCategory === "all" && favoriteTools.length > 0;

  const renderCard = (tool: ToolMetadata) => {
    const Icon = tool.icon;
    const favoriteId = `quick-tool:${tool.id}`;
    const isFavorited = isFavorite(favoriteId);
    const isOpen = openToolIds?.has(tool.id) ?? false;

    return (
      <div
        key={tool.id}
        className="group relative flex flex-col rounded-xl border border-border bg-card text-card-foreground shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md focus-within:ring-2 focus-within:ring-ring"
      >
        <button
          type="button"
          onClick={(e) =>
            onOpenTool?.(tool.id, tool.name, { forceNew: e.shiftKey })
          }
          className="flex flex-1 flex-col items-start text-left p-5 pr-12 rounded-xl focus:outline-none w-full"
          title={`Open ${tool.name} (Shift+Click for new tab)`}
        >
          <div className="mb-3.5 flex items-center gap-2.5 w-full">
            <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary ring-1 ring-primary/20 transition-colors group-hover:bg-primary/15 shrink-0">
              <Icon className="h-5 w-5" />
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <Badge
                variant="secondary"
                className="text-[11px] font-medium px-2 py-0.5"
              >
                {TOOL_CATEGORY_LABELS[tool.category]}
              </Badge>
              {isOpen && (
                <Badge
                  variant="outline"
                  className="text-[11px] font-medium px-2 py-0.5 border-primary/40 text-primary"
                >
                  Open
                </Badge>
              )}
            </div>
          </div>

          <h3 className="mb-1.5 text-base font-semibold text-foreground">
            {tool.name}
          </h3>
          <p className="text-sm text-muted-foreground line-clamp-2 flex-1">
            {tool.description}
          </p>

          <div className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-primary opacity-80 transition-all group-hover:opacity-100 group-hover:translate-x-0.5">
            <span>{isOpen ? "Switch to tab" : "Open tool"}</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </div>
        </button>

        {/* Sibling favorite button (valid HTML — never nested inside card button) */}
        <button
          type="button"
          onClick={() => toggleFavorite(favoriteId)}
          className={cn(
            "absolute top-3.5 right-3.5 p-1.5 rounded-lg transition-all z-10 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            isFavorited
              ? "text-amber-500 dark:text-amber-400 opacity-100 bg-amber-500/10"
              : "text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-amber-500 dark:hover:text-amber-400 hover:bg-muted",
          )}
          title={isFavorited ? "Remove from Favorites" : "Add to Favorites"}
          aria-label={isFavorited ? `Remove ${tool.name} from Favorites` : `Add ${tool.name} to Favorites`}
          aria-pressed={isFavorited}
        >
          <Star
            className="h-4 w-4"
            fill={isFavorited ? "currentColor" : "none"}
          />
        </button>
      </div>
    );
  };

  return (
    <div className="h-full w-full overflow-y-auto p-6 sm:p-8 bg-background">
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Top bar: Search & Category Filters */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search tools, formats, or actions..."
              aria-label="Search quick tools"
              className="pl-9 pr-8 bg-card"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear tool search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div
            role="group"
            aria-label="Filter tools by category"
            className="flex flex-wrap items-center gap-1.5"
          >
            {CATEGORIES.map((category) => {
              const isSelected = selectedCategory === category;
              const count =
                category === "all"
                  ? toolsConfig.length
                  : toolsConfig.filter((t) => t.category === category).length;

              return (
                <button
                  key={category}
                  type="button"
                  onClick={() => setSelectedCategory(category)}
                  aria-pressed={isSelected}
                  className={cn(
                    "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isSelected
                      ? "bg-primary text-primary-foreground border-primary shadow-xs"
                      : "bg-card text-muted-foreground border-border hover:text-foreground hover:bg-muted/60",
                  )}
                >
                  {TOOL_CATEGORY_LABELS[category]}{" "}
                  <span className="opacity-75">({count})</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Favorites section */}
        {showFavoritesSection && (
          <section aria-labelledby="quick-tools-favorites-heading" className="space-y-3">
            <div className="flex items-center gap-2">
              <Star className="h-4 w-4 text-amber-500 dark:text-amber-400" fill="currentColor" />
              <h2
                id="quick-tools-favorites-heading"
                className="text-sm font-semibold text-foreground"
              >
                Favorites
              </h2>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {favoriteTools.map(renderCard)}
            </div>
          </section>
        )}

        {/* All / Filtered Tools */}
        <section aria-labelledby="quick-tools-all-heading" className="space-y-3">
          <div className="flex items-center justify-between">
            <h2
              id="quick-tools-all-heading"
              className="text-sm font-semibold text-foreground"
            >
              {selectedCategory === "all"
                ? "All Utilities"
                : TOOL_CATEGORY_LABELS[selectedCategory]}
            </h2>
            <span className="text-xs text-muted-foreground">
              Tip: Shift+Click any card to open a second tab
            </span>
          </div>

          {filteredTools.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-card/50 p-10 text-center">
              <p className="text-sm font-medium text-foreground">
                No tools match &ldquo;{searchQuery}&rdquo;
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Try a different keyword or reset the category filter.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredTools.map(renderCard)}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
