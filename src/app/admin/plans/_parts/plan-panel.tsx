import Link from "next/link";
import { CalendarDays, Eye, Info, Lock, Printer } from "lucide-react";
import { Drawer } from "@/components/drawer";
import { ActionForm, CopyButton, FieldError, SubmitButton } from "@/components/toast";
import { ButtonLink, Checkbox, Field, IconAnchor, Notice, RadioSegment, Textarea } from "@/components/ui";
import { updateLibraryPlan } from "@/server/actions/plan-library";
import { NewShareLink } from "./new-share-link";
import { plural, publicPath, USE_OPTIONS, type LibraryPlan } from "./shared";

/** Plans → ?open=<course plan id>: use, public summary, share link. Items open the template editor (?tpl=). */
export function PlanPanel({
  plan,
  origin,
  items,
  version,
  batches,
  closeHref,
  itemsHref,
}: {
  plan: LibraryPlan;
  origin: string;
  items: number | undefined;
  version: number | undefined;
  batches: number;
  closeHref: string;
  itemsHref: string;
}) {
  const url = `${origin}${publicPath(plan.share_token)}`;
  const name = plan.courses?.name ?? "Course plan";
  const live = plan.share_enabled && plan.active && plan.courses?.active !== false;

  return (
    <Drawer
      closeHref={closeHref}
      title={`${name}, ${plan.duration_days} days`}
      sub={[plan.courses?.code, version ? `version ${version}` : "no items yet", plural(batches, "batch", "batches")].filter(Boolean).join(", ")}
      footer={
        <>
          <ButtonLink href={closeHref} scroll={false} variant="ghost">
            Cancel
          </ButtonLink>
          <span className="flex-1 max-md:hidden" />
          <SubmitButton form="lib-plan-form">Save plan</SubmitButton>
        </>
      }
    >
      <div className="flex flex-col gap-2.5 rounded-xl border border-line p-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <b className="block text-sm font-semibold">Plan items</b>
            <span className="text-xs text-fg-3">{items === undefined ? "No items yet" : plural(items, "item")}</span>
          </div>
          <ButtonLink href={itemsHref} scroll={false} size="sm">
            <CalendarDays aria-hidden />
            Edit items
          </ButtonLink>
        </div>
      </div>

      <div className="flex flex-col gap-2.5">
        <div className="flex min-w-0 items-center gap-1.5 rounded-lg border border-line bg-surface-2 py-1 pr-1 pl-2.5">
          <code className="min-w-0 flex-1 font-mono text-xs font-medium break-all text-fg">{url}</code>
          <CopyButton text={url} label="Copy link" small />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <IconAnchor href={url} label="Open the public page" outline>
            <Eye aria-hidden />
          </IconAnchor>
          <IconAnchor href={`${url}?print=1`} label="Open printable page" outline>
            <Printer aria-hidden />
          </IconAnchor>
          <span className="text-xs text-fg-3">No dates and no fee on this page.</span>
        </div>
        <div>
          <NewShareLink key={plan.share_token} planId={plan.id} origin={origin} />
        </div>
        {!live ? (
          <Notice tone="warn" icon={<Lock aria-hidden />}>
            {!plan.active ? (
              "This plan is inactive, so the link shows “not active”. Turn it on below."
            ) : plan.courses?.active === false ? (
              "This tech stack is inactive, so the link shows “not active”."
            ) : (
              "The share link is off. The page shows “not active”."
            )}
          </Notice>
        ) : null}
      </div>

      <ActionForm key={`${plan.id}-${plan.batch_use}-${plan.share_enabled}-${plan.active}`} id="lib-plan-form" action={updateLibraryPlan} closeHref={closeHref} className="flex flex-col gap-4">
        <input type="hidden" name="id" value={plan.id} />
        <RadioSegment name="batch_use" label="Use" options={USE_OPTIONS} defaultValue={plan.batch_use}>
          <p className="text-xs text-fg-3">Reference only plans can be shared and printed, but New batch does not list them.</p>
          <FieldError name="batch_use" />
        </RadioSegment>
        <Field label="Summary" htmlFor="lib-summary" hint="A short intro at the top of the public page. Up to 600 characters. No fees.">
          <Textarea id="lib-summary" name="summary" maxLength={600} rows={4} defaultValue={plan.summary ?? ""} />
          <FieldError name="summary" />
        </Field>
        <Checkbox name="share_enabled" defaultChecked={plan.share_enabled} label="Share link is on" />
        <Checkbox name="active" defaultChecked={plan.active} label="Active. Off hides the plan from New batch and turns off the public page." />
      </ActionForm>

      <Notice tone="info" icon={<Info aria-hidden />}>
        Plans have no price. What a student pays comes from their program in{" "}
        <Link href="/admin/settings?sec=programs" className="font-semibold text-accent-ink">
          Settings, Programs and pricing
        </Link>
        .
      </Notice>
    </Drawer>
  );
}
