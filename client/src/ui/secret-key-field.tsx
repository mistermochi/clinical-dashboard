import { useId, useState, type ReactNode } from "react";
import { Eye, EyeOff, Trash2 } from "lucide-react";
import { Input } from "../components/ui/input";
import { cn } from "../lib/utils";
import { ConfirmButton } from "./primitives";

/**
 * Reusable secret/API-key field shared across Settings (GitHub,
 * OpenRouter, Tavily, OpenAlex). Shows honest configured/not-set
 * text status, an inline show/hide toggle, and a two-tap Clear button
 * aligned cleanly in the header row.
 */
export function SecretKeyField({
  id: idProp,
  label,
  value,
  onChange,
  placeholder,
  description,
  statusLabel,
  clearConfirmLabel = "Clear key? Tap again",
  onClear,
  error,
  required = false,
  className,
}: {
  id?: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  description?: ReactNode;
  statusLabel?: string;
  clearConfirmLabel?: string;
  onClear?: () => void;
  error?: string | null;
  required?: boolean;
  className?: string;
}) {
  const autoId = useId();
  const id = idProp ?? autoId;
  const descId = description ? `${id}-desc` : undefined;
  const errId = error ? `${id}-err` : undefined;
  const [visible, setVisible] = useState(false);
  const configured = value.trim().length > 0;
  const describedBy = [descId, errId].filter(Boolean).join(" ") || undefined;

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={id}
          className="text-sm font-medium leading-none text-foreground"
        >
          {label}
        </label>
        <div className="flex items-center gap-2 shrink-0">
          <span
            className={cn(
              "text-xs tabular-nums",
              configured ? "text-[var(--done)] font-medium" : "text-muted-foreground",
            )}
          >
            {statusLabel ?? (configured ? "Configured" : "Not set")}
          </span>
          {configured && onClear && (
            <ConfirmButton
              variant="text"
              danger
              type="button"
              confirmLabel={clearConfirmLabel}
              onConfirm={onClear}
              className="h-auto min-h-0 px-1.5 py-0.5 text-xs"
            >
              <Trash2 className="size-3" aria-hidden="true" />
              Clear
            </ConfirmButton>
          )}
        </div>
      </div>

      <div className="relative flex items-center">
        <Input
          id={id}
          type={visible ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          required={required}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className="pr-10 font-mono text-[13px]"
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? `Hide ${label}` : `Show ${label}`}
          aria-pressed={visible}
          className="absolute right-1 inline-flex size-7 cursor-pointer items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {visible ? (
            <EyeOff className="size-3.5" aria-hidden="true" />
          ) : (
            <Eye className="size-3.5" aria-hidden="true" />
          )}
        </button>
      </div>

      {description && (
        <p id={descId} className="text-xs leading-relaxed text-muted-foreground">
          {description}
        </p>
      )}
      {error && (
        <p id={errId} className="text-xs font-medium text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
