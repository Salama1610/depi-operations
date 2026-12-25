"use client";

// The upload button of one portal sheet (25 December 2026). The page has two of
// them, one for the students sheet and one for the gigs sheet, and a screen
// reader lists them as two file fields. Both used to be called "Upload" or
// "Upload a new version", so nobody could tell which one they were on. The
// field's name now says which sheet it takes, and starts with the words that are
// shown, so what is read out and what is seen agree. The file field is visually
// hidden (not display:none), so Tab reaches it and Enter opens the file chooser;
// the label around it shows the focus ring.

import { FileUp } from "lucide-react";
import { useT } from "@/lib/i18n/context";

export function SheetUploadButton({
  sheet,
  hasVersion,
  disabled,
  onFile,
}: {
  /** The sheet's own name as shown on its card: "Students sheet" or "Gigs sheet", already translated. */
  sheet: string;
  /** A version is already in use, so this one replaces it. */
  hasVersion: boolean;
  disabled: boolean;
  onFile: (file: File | undefined) => void;
}) {
  const t = useT();
  return (
    <label className="small-btn portal-file">
      <FileUp size={15} aria-hidden="true" /> {hasVersion ? t("Upload a new version") : t("Upload")}
      <input
        type="file"
        className="sr-only"
        accept=".xlsx,.csv"
        aria-label={hasVersion ? t("Upload a new version of the {v0}", { v0: sheet }) : t("Upload the {v0}", { v0: sheet })}
        disabled={disabled}
        onChange={(e) => {
          onFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </label>
  );
}
