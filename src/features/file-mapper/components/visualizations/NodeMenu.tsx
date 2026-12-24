/**
 * File: src/features/file-mapper/components/visualizations/NodeMenu.tsx
 *
 * Frontend component: the actions for one file or folder (Copy Path, Reveal in Explorer),
 * shared by the File Mapper views. Opens from a right-click, a "more" button or the keyboard.
 */

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, FolderOpen, MoreHorizontal } from "lucide-react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { toast } from "@/components/ui/use-toast";
import { cn } from "@/lib/utils";

interface NodeMenuTarget {
  name: string;
  path: string;
}

interface OpenMenu {
  x: number;
  y: number;
  target: NodeMenuTarget;
  returnFocus: HTMLElement | null;
}

const reason = (err: unknown) => (err instanceof Error ? err.message : String(err));

export async function revealPath(path: string) {
  try {
    await revealItemInDir(path);
  } catch (err) {
    toast({ title: "Could not show the item", description: reason(err), variant: "destructive" });
  }
}

async function copyPath(path: string) {
  try {
    await navigator.clipboard.writeText(path);
    toast({ title: "Path copied", description: path });
  } catch (err) {
    toast({ title: "Could not copy the path", description: reason(err), variant: "destructive" });
  }
}

function Menu({ menu, onClose }: { menu: OpenMenu; onClose: (restoreFocus: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: menu.x, top: menu.y });
  const { name, path } = menu.target;

  // Keep the whole menu in the window
  useLayoutEffect(() => {
    const { width, height } = ref.current!.getBoundingClientRect();
    setPosition({
      left: Math.max(8, Math.min(menu.x, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(menu.y, window.innerHeight - height - 8)),
    });
    ref.current!.querySelector("button")?.focus({ preventScroll: true });
  }, [menu]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose(false);
    };
    const onLeave = () => onClose(false);
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("resize", onLeave);
    window.addEventListener("wheel", onLeave, { passive: true });
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("resize", onLeave);
      window.removeEventListener("wheel", onLeave);
    };
  }, [onClose]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    const items = [...ref.current!.querySelectorAll("button")];
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown") items[(current + 1) % items.length].focus();
    else if (e.key === "ArrowUp") items[(current - 1 + items.length) % items.length].focus();
    else if (e.key === "Home") items[0].focus();
    else if (e.key === "End") items[items.length - 1].focus();
    else if (e.key === "Escape" || e.key === "Tab") onClose(true);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const actions = [
    { label: "Copy Path", icon: Copy, run: copyPath },
    { label: "Reveal in Explorer", icon: FolderOpen, run: revealPath },
  ];

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={`Actions for ${name}`}
      className="fixed z-50 min-w-[180px] max-w-xs rounded-xl border border-border bg-popover py-1.5 text-popover-foreground shadow-xl"
      style={position}
      onKeyDown={handleKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        aria-hidden
        className="mb-1 truncate border-b border-border px-3 py-1.5 text-xs font-semibold text-muted-foreground"
      >
        {name}
      </div>
      {actions.map(({ label, icon: Icon, run }) => (
        <button
          key={label}
          type="button"
          role="menuitem"
          tabIndex={-1}
          onClick={() => {
            onClose(true);
            run(path);
          }}
          className="focus-inset flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium transition-colors hover:bg-accent hover:text-accent-foreground"
        >
          <Icon className="h-3.5 w-3.5" />
          {label}
        </button>
      ))}
    </div>,
    document.body,
  );
}

/**
 * Render `menu` once, outside the list. `openAt` is for a right-click, `openFrom` for a button
 * or the keyboard. Focus goes back to `returnFocus`, or to the element the menu opened from.
 */
export function useNodeMenu() {
  const [menu, setMenu] = useState<OpenMenu | null>(null);

  const close = useCallback(
    (restoreFocus: boolean) => {
      setMenu(null);
      if (restoreFocus) menu?.returnFocus?.focus({ preventScroll: true });
    },
    [menu],
  );

  const openAt = (
    e: React.MouseEvent,
    target: NodeMenuTarget,
    returnFocus: HTMLElement | null = null,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, target, returnFocus });
  };

  const openFrom = (
    element: HTMLElement,
    target: NodeMenuTarget,
    returnFocus: HTMLElement | null = element,
  ) => {
    const rect = element.getBoundingClientRect();
    // A row is as wide as the list, a button is small: line up with the visible end of both
    const x = rect.width > 200 ? rect.left + 48 : rect.right - 180;
    setMenu({ x, y: rect.bottom, target, returnFocus });
  };

  return { openAt, openFrom, menu: menu && <Menu menu={menu} onClose={close} /> };
}

/** The visible way into the menu. In a tree row, pass `inTree`: the row itself has the keyboard. */
export function MoreButton({
  name,
  inTree = false,
  className,
  onOpen,
}: {
  name: string;
  inTree?: boolean;
  className?: string;
  onOpen: (element: HTMLElement) => void;
}) {
  return (
    <button
      type="button"
      title={`Actions for ${name}`}
      aria-label={`Actions for ${name}`}
      aria-haspopup="menu"
      tabIndex={inTree ? -1 : undefined}
      aria-hidden={inTree || undefined}
      onClick={(e) => {
        e.stopPropagation();
        onOpen(e.currentTarget);
      }}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground",
        className,
      )}
    >
      <MoreHorizontal className="h-4 w-4" />
    </button>
  );
}
