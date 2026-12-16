// File path: ./src/features/terminal/hooks/useTerminalAliases.ts
// Front-end: Terminal alias management hook with safe lazy initialization

import { useState, useEffect, useCallback } from "react";
import { loadAliases, saveAliases, TerminalAliases } from "../utils/terminalStorage";

export const useTerminalAliases = () => {
  // Lazy initializer prevents overwriting stored aliases with {} on mount
  const [aliases, setAliases] = useState<TerminalAliases>(() => loadAliases());

  useEffect(() => {
    saveAliases(aliases);
  }, [aliases]);

  const setAlias = useCallback((name: string, command: string) => {
    setAliases((prev) => ({
      ...prev,
      [name]: command,
    }));
  }, []);

  const removeAlias = useCallback((name: string) => {
    setAliases((prev) => {
      const next = { ...prev };
      delete next[name];
      return next;
    });
  }, []);

  const expandAliases = useCallback(
    (command: string): string => {
      const parts = command.trim().split(/\s+/);
      const firstPart = parts[0];

      if (aliases[firstPart]) {
        const aliasCommand = aliases[firstPart];
        const remainingArgs = parts.slice(1).join(" ");
        return remainingArgs ? `${aliasCommand} ${remainingArgs}` : aliasCommand;
      }

      return command;
    },
    [aliases],
  );

  const getAllAliases = useCallback(() => aliases, [aliases]);

  return {
    aliases,
    setAlias,
    removeAlias,
    expandAliases,
    getAllAliases,
  };
};
