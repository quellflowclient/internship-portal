"use client";

/**
 * Documents → Issue document → For: whole batch. Makes one draft per student of the batch (posted to
 * createBatchDrafts); the list then shows the drafts to preview and "Issue all". Fields about one student
 * (perStudent) are not asked here; those types are issued one by one.
 */
import * as React from "react";
import { Users } from "lucide-react";
import { ActionForm, FieldError } from "@/components/toast";
import { Field, Notice, Select } from "@/components/ui";
import { DOC_TYPE_LABEL } from "@/lib/labels";
import type { DocType } from "@/lib/types";
import { createBatchDrafts } from "@/server/actions/documents";
import { BULK_DOC_TYPES } from "@/server/documents/html/designs";
import { DesignFields } from "./design-fields";

export interface BatchChoice {
  id: string;
  label: string;
}

const WHO: Partial<Record<DocType, string>> = {
  certificate: "Students marked completed and eligible (attendance, tasks and daily reports over the minimums).",
  course_certificate: "Students marked completed.",
};

export function BatchIssueForm({
  formId,
  batches,
  initialBatch,
  initialType,
  closeHref,
}: {
  formId: string;
  batches: BatchChoice[];
  initialBatch: string;
  initialType: DocType;
  closeHref: string;
}) {
  const [type, setType] = React.useState<DocType>(BULK_DOC_TYPES.includes(initialType) ? initialType : "offer");
  return (
    <ActionForm action={createBatchDrafts} closeHref={closeHref} id={formId} className="flex flex-col gap-4">
      <Field label="Batch" htmlFor="bf-batch" required>
        <Select id="bf-batch" name="batch_id" defaultValue={initialBatch}>
          <option value="">Choose a batch</option>
          {batches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.label}
            </option>
          ))}
        </Select>
        <FieldError name="batch_id" />
      </Field>

      <Field label="Document" htmlFor="bf-type" required hint="Letters about one student (experience, LOR, KPI, project) are issued one by one.">
        <Select id="bf-type" name="type" value={type} onChange={(e) => setType(e.target.value as DocType)}>
          {BULK_DOC_TYPES.map((t) => (
            <option key={t} value={t}>
              {DOC_TYPE_LABEL[t]}
            </option>
          ))}
        </Select>
        <FieldError name="type" />
      </Field>

      <Notice icon={<Users aria-hidden />}>
        {WHO[type] ?? "Every assigned, active or completed student of the batch."} Students who already have this document, or a draft of it, are
        skipped. Each student gets their own draft with their own details; nothing is issued until you press Issue all.
      </Notice>

      <DesignFields type={type} initial={{}} bulk />
    </ActionForm>
  );
}
