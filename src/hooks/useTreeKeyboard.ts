/**
 * File: src/hooks/useTreeKeyboard.ts
 *
 * Frontend: keyboard and screen reader behaviour for a tree drawn as a flat, virtualised list.
 *
 * The tree is one tab stop. The container keeps focus and points at the active row with
 * aria-activedescendant, so rows can be unmounted while scrolling without losing focus.
 */

import { useId, useMemo, useRef, useState } from "react";
import { defaultRangeExtractor, type Range } from "@tanstack/react-virtual";

export interface TreeRow {
  key: string;
  label: string;
  /** 0 for top-level rows. */
  level: number;
  expandable: boolean;
  expanded: boolean;
  /** An open row that cannot be closed. Left goes to its parent instead. */
  alwaysOpen?: boolean;
}

interface UseTreeKeyboardOptions<T> {
  label: string;
  rows: readonly T[];
  getRow: (item: T) => TreeRow;
  /** Height of one row, for Page Up and Page Down. */
  rowHeight: number;
  scrollToIndex: (index: number) => void;
  onToggleExpand: (index: number) => void;
  /** Enter on a row that has nothing to expand. */
  onOpen: (index: number) => void;
  /** Space, or a click that adds to or removes from the selection. */
  onToggleSelect?: (index: number) => void;
  /**
   * Shift with a click, Space or an arrow. Selects `anchor` to `to`. `previous` is where the
   * range from the same anchor ended before, so a range can also shrink.
   */
  onSelectRange?: (anchor: number, to: number, previous: number | null) => void;
  onSelectAll?: () => void;
  /** Shift+F10 or the Menu key. `element` is the row. */
  onMenu?: (index: number, element: HTMLElement) => void;
}

/** Position among siblings, which a virtualised list has to state itself. */
function siblingPositions(levels: number[]) {
  const position = new Array<number>(levels.length);
  const size = new Array<number>(levels.length);
  const open: number[][] = [];
  const closeTo = (depth: number) => {
    while (open.length > depth) {
      const siblings = open.pop()!;
      for (const index of siblings) size[index] = siblings.length;
    }
  };
  levels.forEach((level, index) => {
    closeTo(level + 1);
    while (open.length <= level) open.push([]);
    position[index] = open[level].push(index);
  });
  closeTo(0);
  return { position, size };
}

