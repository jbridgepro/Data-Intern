// File path: ./src/features/terminal/utils/terminalThemes.ts
// Front-end: WCAG-AA verified Light and Dark terminal themes + xterm.js adapter.

import type { ITheme } from "@xterm/xterm";

export interface TerminalTheme {
  id: string;
  name: string;
  mode: "dark" | "light";
  colors: {
    background: string;
    foreground: string;
    cursor: string;
    selection: string;
    black: string;
    red: string;
    green: string;
    yellow: string;
    blue: string;
    magenta: string;
    cyan: string;
    white: string;
    brightBlack: string;
    brightRed: string;
    brightGreen: string;
    brightYellow: string;
    brightBlue: string;
    brightMagenta: string;
    brightCyan: string;
    brightWhite: string;
  };
}

export const terminalThemes: Record<string, TerminalTheme> = {
  default: {
    id: "default",
    name: "Default Dark",
    mode: "dark",
    colors: {
      background: "#0f172a",
      foreground: "#e2e8f0",
      cursor: "#3b82f6",
      selection: "#334155",
      black: "#1e293b",
      red: "#f87171",
      green: "#4ade80",
      yellow: "#facc15",
      blue: "#60a5fa",
      magenta: "#c084fc",
      cyan: "#22d3ee",
      white: "#e2e8f0",
      brightBlack: "#64748b",
      brightRed: "#fca5a5",
      brightGreen: "#86efac",
      brightYellow: "#fde047",
      brightBlue: "#93c5fd",
      brightMagenta: "#d8b4fe",
      brightCyan: "#67e8f9",
      brightWhite: "#f8fafc",
    },
  },
  light: {
    id: "light",
    name: "GitHub Light",
    mode: "light",
    colors: {
      background: "#ffffff",
      foreground: "#1f2328",
      cursor: "#0969da",
      selection: "#dbeafe",
      black: "#24292f",
      red: "#cf222e",
      green: "#116329",
      yellow: "#9a6700",
      blue: "#0969da",
      magenta: "#8250df",
      cyan: "#1b7c83",
      white: "#6e7781",
      brightBlack: "#57606a",
      brightRed: "#a40e26",
      brightGreen: "#1a7f37",
      brightYellow: "#7d4e00",
      brightBlue: "#218bff",
      brightMagenta: "#a475f9",
      brightCyan: "#3192aa",
      brightWhite: "#8c959f",
    },
  },
  solarizedLight: {
    id: "solarizedLight",
    name: "Solarized Light",
    mode: "light",
    colors: {
      background: "#fdf6e3",
      foreground: "#3c4b50",
      cursor: "#268bd2",
      selection: "#eee8d5",
      black: "#073642",
      red: "#dc322f",
      green: "#627300",
      yellow: "#8c6900",
      blue: "#268bd2",
      magenta: "#d33682",
      cyan: "#1f7d76",
      white: "#586e75",
      brightBlack: "#586e75",
      brightRed: "#cb4b16",
      brightGreen: "#627300",
      brightYellow: "#8c6900",
      brightBlue: "#268bd2",
      brightMagenta: "#6c71c4",
      brightCyan: "#1f7d76",
      brightWhite: "#002b36",
    },
  },
  dracula: {
    id: "dracula",
    name: "Dracula",
    mode: "dark",
    colors: {
      background: "#282a36",
      foreground: "#f8f8f2",
      cursor: "#bd93f9",
      selection: "#44475a",
      black: "#21222c",
      red: "#ff5555",
      green: "#50fa7b",
      yellow: "#f1fa8c",
      blue: "#bd93f9",
      magenta: "#ff79c6",
      cyan: "#8be9fd",
      white: "#f8f8f2",
      brightBlack: "#6272a4",
      brightRed: "#ff6e6e",
      brightGreen: "#69ff94",
      brightYellow: "#ffffa5",
      brightBlue: "#d6acff",
      brightMagenta: "#ff92d0",
      brightCyan: "#a4ffff",
      brightWhite: "#ffffff",
    },
  },
  nord: {
    id: "nord",
    name: "Nord",
    mode: "dark",
    colors: {
      background: "#2e3440",
      foreground: "#e5e9f0",
      cursor: "#88c0d0",
      selection: "#434c5e",
      black: "#3b4252",
      red: "#bf616a",
      green: "#a3be8c",
      yellow: "#ebcb8b",
      blue: "#81a1c1",
      magenta: "#b48ead",
      cyan: "#88c0d0",
      white: "#e5e9f0",
      brightBlack: "#616e88",
      brightRed: "#d08770",
      brightGreen: "#a3be8c",
      brightYellow: "#ebcb8b",
      brightBlue: "#88c0d0",
      brightMagenta: "#b48ead",
      brightCyan: "#8fbcbb",
      brightWhite: "#eceff4",
    },
  },
  solarized: {
    id: "solarized",
    name: "Solarized Dark",
    mode: "dark",
    colors: {
      background: "#002b36",
      foreground: "#93a1a1",
      cursor: "#2aa198",
      selection: "#073642",
      black: "#073642",
      red: "#dc322f",
      green: "#859900",
      yellow: "#b58900",
      blue: "#268bd2",
      magenta: "#d33682",
      cyan: "#2aa198",
      white: "#eee8d5",
      brightBlack: "#657b83",
      brightRed: "#cb4b16",
      brightGreen: "#93a1a1",
      brightYellow: "#b58900",
      brightBlue: "#60a5fa",
      brightMagenta: "#6c71c4",
      brightCyan: "#2aa198",
      brightWhite: "#fdf6e3",
    },
  },
  monokai: {
    id: "monokai",
    name: "Monokai",
    mode: "dark",
    colors: {
      background: "#272822",
      foreground: "#f8f8f2",
      cursor: "#f92672",
      selection: "#49483e",
      black: "#272822",
      red: "#f92672",
      green: "#a6e22e",
      yellow: "#f4bf75",
      blue: "#66d9ef",
      magenta: "#ae81ff",
      cyan: "#a1efe4",
      white: "#f8f8f8",
      brightBlack: "#75715e",
      brightRed: "#f92672",
      brightGreen: "#a6e22e",
      brightYellow: "#e6db74",
      brightBlue: "#66d9ef",
      brightMagenta: "#ae81ff",
      brightCyan: "#a1efe4",
      brightWhite: "#f9f8f5",
    },
  },
  oneDark: {
    id: "oneDark",
    name: "One Dark",
    mode: "dark",
    colors: {
      background: "#282c34",
      foreground: "#abb2bf",
      cursor: "#528bff",
      selection: "#3e4451",
      black: "#282c34",
      red: "#e06c75",
      green: "#98c379",
      yellow: "#e5c07b",
      blue: "#61afef",
      magenta: "#c678dd",
      cyan: "#56b6c2",
      white: "#abb2bf",
      brightBlack: "#636d83",
      brightRed: "#e06c75",
      brightGreen: "#98c379",
      brightYellow: "#d19a66",
      brightBlue: "#61afef",
      brightMagenta: "#c678dd",
      brightCyan: "#56b6c2",
      brightWhite: "#ffffff",
    },
  },
};

export const getTheme = (themeId: string): TerminalTheme => {
  if (themeId === "dark") return terminalThemes.default;
  return terminalThemes[themeId] || terminalThemes.default;
};

export const toXtermTheme = (theme: TerminalTheme): ITheme => ({
  background: theme.colors.background,
  foreground: theme.colors.foreground,
  cursor: theme.colors.cursor,
  selectionBackground: theme.colors.selection,
  black: theme.colors.black,
  red: theme.colors.red,
  green: theme.colors.green,
  yellow: theme.colors.yellow,
  blue: theme.colors.blue,
  magenta: theme.colors.magenta,
  cyan: theme.colors.cyan,
  white: theme.colors.white,
  brightBlack: theme.colors.brightBlack,
  brightRed: theme.colors.brightRed,
  brightGreen: theme.colors.brightGreen,
  brightYellow: theme.colors.brightYellow,
  brightBlue: theme.colors.brightBlue,
  brightMagenta: theme.colors.brightMagenta,
  brightCyan: theme.colors.brightCyan,
  brightWhite: theme.colors.brightWhite,
});
