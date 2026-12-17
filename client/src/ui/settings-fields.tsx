import { OPENALEX_KEY_STORAGE, TAVILY_KEY_STORAGE, storageGet, storageSet } from "../storage";
import { useState, type ReactNode } from "react";
import { TextField } from "./primitives";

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
    <label className="ui-field-label" key="tavily">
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
  );
  const openAlexField = (
    <label className="ui-field-label" key="openalex">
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