export function useTreeKeyboard<T>({
  label,
  rows,
  getRow,
  rowHeight,
  scrollToIndex,
  onToggleExpand,
  onOpen,
  onToggleSelect,
  onSelectRange,
  onSelectAll,
  onMenu,
}: UseTreeKeyboardOptions<T>) {
  const id = useId();
  const [active, setActive] = useState<{ key: string; index: number } | null>(null);
  const anchor = useRef<{ key: string; end: string | null } | null>(null);
  const typed = useRef({ text: "", at: 0 });

  const { position, size } = useMemo(
    () => siblingPositions(rows.map((item) => getRow(item).level)),
    // getRow only reads the row
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows],
  );

  const indexOfKey = (key: string, hint = -1) => {
    if (rows[hint] !== undefined && getRow(rows[hint]).key === key) return hint;
    return rows.findIndex((item) => getRow(item).key === key);
  };

  // Follow the row when rows above it open or close; if it is gone, stay in the same place
  let activeIndex = active ? indexOfKey(active.key, active.index) : 0;
  if (activeIndex < 0) activeIndex = active!.index;
  activeIndex = Math.min(activeIndex, rows.length - 1);

  const activate = (index: number) =>
    setActive({ key: getRow(rows[index]).key, index });

  const moveTo = (index: number) => {
    const next = Math.max(0, Math.min(index, rows.length - 1));
    activate(next);
    scrollToIndex(next);
    return next;
  };

  const toggleSelect = (index: number) => {
    anchor.current = { key: getRow(rows[index]).key, end: null };
    onToggleSelect?.(index);
  };

  const selectRange = (to: number) => {
    let from = anchor.current ? indexOfKey(anchor.current.key) : -1;
    let previous: number | null = null;
    if (from < 0) {
      // Nothing was used yet, so there is nothing to start a range from
      from = active ? activeIndex : to;
      anchor.current = { key: getRow(rows[from]).key, end: null };
    } else if (anchor.current!.end !== null) {
      const end = indexOfKey(anchor.current!.end);
      previous = end < 0 ? null : end;
    }
    anchor.current!.end = getRow(rows[to]).key;
    onSelectRange?.(from, to, previous);
  };

  const parentOf = (index: number) => {
    const { level } = getRow(rows[index]);
    for (let i = index - 1; i >= 0; i--) {
      if (getRow(rows[i]).level < level) return i;
    }
    return index;
  };

  /** Type a name to jump to it. Repeating one letter steps through the matches. */
  const typeAhead = (char: string) => {
    const now = Date.now();
    const text = (now - typed.current.at < 600 ? typed.current.text : "") + char.toLowerCase();
    typed.current = { text, at: now };
    const repeated = [...text].every((c) => c === text[0]);
    const search = repeated ? text[0] : text;
    const start = activeIndex + (repeated ? 1 : 0);
    for (let i = 0; i < rows.length; i++) {
      const index = (start + i) % rows.length;
      if (getRow(rows[index]).label.toLowerCase().startsWith(search)) {
        moveTo(index);
        return;
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (activeIndex < 0 || e.altKey) return;
    const row = getRow(rows[activeIndex]);

    if (e.ctrlKey || e.metaKey) {
      if (e.key.toLowerCase() === "a" && !e.shiftKey && onSelectAll) {
        e.preventDefault();
        onSelectAll();
      }
      return;
    }

    const page = Math.max(1, Math.floor(e.currentTarget.clientHeight / rowHeight) - 1);
    const move = (to: number) => {
      const next = Math.max(0, Math.min(to, rows.length - 1));
      // The range starts at the row being left, so this comes before the move
      if (e.shiftKey && onSelectRange) {
        const range = anchor.current;
        if (range && (range.end ?? range.key) !== row.key) anchor.current = null;
        if (!anchor.current) anchor.current = { key: row.key, end: null };
        selectRange(next);
      } else if (anchor.current) {
        anchor.current.end = null;
      }
      moveTo(next);
    };

    switch (e.key) {
      case "ArrowDown":
        move(activeIndex + 1);
        break;
      case "ArrowUp":
        move(activeIndex - 1);
        break;
      case "Home":
        move(0);
        break;
      case "End":
        move(rows.length - 1);
        break;
      case "PageDown":
        move(activeIndex + page);
        break;
      case "PageUp":
        move(activeIndex - page);
        break;
      case "ArrowRight":
        if (!row.expandable) break;
        if (!row.expanded) onToggleExpand(activeIndex);
        else if (rows[activeIndex + 1] && getRow(rows[activeIndex + 1]).level > row.level) {
          moveTo(activeIndex + 1);
        }
        break;
      case "ArrowLeft":
        if (row.expandable && row.expanded && !row.alwaysOpen) onToggleExpand(activeIndex);
        else moveTo(parentOf(activeIndex));
        break;
      case " ":
        if (e.shiftKey && onSelectRange) selectRange(activeIndex);
        else toggleSelect(activeIndex);
        break;
      case "Enter":
        if (row.expandable) onToggleExpand(activeIndex);
        else onOpen(activeIndex);
        break;
      case "F10":
      case "ContextMenu": {
        if (!onMenu || (e.key === "F10" && !e.shiftKey)) return;
        const element = document.getElementById(`${id}-${activeIndex}`);
        if (element) onMenu(activeIndex, element);
        break;
      }
      default:
        if (e.key.length !== 1) return;
        typeAhead(e.key);
    }
    e.preventDefault();
    // Page shortcuts listen on the window
    e.stopPropagation();
  };

  /** For the virtualiser: keeps the active row mounted, as aria-activedescendant needs it. */
  const rangeExtractor = (range: Range) => {
    const indexes = defaultRangeExtractor(range);
    if (activeIndex < 0 || activeIndex >= range.count) return indexes;
    if (activeIndex < indexes[0]) return [activeIndex, ...indexes];
    if (activeIndex > indexes[indexes.length - 1]) return [...indexes, activeIndex];
    return indexes;
  };

  return {
    activeIndex,
    rangeExtractor,
    /** Makes a row the active one, after a click on it. */
    activate,
    toggleSelect,
    selectRange,
    /** Starts the next range here, after a selection made another way. */
    setAnchor: (index: number) => {
      anchor.current = { key: getRow(rows[index]).key, end: null };
    },
    /** For the scrolling container. */
    treeProps: {
      role: "tree",
      tabIndex: 0,
      "aria-label": label,
      "aria-multiselectable": onSelectRange ? true : undefined,
      "aria-activedescendant": activeIndex >= 0 ? `${id}-${activeIndex}` : undefined,
      onKeyDown: handleKeyDown,
      onFocus: (e: React.FocusEvent<HTMLElement>) => {
        // A click on a checkbox or arrow in a row leaves the keyboard with the tree
        if (e.target !== e.currentTarget) e.currentTarget.focus({ preventScroll: true });
        else if (activeIndex >= 0 && e.currentTarget.matches(":focus-visible")) {
          scrollToIndex(activeIndex);
        }
      },
    } as const,
    /** For each row. Controls inside a row need tabIndex={-1} and aria-hidden. */
    rowProps: (index: number) => {
      const row = getRow(rows[index]);
      return {
        role: "treeitem",
        id: `${id}-${index}`,
        "aria-level": row.level + 1,
        "aria-posinset": position[index],
        "aria-setsize": size[index],
        "aria-expanded": row.expandable ? row.expanded : undefined,
        "data-active": index === activeIndex || undefined,
      } as const;
    },
  };
}
