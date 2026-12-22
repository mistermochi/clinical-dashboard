/* OpenRouter BYOK fields, shared by the Copilot sidebar section
 * (first-run setup) and Settings. Key + model persist in this
 * browser's localStorage only; the key is sent only to openrouter.ai
 * when a Copilot message is sent. */
import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { Input } from "../../components/ui/input";
import { Separator } from "../../components/ui/separator";
import {
  type CopilotSettings,
  DEFAULT_MODEL,
  loadCopilotSettings,
  saveCopilotSettings,
} from "../../lib/openrouter";
import { SecretKeyField } from "../../ui/secret-key-field";

export function CopilotSettingsFields({
  settings,
  onChange,
}: {
  /** Controlled when the shell owns Copilot state; otherwise local. */
  settings?: CopilotSettings;
  onChange?: (next: CopilotSettings) => void;
}) {
  const [local, setLocal] = useState<CopilotSettings>(() =>
    loadCopilotSettings(),
  );
  const value = settings ?? local;
  const update = (next: CopilotSettings) => {
    setLocal(next);
    if (onChange) onChange(next);
    else saveCopilotSettings(next);
  };
  const isCustomModel =
    value.model.trim().length > 0 && value.model.trim() !== DEFAULT_MODEL;

  return (
    <div className="flex flex-col gap-4">
      <SecretKeyField
        label="OpenRouter API key"
        value={value.apiKey}
        onChange={(apiKey) => update({ ...value, apiKey })}
        onClear={() => update({ ...value, apiKey: "" })}
        clearConfirmLabel="Clear key? Tap again"
        placeholder="sk-or-… from openrouter.ai/keys"
        description="Stored in this browser only and sent only to openrouter.ai when you send a Copilot message."
      />

      <Separator />

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="copilot-model-input"
            className="text-sm font-medium leading-none text-foreground"
          >
            Model
          </label>
          {isCustomModel && (
            <button
              type="button"
              onClick={() => update({ ...value, model: DEFAULT_MODEL })}
              className="inline-flex cursor-pointer items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
            >
              <RotateCcw className="size-3" aria-hidden="true" />
              Reset to default
            </button>
          )}
        </div>
        <Input
          id="copilot-model-input"
          value={value.model}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder={DEFAULT_MODEL}
          onChange={(e) => update({ ...value, model: e.target.value })}
          className="font-mono text-[13px]"
        />
        <p className="text-xs leading-relaxed text-muted-foreground">
          Any OpenRouter model ID. Leave blank to use{" "}
          <span className="font-mono">{DEFAULT_MODEL}</span>.
        </p>
      </div>
    </div>
  );
}
