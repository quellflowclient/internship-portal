"use client";

import * as React from "react";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui";

/** "Save as PDF": opens the browser's print dialog (pick "Save as PDF" there). `auto` prints once on load. */
export function SavePdfButton({ auto }: { auto?: boolean }) {
  const printed = React.useRef(false);
  React.useEffect(() => {
    if (!auto || printed.current) return;
    printed.current = true;
    const t = setTimeout(() => window.print(), 400);
    return () => clearTimeout(t);
  }, [auto]);
  return (
    <Button type="button" variant="secondary" onClick={() => window.print()} className="shrink-0 print:hidden">
      <Printer aria-hidden />
      Save as PDF
    </Button>
  );
}
