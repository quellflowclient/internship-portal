"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { assertAdmin } from "@/server/guard";
import { done, fail, type ActionResult } from "@/server/result";

const question = z.object({ number: z.number().int().positive(), question: z.string().trim().min(1).max(1000),
 options: z.object({ A: z.string().trim().min(1).max(500), B: z.string().trim().min(1).max(500), C: z.string().trim().min(1).max(500), D: z.string().trim().min(1).max(500) }),
 correct_answer: z.enum(["A","B","C","D"]) });
const bank = z.object({ quizzes: z.array(z.object({ date: z.iso.date(), topic: z.string().trim().min(1).max(120), questions: z.array(question).min(1).max(30) })).min(1).max(366) });
export async function importPracticeBank(_previous: ActionResult, fd: FormData): Promise<ActionResult> {
  const { supabase } = await assertAdmin();
  const batchId = z.uuid().safeParse(fd.get("batch_id"));
  const code = z.string().min(1).max(100).safeParse(fd.get("code"));
  const file = fd.get("file");
  if (!batchId.success || !code.success || !(file instanceof File) || !file.size || file.size > 800_000) return fail("Choose a JSON bank file up to 800 KB.");
  let json: unknown; try { json = JSON.parse(await file.text()); } catch { return fail("The selected file is not valid JSON."); }
  const parsed = bank.safeParse(json);
  if (!parsed.success) return fail("The quiz bank does not match the reference format. Check dates, questions and answers.");
  const days = parsed.data.quizzes.map((q) => ({ date: q.date, title: q.topic,
    questions: q.questions.map((x) => ({ question: x.question, options: (["A","B","C","D"] as const).map((key) => ({ label: x.options[key], correct: x.correct_answer === key })) })) }));
  const { data, error } = await supabase.rpc("import_practice_bank", { p_batch: batchId.data, p_days: days });
  if (error) return fail("Quiz import failed. Check that all dates are within this batch and no date already has a quiz. No quizzes were imported.");
  revalidatePath(`/admin/batches/${encodeURIComponent(code.data)}/practice`);
  return done(`${data} quizzes imported and scheduled for 7:00 PM IST on their dates.`);
}
