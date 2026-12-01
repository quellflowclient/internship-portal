"use client";

import * as React from "react";

/**
 * The fields an HTML design asks for when issuing (docs/22 §12.5). Posted as f_<key>; cleaned by cleanInputs.
 * Everything else on the design is filled from the student, enrolment, signatory and Settings.
 */
import { FileText } from "lucide-react";
import { FieldError } from "@/components/toast";
import { Field, Input, Select, Textarea } from "@/components/ui";
import type { DocType } from "@/lib/types";
import { inputsFor, isHtmlType, RATING_VALUES, type DesignInput } from "@/server/documents/html/designs";

export function DesignFields({
  type,
  initial,
  bulk = false,
}: {
  type: DocType;
  initial: Record<string, string>;
  /** One form for a whole batch: fields about one student are left out. */
  bulk?: boolean;
}) {
  if (!isHtmlType(type)) return null;
  const specs = inputsFor(type).filter((s) => !bulk || !s.perStudent);
  return (
    <fieldset className="flex flex-col gap-3 rounded-[10px] border border-line p-3" key={type}>
      <legend className="flex items-center gap-1.5 px-1 text-xs font-semibold text-fg-2">
        <FileText className="size-3.5" aria-hidden />
        Printed on the document
      </legend>
      <p className="text-xs text-fg-3">
        Name, college, role, dates, number, QR code, signature and the organisation details are filled in for you.
        {specs.length ? " Fields left empty print what the hint says." : ""}
      </p>
      {specs.map((s) => (
        <DesignField key={s.key} spec={s} value={initial[s.key] ?? ""} />
      ))}
    </fieldset>
  );
}

/**
 * A select that keeps its value. React resets a form after its server action (Preview saves the draft), and a
 * native reset puts an uncontrolled select back on its first option, so "Sign by hand" or the signatory was lost.
 * Controlled, re-synced when the saved value changes, and re-applied after a form reset.
 */
export function KeptSelect({ defaultValue, ...props }: Omit<React.ComponentProps<typeof Select>, "value" | "defaultValue"> & { defaultValue: string }) {
  const [value, setValue] = React.useState(defaultValue);
  const [saved, setSaved] = React.useState(defaultValue);
  if (saved !== defaultValue) {
    setSaved(defaultValue);
    setValue(defaultValue);
  }
  const ref = React.useRef<HTMLSelectElement>(null);
  const current = React.useRef(value);
  current.current = value;
  React.useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    const keep = () => setTimeout(() => {
      if (ref.current) ref.current.value = current.current;
    });
    form.addEventListener("reset", keep);
    return () => form.removeEventListener("reset", keep);
  }, []);
  return <Select {...props} ref={ref} value={value} onChange={(e) => setValue(e.target.value)} />;
}

function DesignField({ spec, value }: { spec: DesignInput; value: string }) {
  const id = `df-f-${spec.key}`;
  const name = `f_${spec.key}`;
  let control: React.ReactNode;
  if (spec.kind === "textarea") {
    control = <Textarea id={id} name={name} defaultValue={value} maxLength={spec.max} rows={3} />;
  } else if (spec.kind === "date") {
    control = <Input id={id} name={name} type="date" defaultValue={value} />;
  } else if (spec.kind === "rating" || spec.kind === "select") {
    const options = spec.kind === "rating" ? RATING_VALUES : (spec.options ?? []);
    control = (
      <KeptSelect id={id} name={name} defaultValue={value}>
        <option value="">{spec.kind === "rating" ? "Rate 0 to 5" : "Choose"}</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {spec.kind === "rating" ? `${o} / 5` : o}
          </option>
        ))}
      </KeptSelect>
    );
  } else {
    control = <Input id={id} name={name} defaultValue={value} maxLength={spec.max} autoComplete="off" />;
  }
  return (
    <Field label={spec.label} htmlFor={id} required={spec.required} hint={spec.hint}>
      {control}
      <FieldError name={name} />
    </Field>
  );
}
