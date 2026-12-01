"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui";
import { newPlanShareLink } from "@/server/actions/plan-library";
import { publicPath } from "./shared";

/** Plans panel: make a new share token (confirm first). The old link stops working; the new one is copied. */
export function NewShareLink({ planId, origin }: { planId: string; origin: string }) {
  const toast = useToast();
  const router = useRouter();
  const [asking, setAsking] = React.useState(false);
  const [pending, start] = React.useTransition();

  if (!asking) {
    return (
      <Button type="button" variant="secondary" size="sm" onClick={() => setAsking(true)}>
        <RefreshCw aria-hidden />
        New share link
      </Button>
    );
  }

  return (
    <div role="group" aria-label="Confirm new share link" className="flex w-full flex-col gap-2 rounded-lg border border-line bg-surface-2 p-3">
      <p className="text-sm">The old link stops working for everyone who has it. Make a new link?</p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="danger"
          disabled={pending}
          aria-busy={pending}
          onClick={() =>
            start(async () => {
              const r = await newPlanShareLink(planId);
              if (!r.ok) {
                toast(r.message, { tone: "error" });
                return;
              }
              setAsking(false);
              const url = `${origin}${publicPath(r.token)}`;
              try {
                await navigator.clipboard.writeText(url);
                toast("New link made and copied. The old link no longer works.");
              } catch {
                toast("New link made. The old link no longer works.");
              }
              router.refresh();
            })
          }
        >
          {pending ? "Making…" : "Yes, new link"}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => setAsking(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
