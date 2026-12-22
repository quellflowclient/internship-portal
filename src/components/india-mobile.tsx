"use client";

import { useState } from "react";
import { Input } from "@/components/ui";
import { toE164India } from "@/lib/phone";

type Props = { id: string; name: string; value?: string | null; required?: boolean; disabled?: boolean };

/** A fixed India prefix; form values contain exactly the ten local digits. */
export function IndiaMobile({ id, name, value, required, disabled }: Props) {
  const normalized = toE164India(value);
  const local = normalized ? normalized.slice(3) : value ?? "";
  const [mobile, setMobile] = useState(local);
  return (
    <div className="flex items-center gap-2">
      <span aria-hidden="true" className="shrink-0 text-sm text-fg-3">+91</span>
      <Input id={id} name={name} type="tel" inputMode="numeric" autoComplete="tel-national"
        value={mobile} onChange={(event) => { const next = event.target.value; if (/^[0-9]{0,10}$/.test(next)) setMobile(next); }}
        pattern="[6-9][0-9]{9}" minLength={10}
        placeholder="10-digit mobile number" required={required} disabled={disabled} />
    </div>
  );
}
