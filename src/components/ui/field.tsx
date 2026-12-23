/**
 * File: src/components/ui/field.tsx
 *
 * A labelled form control. Spread the props it hands you onto the control so
 * the label, hint and error are announced with it.
 */

import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Label } from "./label";

interface ControlProps {
  id: string;
  "aria-invalid": boolean | undefined;
  "aria-describedby": string | undefined;
}

interface FieldProps {
  label: string;
  error?: string | null;
  hint?: ReactNode;
  className?: string;
  labelClassName?: string;
  children: (control: ControlProps) => ReactNode;
}

export function Field({
  label,
  error,
  hint,
  className,
  labelClassName,
  children,
}: FieldProps) {
  const id = useId();
  const noteId = `${id}-note`;
  const note = error || hint;

  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={id} className={labelClassName}>
        {label}
      </Label>
      {children({
        id,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": note ? noteId : undefined,
      })}
      {note && (
        <p
          id={noteId}
          className={cn(
            "text-xs",
            error ? "text-red-700 dark:text-red-400" : "text-muted-foreground",
          )}
        >
          {note}
        </p>
      )}
    </div>
  );
}

/** After a failed submit: move focus to the first control marked invalid. */
export function focusFirstInvalid(container: HTMLElement | null) {
  requestAnimationFrame(() => {
    container?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  });
}
