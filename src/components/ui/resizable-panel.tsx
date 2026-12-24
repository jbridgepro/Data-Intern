/**
 * File: src/components/ui/resizable-panel.tsx
 * 
 * Frontend: Resizable Panel component
 * Resizes by mouse, touch, pen and arrow keys, and supports minimizing
 */

import { useState, useCallback, useId, useRef, useEffect, ReactNode } from "react";
import { ChevronLeft, ChevronRight, ChevronUp, ChevronDown, Minus } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "./button";

/** Direction of the resize handle */
type ResizeDirection = "left" | "right" | "top" | "bottom";

/** Pixels per arrow key press, and with Shift held */
const KEY_STEP = 16;
const KEY_STEP_LARGE = 64;

/** Props for the ResizablePanel component */
interface ResizablePanelProps {
  /** Child content to render inside the panel */
  children: ReactNode;
  /** Current size in pixels (width for left/right, height for top/bottom) */
  size: number;
  /** Minimum allowed size in pixels */
  minSize: number;
  /** Maximum allowed size in pixels */
  maxSize: number;
  /** Whether the panel is currently minimized */
  isMinimized: boolean;
  /** Size restored by double-clicking the handle */
  defaultSize?: number;
  /** Names the panel for the resize handle, e.g. "sidebar" */
  label?: string;
  /** Callback when size changes */
  onSizeChange: (newSize: number) => void;
  /** Callback when minimize state changes */
  onMinimizeChange: (minimized: boolean) => void;
  /** Direction of the resize handle */
  direction: ResizeDirection;
  /** Size when minimized (default: 40px for header only) */
  minimizedSize?: number;
  /** Additional class names for the container */
  className?: string;
  /** Whether to show the minimize button in header */
  showMinimizeButton?: boolean;
  /** Custom header content (optional) */
  header?: ReactNode;
  /** Whether to render children even when minimized (useful for sidebars with their own minimized state) */
  renderChildrenWhenMinimized?: boolean;
  /** Optional label shown in collapsed state when no header and children not rendered (makes panel identifiable) */
  minimizedLabel?: string;
  /** Optional icon (ReactNode) shown in collapsed state when no header and children not rendered */
  minimizedIcon?: ReactNode;
}

/**
 * ResizablePanel Component
 * A panel wrapper that supports drag-to-resize and minimize functionality
 */
