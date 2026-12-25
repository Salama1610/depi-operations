"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A "choose a file" button the keyboard can reach (25 December 2026).
 *
 * The app drew its file buttons as a label around an <input type="file"
 * hidden>. A hidden input cannot take focus, so Tab skipped the button and
 * only a mouse could open it. Here the input is visually hidden instead: it
 * stays in the tab order, Enter or Space opens the file chooser, a screen
 * reader names it by the label's text, and the label shows the focus ring
 * (app/ui-shell.css).
 *
 * The input is emptied after each choice, so choosing the same file again
 * still counts as a choice.
 */
export function FilePicker({
  accept,
  onFile,
  disabled,
  capture,
  className,
  children,
}: {
  accept: string;
  onFile: (file: File) => void;
  disabled?: boolean;
  capture?: "user" | "environment";
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={cn("file-picker", disabled && "is-disabled", className)}>
      {children}
      <input
        type="file"
        className="sr-only"
        accept={accept}
        capture={capture}
        disabled={disabled}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onFile(file);
        }}
      />
    </label>
  );
}
