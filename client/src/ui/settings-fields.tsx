import { OPENALEX_KEY_STORAGE, TAVILY_KEY_STORAGE, storageGet, storageSet } from "../storage";
import { useState, type ReactNode } from "react";
import { ConfirmButton, TextField } from "./primitives";

/**
 * The optional Tavily / OpenAlex API key fields, shared by the Evidence
 * Queries panel and GitHub settings (previously duplicated with independent
 * state). Storage keys and formats are unchanged. A parent that needs the
 * live values (Evidence search) passes them controlled; otherwise the
 * component owns the state, reading and writing the same localStorage keys.
 */
export function SettingsFields({
  order = "tavily-first",
  tavilyKey,
  onTavilyKey,
  openAlexKey,
  onOpenAlexKey,
  tavilyNote,
}: {
  order?: "tavily-first" | "openalex-first";
  tavilyKey?: string;
  onTavilyKey?: (value: string) => void;
  openAlexKey?: string;
  onOpenAlexKey?: (value: string) => void;
  tavilyNote?: ReactNode;
}) {
  const [localTavily, setLocalTavily] = useState(() => storageGet(TAVILY_KEY_STORAGE) ?? "");
  const [localOpenAlex, setLocalOpenAlex] = useState(() => storageGet(OPENALEX_KEY_STORAGE) ?? "");

  const tavilyField = (
    <div key="tavily">
    <label className="ui-field-label">
      Tavily API key (optional, this browser only)
      <TextField
        type="password"
        value={tavilyKey ?? localTavily}
        autoComplete="off"
        placeholder="Free key from tavily.com — lifts the keyless guideline-sites limit"
        onChange={(e) => {
          setLocalTavily(e.target.value);
          onTavilyKey?.(e.target.value);
          storageSet(TAVILY_KEY_STORAGE, e.target.value);
        }}
      />
      {tavilyNote}
    </label>
      {(tavilyKey ?? localTavily).trim() && (
        <ConfirmButton
          variant="text"
          danger
          type="button"
          confirmLabel="Clear Tavily key? Tap again"
          onConfirm={() => {
            setLocalTavily("");
            onTavilyKey?.("");
            storageSet(TAVILY_KEY_STORAGE, "");
          }}
        >
          Clear key
        </ConfirmButton>
      )}
    </div>
  );
  const openAlexField = (
    <div key="openalex">
    <label className="ui-field-label">
      OpenAlex API key (optional, this browser only)
      <TextField
        type="password"
        value={openAlexKey ?? localOpenAlex}
        autoComplete="off"
        placeholder="Free key from openalex.org — lifts citation-enrichment budget"
        onChange={(e) => {
          setLocalOpenAlex(e.target.value);
          onOpenAlexKey?.(e.target.value);
          storageSet(OPENALEX_KEY_STORAGE, e.target.value);
        }}
      />
    </label>
      {(openAlexKey ?? localOpenAlex).trim() && (
        <ConfirmButton
          variant="text"
          danger
          type="button"
          confirmLabel="Clear OpenAlex key? Tap again"
          onConfirm={() => {
            setLocalOpenAlex("");
            onOpenAlexKey?.("");
            storageSet(OPENALEX_KEY_STORAGE, "");
          }}
        >
          Clear key
        </ConfirmButton>
      )}
    </div>
  );

  return order === "tavily-first" ? (
    <>
      {tavilyField}
      {openAlexField}
    </>
  ) : (
    <>
      {openAlexField}
      {tavilyField}
    </>
  );
}