export const ResizablePanel = ({
  children,
  size,
  minSize,
  maxSize,
  defaultSize,
  label = "panel",
  isMinimized,
  onSizeChange,
  onMinimizeChange,
  direction,
  className,
  minimizedSize = 64, // Updated default to 64 for sidebar consistency
  showMinimizeButton = true,
  header,
  renderChildrenWhenMinimized = false,
  minimizedLabel,
  minimizedIcon,
}: ResizablePanelProps) => {
  // Track dragging state
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{ position: number; size: number } | null>(null);
  const panelId = useId();

  // Determine if this is a horizontal (width) or vertical (height) resize
  const isHorizontal = direction === "left" || direction === "right";

  // Dragging or pressing an arrow away from the panel's fixed edge makes it larger
  const growSign = direction === "right" || direction === "bottom" ? 1 : -1;

  const resizeTo = useCallback(
    (next: number) =>
      onSizeChange(Math.round(Math.max(minSize, Math.min(maxSize, next)))),
    [minSize, maxSize, onSizeChange],
  );

  // Pointer capture keeps the drag alive outside the handle, for mouse, touch and pen alike
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = { position: isHorizontal ? e.clientX : e.clientY, size };
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const start = dragStartRef.current;
    if (!start) return;
    const position = isHorizontal ? e.clientX : e.clientY;
    resizeTo(start.size + (position - start.position) * growSign);
  };

  // Fires on release, on cancel, and if the browser takes the pointer away
  const handleDragEnd = () => {
    dragStartRef.current = null;
    setIsDragging(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
    const [less, more] = isHorizontal
      ? ["ArrowLeft", "ArrowRight"]
      : ["ArrowUp", "ArrowDown"];
    if (e.key === more) resizeTo(size + step * growSign);
    else if (e.key === less) resizeTo(size - step * growSign);
    else if (e.key === "Home") resizeTo(minSize);
    else if (e.key === "End") resizeTo(maxSize);
    else return;
    e.preventDefault();
  };

  useEffect(() => {
    if (!isDragging) return;
    document.body.style.cursor = isHorizontal ? "col-resize" : "row-resize";
    document.body.style.userSelect = "none";
    return () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [isDragging, isHorizontal]);

  /**
   * Toggle minimize state
   */
  const handleToggleMinimize = useCallback(() => {
    onMinimizeChange(!isMinimized);
  }, [isMinimized, onMinimizeChange]);

  // Calculate actual size to use
  const actualSize = isMinimized ? minimizedSize : size;

  // Get the appropriate chevron icon based on direction and minimized state
  const getMinimizeIcon = () => {
    if (isMinimized) {
      // Show expand direction
      switch (direction) {
        case "left": return <ChevronRight className="h-4 w-4" />;
        case "right": return <ChevronLeft className="h-4 w-4" />;
        case "top": return <ChevronDown className="h-4 w-4" />;
        case "bottom": return <ChevronUp className="h-4 w-4" />;
      }
    } else {
      // Show collapse direction
      switch (direction) {
        case "left": return <ChevronLeft className="h-4 w-4" />;
        case "right": return <ChevronRight className="h-4 w-4" />;
        case "top": return <ChevronUp className="h-4 w-4" />;
        case "bottom": return <ChevronDown className="h-4 w-4" />;
      }
    }
  };

  // The grab area is 12px (24px for touch) around a 4px line. It sits mostly outside a
  // scrollbar next to the edge, so both stay usable.
  const handleClasses = {
    left: "inset-y-0 -left-0.5 w-3 cursor-col-resize pointer-coarse:-left-3 pointer-coarse:w-6",
    right: "inset-y-0 -right-2.5 w-3 cursor-col-resize pointer-coarse:-right-3 pointer-coarse:w-6",
    top: "inset-x-0 -top-2 h-3 cursor-row-resize pointer-coarse:-top-3 pointer-coarse:h-6",
    bottom: "inset-x-0 -bottom-2 h-3 cursor-row-resize pointer-coarse:-bottom-3 pointer-coarse:h-6",
  }[direction];

  const lineClasses = {
    left: "inset-y-0 left-0.5 w-1 pointer-coarse:left-3",
    right: "inset-y-0 right-2.5 w-1 pointer-coarse:right-3",
    top: "inset-x-0 top-2 h-1 pointer-coarse:top-3",
    bottom: "inset-x-0 bottom-2 h-1 pointer-coarse:bottom-3",
  }[direction];

  // Determine panel style based on direction
  const getPanelStyle = (): React.CSSProperties => {
    if (isHorizontal) {
      return {
        width: actualSize,
        minWidth: isMinimized ? minimizedSize : minSize,
        maxWidth: isMinimized ? minimizedSize : maxSize,
        transition: isDragging ? "none" : "width 0.2s ease-out",
      };
    } else {
      return {
        height: actualSize,
        minHeight: isMinimized ? minimizedSize : minSize,
        maxHeight: isMinimized ? minimizedSize : maxSize,
        transition: isDragging ? "none" : "height 0.2s ease-out",
      };
    }
  };

  return (
    <div
      id={panelId}
      className={cn(
        "relative z-10 flex flex-col",
        isHorizontal ? "h-full" : "w-full",
        !renderChildrenWhenMinimized && "overflow-hidden",
        className
      )}
      style={getPanelStyle()}
    >
      {/* Optional Custom Header with Minimize Button */}
      {header && (
        <div className="shrink-0 flex items-center justify-between">
          {header}
          {showMinimizeButton && (
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6 shrink-0"
              onClick={handleToggleMinimize}
              title={isMinimized ? "Expand panel" : "Minimize panel"}
            >
              {isMinimized ? getMinimizeIcon() : <Minus className="h-3 w-3" />}
            </Button>
          )}
        </div>
      )}

      {/* Minimized State - Show expand button and optional label/icon when not rendering children */}
      {isMinimized && !header && !renderChildrenWhenMinimized && (
        <div className="h-full flex flex-col items-center justify-center gap-1.5 py-2 px-1">
          {minimizedIcon && <span className="shrink-0 [&>svg]:h-5 [&>svg]:w-5">{minimizedIcon}</span>}
          {minimizedLabel && (
            <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider text-center select-none leading-tight">
              {minimizedLabel}
            </span>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0"
            onClick={handleToggleMinimize}
            title={minimizedLabel ? `Expand ${minimizedLabel}` : "Expand panel"}
            aria-label={minimizedLabel ? `Expand ${minimizedLabel} panel` : "Expand panel"}
          >
            {getMinimizeIcon()}
          </Button>
        </div>
      )}

      {/* Panel Content - Only render when not minimized OR explicitly asked to render when minimized */}
      {(!isMinimized || renderChildrenWhenMinimized) && (
        <div className={cn("flex-1 min-h-0", !renderChildrenWhenMinimized && "overflow-hidden")}>
          {children}
        </div>
      )}

      {/* Resize handle. Last, so it is reached after the panel's own controls and sits on top */}
      {!isMinimized && (
        <div
          role="separator"
          tabIndex={0}
          aria-label={`Resize ${label}`}
          aria-orientation={isHorizontal ? "vertical" : "horizontal"}
          aria-controls={panelId}
          aria-valuenow={size}
          aria-valuemin={minSize}
          aria-valuemax={maxSize}
          title="Drag or use arrow keys to resize. Double-click to reset."
          className={cn("focus-inset group/handle absolute z-[60] touch-none", handleClasses)}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onLostPointerCapture={handleDragEnd}
          onKeyDown={handleKeyDown}
          onDoubleClick={() => defaultSize !== undefined && resizeTo(defaultSize)}
        >
          <span
            className={cn(
              "absolute transition-colors group-hover/handle:bg-ring/50",
              isDragging && "bg-ring",
              lineClasses,
            )}
          />
        </div>
      )}
    </div>
  );
};

export default ResizablePanel;
