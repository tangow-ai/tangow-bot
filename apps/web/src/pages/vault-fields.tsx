import { Input, InputGroup, InputGroupAddon, InputGroupInput, Label } from "@tangow/ui-web";
import type { ChangeEvent, ComponentProps, ReactNode } from "react";
import { useId } from "react";

export function VaultDetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-3 gap-4 px-3.5 py-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="col-span-2 min-w-0 wrap-anywhere whitespace-pre-line">{children}</dd>
    </div>
  );
}

export function LabeledInput({
  label,
  hint,
  error,
  trailing,
  onChange,
  ...props
}: {
  label: ReactNode;
  hint?: string;
  error?: string;
  trailing?: ReactNode;
  required?: boolean;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
  autoComplete?: string;
  autoFocus?: boolean;
  readOnly?: boolean;
  inputMode?: ComponentProps<typeof Input>["inputMode"];
  maxLength?: number;
}) {
  const id = useId();
  const field = {
    id,
    "aria-invalid": Boolean(error),
    "aria-describedby": error || hint ? `${id}-hint` : undefined,
    onChange: (event: ChangeEvent<HTMLInputElement>) => onChange(event.target.value),
    ...props,
  };
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      {trailing ? (
        <InputGroup>
          <InputGroupInput {...field} />
          <InputGroupAddon align="inline-end">{trailing}</InputGroupAddon>
        </InputGroup>
      ) : (
        <Input {...field} />
      )}
      {error ? (
        <p id={`${id}-hint`} role="alert" className="text-meta text-destructive">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-meta text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
