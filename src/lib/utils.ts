import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Scroll behaviour for scripted scrolling, which ignores the reduced-motion CSS rule. */
export const scrollBehavior = (): ScrollBehavior =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ? "auto"
    : "smooth";

/** Row height for a virtual list: `height` for a mouse, at least 44px for a finger. */
export const rowHeight = (height: number) =>
  window.matchMedia("(pointer: coarse)").matches ? Math.max(height, 44) : height;
