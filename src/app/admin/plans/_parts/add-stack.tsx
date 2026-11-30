import { Info } from "lucide-react";
import { Drawer } from "@/components/drawer";
import { ActionForm, FieldError, SubmitButton } from "@/components/toast";
import { ButtonLink, Field, Input, Notice, RadioSegment } from "@/components/ui";
import { addTechStack } from "@/server/actions/plan-library";
import { USE_OPTIONS } from "./shared";

/** Plans → ?new=1: a new course (2-letter code + name) with its 30, 60 and 90 day plans. */
export function AddStackPanel({ closeHref }: { closeHref: string }) {
  return (
    <Drawer
      closeHref={closeHref}
      title="Add tech stack"
      sub="Creates its 30, 60 and 90 day plans"
      footer={
        <>
          <ButtonLink href={closeHref} scroll={false} variant="ghost">
            Cancel
          </ButtonLink>
          <span className="flex-1 max-md:hidden" />
          <SubmitButton form="add-stack-form" pendingText="Adding…">
            Add tech stack
          </SubmitButton>
        </>
      }
    >
      <ActionForm id="add-stack-form" action={addTechStack} className="flex flex-col gap-4">
        <Field label="Code" htmlFor="st-code" required hint="2 letters, used in batch codes. For example CY.">
          <Input
            id="st-code"
            name="code"
            required
            minLength={2}
            maxLength={2}
            autoCapitalize="characters"
            autoComplete="off"
            className="uppercase"
          />
          <FieldError name="code" />
        </Field>
        <Field label="Name" htmlFor="st-name" required>
          <Input id="st-name" name="name" required maxLength={80} placeholder="Cyber Security" />
          <FieldError name="name" />
        </Field>
        <RadioSegment name="batch_use" label="Use" options={USE_OPTIONS} defaultValue="reference">
          <FieldError name="batch_use" />
        </RadioSegment>
      </ActionForm>
      <Notice tone="info" icon={<Info aria-hidden />}>
        The plans start with no items and a fee of 0. Add items here and set fees in Settings, Course plans.
      </Notice>
    </Drawer>
  );
}
