"use server";
import { z } from "zod";
import { assertStudent } from "@/server/guard";

export async function checkPracticeAnswer(enrollment: string, question: string, option: string): Promise<{ ok: boolean; correct?: boolean; message?: string }> {
  const parsed = z.tuple([z.uuid(), z.uuid(), z.uuid()]).safeParse([enrollment, question, option]);
  if (!parsed.success) return { ok: false, message: "Invalid question." };
  const { supabase } = await assertStudent();
  const { data, error } = await supabase.rpc("check_practice_answer", { p_enrollment: enrollment, p_question: question, p_option: option });
  if (error || !data) return { ok: false, message: "Could not check this answer. Please try again." };
  const result = data as { correct: boolean };
  return { ok: true, correct: result.correct };
}
