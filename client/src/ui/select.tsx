import {
  Children,
  Fragment,
  isValidElement,
  type ChangeEvent,
  type ComponentPropsWithRef,
  type ReactElement,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";
import {
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectRoot,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/* ---------- Select (backed by Radix / shadcn Select) ---------- */

const EMPTY_SELECT_VALUE = "__sh_empty__";

interface ParsedOption {
  value: string;
  label: ReactNode;
  disabled?: boolean;
}

function collectOptions(children: ReactNode, out: ParsedOption[] = []): ParsedOption[] {
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;
    const el = child as ReactElement<{
      value?: string | number;
      disabled?: boolean;
      children?: ReactNode;
    }>;
    if (el.type === Fragment) {
      collectOptions(el.props.children, out);
      return;
    }
    if (el.type === "optgroup") {
      collectOptions(el.props.children, out);
      return;
    }
    if (el.type === "option") {
      const rawValue =
        el.props.value !== undefined
          ? String(el.props.value)
          : typeof el.props.children === "string" || typeof el.props.children === "number"
            ? String(el.props.children)
            : "";
      out.push({
        value: rawValue,
        label: el.props.children,
        disabled: el.props.disabled,
      });
    }
  });
  return out;
}

function encodeValue(val: string): string {
  return val === "" ? EMPTY_SELECT_VALUE : val;
}

function decodeValue(val: string): string {
  return val === EMPTY_SELECT_VALUE ? "" : val;
}

/**
 * Unified shadcn/ui dropdown backed by @radix-ui/react-select.
 * Accepts standard `<option>` children and `onChange` events so every
 * select in the app gets a cohesive floating menu, keyboard navigation,
 * and checkmark selection without rewriting every caller.
 */
export function Select({
  className,
  children,
  value,
  defaultValue,
  onChange,
  disabled,
  id,
  name,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
  required,
}: ComponentPropsWithRef<"select">) {
  const options = collectOptions(children);
  const controlled = value !== undefined;
  const encodedValue = controlled
    ? encodeValue(Array.isArray(value) ? (value[0] ?? "") : String(value))
    : undefined;
  const encodedDefault =
    !controlled && defaultValue !== undefined
      ? encodeValue(Array.isArray(defaultValue) ? (defaultValue[0] ?? "") : String(defaultValue))
      : undefined;

  const emptyOpt = options.find((o) => o.value === "");

  const handleValueChange = (nextEncoded: string) => {
    if (!onChange) return;
    const nextValue = decodeValue(nextEncoded);
    const event = {
      target: { value: nextValue, name: name ?? "" },
      currentTarget: { value: nextValue, name: name ?? "" },
    } as ChangeEvent<HTMLSelectElement>;
    onChange(event);
  };

  return (
    <SelectRoot
      value={encodedValue}
      defaultValue={encodedDefault}
      onValueChange={handleValueChange}
      disabled={disabled}
      name={name}
      required={required}
    >
      <SelectTrigger
        id={id}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        className={cn(className)}
      >
        <SelectValue placeholder={emptyOpt?.label ?? "Select…"} />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {options.map((opt, idx) => (
            <SelectItem
              key={`${opt.value}-${idx}`}
              value={encodeValue(opt.value)}
              disabled={opt.disabled}
            >
              {opt.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </SelectRoot>
  );
}
