/* OpenRouter BYOK fields, shared by the Copilot sidebar section
 * (first-run setup) and GitHub settings. Key + model persist in
 * this browser's localStorage only; the key is sent only to
 * openrouter.ai when a Copilot message is sent. */
import { ConfirmButton, TextField } from "../../ui/primitives";
import {
  type CopilotSettings,
  DEFAULT_MODEL,
  loadCopilotSettings,
  saveCopilotSettings,
} from "../../lib/openrouter";
import { useState } from "react";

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
  return (
    <>
      <label className="ui-field-label">
        OpenRouter API key (this browser only)
        <TextField
          type="password"
          value={value.apiKey}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="sk-or-… from openrouter.ai/keys"
          onChange={(e) => update({ ...value, apiKey: e.target.value })}
        />
      </label>
      {value.apiKey.trim() && (
        <ConfirmButton
          variant="text"
          danger
          type="button"
          confirmLabel="Clear OpenRouter key? Tap again"
          onConfirm={() => update({ ...value, apiKey: "" })}
        >
          Clear key
        </ConfirmButton>
      )}
      <label className="ui-field-label">
        Model
        <TextField
          value={value.model}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder={DEFAULT_MODEL}
          onChange={(e) => update({ ...value, model: e.target.value })}
        />
        <span>
          Any OpenRouter model id. The key stays in this browser and is
          sent only to openrouter.ai when you send a Copilot message.
          Each browser needs its own paste. Never paste the key into
          chat.
        </span>
      </label>
    </>
  );
}
