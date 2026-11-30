import Link from "next/link";
import { CalendarDays, Info } from "lucide-react";
import { ButtonLink, Card, CardHeader, Checkbox, Field, FormGrid, Input, Notice, Pill, RadioSegment, Textarea } from "@/components/ui";
import { End, List, MainCell, Wide } from "@/components/list";
import { Drawer } from "@/components/drawer";
import { ActionForm, FieldError, SubmitButton } from "@/components/toast";
import { createClient } from "@/lib/supabase/server";
import { cn, inr } from "@/lib/utils";
import { ENTITLEMENT_FLAGS, PROJECT_OPTIONS, sortPrograms, type Program } from "@/lib/programs";
import { updateProgram } from "@/server/actions/settings";

const CLOSE = "/admin/settings?sec=programs";

const PROJECT_TEXT: Record<string, string> = {
  none: "No project",
  ready_made: "Ready-made project",
  live: "Live project",
};

/** Settings → Programs and pricing (docs/22 §11.1). The price is the default fee for new paid students. */
export async function ProgramsSection({ open }: { open?: string }) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("programs")
    .select("id, code, name, tagline, price_inr, badge, best_for, benefits, entitlements, sort, active");
  const programs = sortPrograms((data ?? []) as Program[]);
  const sel = open ? programs.find((p) => p.id === open) : undefined;

  return (
    <>
      <Card>
        <CardHeader
          title="Programs and pricing"
          info="What a student buys. The price is the default fee for a new paid student. Changing it does not change fees already agreed. Students see the name and benefits, never the price."
          actions={
            <ButtonLink href="/admin/plans" size="sm">
              <CalendarDays aria-hidden />
              Plans
            </ButtonLink>
          }
        />
        <List
          cols="minmax(0,2fr) 140px 90px 110px"
          head={[["Program"], ["Badge", "wide"], ["Status", "wide"], ["Price", "wide-right"]]}
          empty="No programs yet. Run the migrations on this database."
        >
          {programs.map((p, i) => (
            <div
              key={p.id}
              style={{ ["--i" as string]: Math.min(i, 10) }}
              className={cn(
                "qf-list-row qf-row relative min-h-[52px] border-b border-line py-2 transition-colors last:border-b-0 hover:bg-hover",
                p.id === open && "bg-accent-soft",
              )}
            >
              <MainCell
                title={
                  <Link href={`${CLOSE}&open=${p.id}`} scroll={false} className="text-fg no-underline after:absolute after:inset-0 after:content-['']">
                    {p.name}
                  </Link>
                }
                sub={p.tagline ?? PROJECT_TEXT[p.entitlements?.project ?? "none"]}
                narrow={[p.badge, p.active ? null : "inactive"].filter(Boolean).join(", ")}
              />
              <Wide>{p.badge ? <Pill tone="acc">{p.badge}</Pill> : <span className="text-fg-3">—</span>}</Wide>
              <Wide>{p.active ? <Pill tone="ok">Active</Pill> : <Pill>Inactive</Pill>}</Wide>
              <End>
                <span className="text-sm font-semibold tabular-nums">{inr(p.price_inr)}</span>
              </End>
            </div>
          ))}
        </List>
      </Card>

      {sel ? (
        <Drawer
          closeHref={CLOSE}
          title={sel.name}
          sub={`Code ${sel.code}`}
          footer={
            <>
              <ButtonLink href={CLOSE} scroll={false} variant="ghost">
                Cancel
              </ButtonLink>
              <span className="flex-1 max-md:hidden" />
              <SubmitButton form="program-form">Save program</SubmitButton>
            </>
          }
        >
          <ActionForm key={sel.id} id="program-form" action={updateProgram} closeHref={CLOSE} className="flex flex-col gap-4">
            <input type="hidden" name="id" value={sel.id} />
            <Field label="Name" htmlFor="pg-name" required>
              <Input id="pg-name" name="name" required maxLength={80} defaultValue={sel.name} />
              <FieldError name="name" />
            </Field>
            <Field label="Tagline" htmlFor="pg-tagline">
              <Input id="pg-tagline" name="tagline" maxLength={200} defaultValue={sel.tagline ?? ""} />
              <FieldError name="tagline" />
            </Field>
            <FormGrid>
              <Field label="Price (₹)" htmlFor="pg-price" required hint="One-time. Admin only, never shown to students.">
                <Input id="pg-price" name="price_inr" inputMode="numeric" required defaultValue={sel.price_inr} />
                <FieldError name="price_inr" />
              </Field>
              <Field label="Badge" htmlFor="pg-badge" hint="Short, e.g. Most popular.">
                <Input id="pg-badge" name="badge" maxLength={40} defaultValue={sel.badge ?? ""} />
                <FieldError name="badge" />
              </Field>
            </FormGrid>
            <Field label="Best for" htmlFor="pg-best">
              <Input id="pg-best" name="best_for" maxLength={300} defaultValue={sel.best_for ?? ""} />
              <FieldError name="best_for" />
            </Field>
            <Field label="Benefits" htmlFor="pg-benefits" hint="One per line. Students see this list.">
              <Textarea id="pg-benefits" name="benefits" rows={7} defaultValue={(sel.benefits ?? []).join("\n")} />
              <FieldError name="benefits" />
            </Field>
            <fieldset className="flex flex-col gap-2 rounded-[10px] border border-line p-3.5">
              <legend className="px-1 text-xs font-semibold text-fg-2">What the student gets</legend>
              {ENTITLEMENT_FLAGS.map((f) => (
                <Checkbox key={f.key} name={f.key} defaultChecked={!!sel.entitlements?.[f.key]} label={f.label} />
              ))}
              <RadioSegment name="project" label="Project" options={PROJECT_OPTIONS} defaultValue={sel.entitlements?.project ?? "none"}>
                <p className="text-xs text-fg-3">Ready-made: the student uses a project built by our team. Live: the student builds on a project.</p>
                <FieldError name="project" />
              </RadioSegment>
            </fieldset>
            <Checkbox name="active" defaultChecked={sel.active} label="Active. Offered when a paid student is assigned." />
          </ActionForm>
          <Notice tone="info" icon={<Info aria-hidden />}>
            Experience letters need the Experience letter option here, or a stipend enrolment. An owner can override with a reason.
          </Notice>
        </Drawer>
      ) : null}
    </>
  );
}
