/**
 * File path: src/features/quick-tools/pages/UnitConverter.tsx
 *
 * Upgraded Unit Converter:
 * - Fixes 0 and negative number scientific-notation bug
 * - Synchronous useMemo calculation (eliminates stale-unit flash on category switch)
 * - 8 categories: Length, Weight, Temperature, Volume, Area, Speed, Time, Digital (SI & IEC)
 * - Wired Copy & Clear buttons, "All Units" reference table, semantic tokens & full a11y
 */

import React, { useState, useMemo } from "react";
import { ArrowRightLeft, Copy, Check, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

type UnitCategory =
  | "length"
  | "weight"
  | "temperature"
  | "volume"
  | "area"
  | "speed"
  | "time"
  | "digital";

interface UnitDef {
  id: string;
  name: string;
  symbol: string;
  factor?: number; // Conversion factor to category base unit
}

const CATEGORY_LABELS: Record<UnitCategory, string> = {
  length: "Length",
  weight: "Weight / Mass",
  temperature: "Temperature",
  volume: "Volume",
  area: "Area",
  speed: "Speed",
  time: "Time",
  digital: "Digital Storage",
};

const UNITS: Record<UnitCategory, UnitDef[]> = {
  length: [
    { id: "m", name: "Meters", symbol: "m", factor: 1 },
    { id: "km", name: "Kilometers", symbol: "km", factor: 1000 },
    { id: "cm", name: "Centimeters", symbol: "cm", factor: 0.01 },
    { id: "mm", name: "Millimeters", symbol: "mm", factor: 0.001 },
    { id: "mi", name: "Miles", symbol: "mi", factor: 1609.344 },
    { id: "yd", name: "Yards", symbol: "yd", factor: 0.9144 },
    { id: "ft", name: "Feet", symbol: "ft", factor: 0.3048 },
    { id: "in", name: "Inches", symbol: "in", factor: 0.0254 },
  ],
  weight: [
    { id: "kg", name: "Kilograms", symbol: "kg", factor: 1 },
    { id: "g", name: "Grams", symbol: "g", factor: 0.001 },
    { id: "mg", name: "Milligrams", symbol: "mg", factor: 0.000001 },
    { id: "t", name: "Metric Tons", symbol: "t", factor: 1000 },
    { id: "lb", name: "Pounds", symbol: "lb", factor: 0.45359237 },
    { id: "oz", name: "Ounces", symbol: "oz", factor: 0.028349523125 },
  ],
  temperature: [
    { id: "c", name: "Celsius", symbol: "°C" },
    { id: "f", name: "Fahrenheit", symbol: "°F" },
    { id: "k", name: "Kelvin", symbol: "K" },
  ],
  volume: [
    { id: "l", name: "Liters", symbol: "L", factor: 1 },
    { id: "ml", name: "Milliliters", symbol: "mL", factor: 0.001 },
    { id: "m3", name: "Cubic Meters", symbol: "m³", factor: 1000 },
    { id: "gal", name: "US Gallons", symbol: "gal", factor: 3.785411784 },
    { id: "qt", name: "US Quarts", symbol: "qt", factor: 0.946352946 },
    { id: "cup", name: "US Cups", symbol: "cup", factor: 0.2365882365 },
    { id: "floz", name: "US Fluid Ounces", symbol: "fl oz", factor: 0.0295735295625 },
  ],
  area: [
    { id: "m2", name: "Square Meters", symbol: "m²", factor: 1 },
    { id: "km2", name: "Square Kilometers", symbol: "km²", factor: 1_000_000 },
    { id: "ha", name: "Hectares", symbol: "ha", factor: 10_000 },
    { id: "ac", name: "Acres", symbol: "ac", factor: 4046.8564224 },
    { id: "ft2", name: "Square Feet", symbol: "ft²", factor: 0.09290304 },
    { id: "in2", name: "Square Inches", symbol: "in²", factor: 0.00064516 },
  ],
  speed: [
    { id: "mps", name: "Meters / sec", symbol: "m/s", factor: 1 },
    { id: "kph", name: "Kilometers / hr", symbol: "km/h", factor: 1 / 3.6 },
    { id: "mph", name: "Miles / hr", symbol: "mph", factor: 0.44704 },
    { id: "kn", name: "Knots", symbol: "kn", factor: 0.5144444444 },
  ],
  time: [
    { id: "s", name: "Seconds", symbol: "s", factor: 1 },
    { id: "ms", name: "Milliseconds", symbol: "ms", factor: 0.001 },
    { id: "min", name: "Minutes", symbol: "min", factor: 60 },
    { id: "hr", name: "Hours", symbol: "hr", factor: 3600 },
    { id: "day", name: "Days", symbol: "d", factor: 86400 },
    { id: "wk", name: "Weeks", symbol: "wk", factor: 604800 },
  ],
  digital: [
    { id: "bit", name: "Bits", symbol: "b", factor: 0.125 },
    { id: "b", name: "Bytes", symbol: "B", factor: 1 },
    { id: "kb", name: "Kilobytes (SI 1000)", symbol: "KB", factor: 1_000 },
    { id: "kib", name: "Kibibytes (1024)", symbol: "KiB", factor: 1_024 },
    { id: "mb", name: "Megabytes (SI)", symbol: "MB", factor: 1_000_000 },
    { id: "mib", name: "Mebibytes (1024²)", symbol: "MiB", factor: 1_048_576 },
    { id: "gb", name: "Gigabytes (SI)", symbol: "GB", factor: 1_000_000_000 },
    { id: "gib", name: "Gibibytes (1024³)", symbol: "GiB", factor: 1_073_741_824 },
    { id: "tb", name: "Terabytes (SI)", symbol: "TB", factor: 1_000_000_000_000 },
    { id: "tib", name: "Tebibytes (1024⁴)", symbol: "TiB", factor: 1_099_511_627_776 },
  ],
};

function convertNumericValue(
  category: UnitCategory,
  value: number,
  fromId: string,
  toId: string,
): number {
  if (fromId === toId) return value;
  if (category === "temperature") {
    let celsius = value;
    if (fromId === "f") celsius = ((value - 32) * 5) / 9;
    else if (fromId === "k") celsius = value - 273.15;

    if (toId === "f") return (celsius * 9) / 5 + 32;
    if (toId === "k") return celsius + 273.15;
    return celsius;
  }
  const fromDef = UNITS[category].find((u) => u.id === fromId);
  const toDef = UNITS[category].find((u) => u.id === toId);
  if (!fromDef?.factor || !toDef?.factor) return value;
  return (value * fromDef.factor) / toDef.factor;
}

function formatConvertedNumber(res: number): string {
  if (!Number.isFinite(res)) return "—";
  if (res === 0) return "0";
  const abs = Math.abs(res);
  if (abs < 0.0001 || abs >= 1e12) {
    return res.toExponential(4);
  }
  return parseFloat(res.toFixed(6)).toString();
}

export const UnitConverter: React.FC = () => {
  const [category, setCategory] = useState<UnitCategory>("length");
  const [fromUnit, setFromUnit] = useState<string>("m");
  const [toUnit, setToUnit] = useState<string>("ft");
  const [inputValue, setInputValue] = useState<string>("1");
  const [copied, setCopied] = useState(false);

  const handleCategoryChange = (nextCategory: UnitCategory) => {
    setCategory(nextCategory);
    const list = UNITS[nextCategory];
    setFromUnit(list[0].id);
    setToUnit(list[1]?.id ?? list[0].id);
  };

  const parsedInput = useMemo(() => {
    if (inputValue.trim() === "") return null;
    const n = Number(inputValue);
    return Number.isFinite(n) ? n : null;
  }, [inputValue]);

  const result = useMemo(() => {
    if (parsedInput === null) return "";
    return formatConvertedNumber(
      convertNumericValue(category, parsedInput, fromUnit, toUnit),
    );
  }, [category, parsedInput, fromUnit, toUnit]);

  const allConversions = useMemo(() => {
    if (parsedInput === null) return [];
    return UNITS[category].map((u) => ({
      unit: u,
      formatted: formatConvertedNumber(
        convertNumericValue(category, parsedInput, fromUnit, u.id),
      ),
    }));
  }, [category, parsedInput, fromUnit]);

  const handleSwap = () => {
    setFromUnit(toUnit);
    setToUnit(fromUnit);
  };

  const handleCopy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  const currentUnits = UNITS[category];
  const toUnitMeta = currentUnits.find((u) => u.id === toUnit);

  return (
    <div className="h-full overflow-y-auto bg-background text-foreground p-6">
      <div className="mx-auto max-w-4xl space-y-6">
        {/* Category Tabs */}
        <div
          role="tablist"
          aria-label="Unit categories"
          className="flex flex-wrap gap-1.5"
        >
          {(Object.keys(UNITS) as UnitCategory[]).map((cat) => {
            const active = category === cat;
            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleCategoryChange(cat)}
                className={cn(
                  "px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors",
                  active
                    ? "bg-primary text-primary-foreground border-primary shadow-xs"
                    : "bg-card text-muted-foreground border-border hover:text-foreground hover:bg-muted/60",
                )}
              >
                {CATEGORY_LABELS[cat]}
              </button>
            );
          })}
        </div>

        {/* Main Converter Card */}
        <div className="rounded-xl border border-border bg-card text-card-foreground p-6 shadow-sm space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-end gap-4">
            {/* From */}
            <div className="space-y-2">
              <Label htmlFor="uc-from-value" className="text-xs">
                From
              </Label>
              <Select value={fromUnit} onValueChange={setFromUnit}>
                <SelectTrigger aria-label="From unit" className="bg-background">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {currentUnits.map((u) => (
                    <SelectItem key={u.id} value={u.id}>
                      {u.name} ({u.symbol})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                id="uc-from-value"
                type="number"
                step="any"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder="Enter value..."
                className="font-mono text-base h-11 bg-background"
              />
            </div>

            {/* Swap Button */}
            <div className="flex justify-center pb-1">
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={handleSwap}
                aria-label="Swap units"
                title="Swap units"
                className="h-10 w-10 rounded-full"
              >
                <ArrowRightLeft className="h-4 w-4" />
              </Button>
            </div>

            {/* To */}
            <div className="space-y-2">
              <Label htmlFor="uc-to-result" className="text-xs">
                To
              </Label>
              <Select value={toUnit} onValueChange={setToUnit}>
                <SelectTrigger aria-label="To unit" className="bg-background">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {currentUnits.map((u) => (
                    <SelectItem key={u.id} value={u.id}>
                      {u.name} ({u.symbol})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div
                id="uc-to-result"
                aria-live="polite"
                className="h-11 px-3 rounded-md border border-border bg-muted/40 flex items-center justify-between gap-2 overflow-x-auto"
              >
                <span className="font-mono text-base font-semibold text-foreground truncate">
                  {result || "—"}
                </span>
                {toUnitMeta && (
                  <span className="text-xs font-mono text-muted-foreground shrink-0">
                    {toUnitMeta.symbol}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setInputValue("")}
              disabled={!inputValue}
              className="gap-1.5 text-xs text-muted-foreground hover:text-foreground"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleCopy}
              disabled={!result}
              className="gap-1.5 text-xs"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy Result
                </>
              )}
            </Button>
          </div>
        </div>

        {/* All Units Reference Grid */}
        {allConversions.length > 0 && (
          <div className="rounded-xl border border-border bg-card text-card-foreground p-5 shadow-xs space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              All {CATEGORY_LABELS[category]} Equivalents
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
              {allConversions.map(({ unit, formatted }) => (
                <div
                  key={unit.id}
                  className={cn(
                    "rounded-lg border px-3 py-2 flex items-baseline justify-between gap-2 text-xs",
                    unit.id === toUnit
                      ? "border-primary/40 bg-primary/5"
                      : "border-border bg-background",
                  )}
                >
                  <span className="text-muted-foreground truncate">
                    {unit.name}
                  </span>
                  <span className="font-mono font-semibold text-foreground shrink-0">
                    {formatted} {unit.symbol}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
