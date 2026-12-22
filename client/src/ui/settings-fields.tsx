import { useState, type ReactNode } from "react";
import { Separator } from "../components/ui/separator";
import {
  OPENALEX_KEY_STORAGE,
  TAVILY_KEY_STORAGE,
  storageGet,
  storageSet,
} from "../storage";
import { SecretKeyField } from "./secret-key-field";

/**
 * Optional Tavily / OpenAlex API key fields, shared by the Evidence
 * Queries panel and Settings. Reads and writes the same localStorage keys.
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
  const [localTavily, setLocalTavily] = useState(
    () => storageGet(TAVILY_KEY_STORAGE) ?? "",
  );
  const [localOpenAlex, setLocalOpenAlex] = useState(
    () => storageGet(OPENALEX_KEY_STORAGE) ?? "",
  );

  const tavilyField = (
    <SecretKeyField
      key="tavily"
      label="Tavily API key"
      value={tavilyKey ?? localTavily}
      statusLabel={(tavilyKey ?? localTavily).trim() ? "Configured" : "Optional"}
      placeholder="Free key from tavily.com"
      clearConfirmLabel="Clear key? Tap again"
      onChange={(next) => {
        setLocalTavily(next);
        onTavilyKey?.(next);
        storageSet(TAVILY_KEY_STORAGE, next);
      }}
      onClear={() => {
        setLocalTavily("");
        onTavilyKey?.("");
        storageSet(TAVILY_KEY_STORAGE, "");
      }}
      description={
        tavilyNote ??
        "Lifts the keyless guideline-sites search limit. Stored in this browser only."
      }
    />
  );

  const openAlexField = (
    <SecretKeyField
      key="openalex"
      label="OpenAlex API key"
      value={openAlexKey ?? localOpenAlex}
      statusLabel={(openAlexKey ?? localOpenAlex).trim() ? "Configured" : "Optional"}
      placeholder="Free key from openalex.org"
      clearConfirmLabel="Clear key? Tap again"
      onChange={(next) => {
        setLocalOpenAlex(next);
        onOpenAlexKey?.(next);
        storageSet(OPENALEX_KEY_STORAGE, next);
      }}
      onClear={() => {
        setLocalOpenAlex("");
        onOpenAlexKey?.("");
        storageSet(OPENALEX_KEY_STORAGE, "");
      }}
      description="Lifts the citation-enrichment request budget. Stored in this browser only."
    />
  );

  return (
    <div className="flex flex-col gap-4">
      {order === "tavily-first" ? (
        <>
          {tavilyField}
          <Separator />
          {openAlexField}
        </>
      ) : (
        <>
          {openAlexField}
          <Separator />
          {tavilyField}
        </>
      )}
    </div>
  );
}
