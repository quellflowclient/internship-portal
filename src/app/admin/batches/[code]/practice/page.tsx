import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/toast";
import { Card, Field, Input, Notice } from "@/components/ui";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { getBatch } from "@/server/queries/batch";
import { importPracticeBank } from "@/server/actions/practice-admin";

type Quiz = { id: string; title: string; planned_day: string; published_at: string | null; question_count: number };
const example = { quizzes: [{ date: "2027-01-01", topic: "Example topic", questions: [{ number: 1, question: "Example question?", options: { A: "Option A", B: "Option B", C: "Option C", D: "Option D" }, correct_answer: "A" }] }] };
export default async function BatchPractice({ params }: { params: Promise<{ code: string }> }) {
  await requireRole(["admin"]); const { code: raw } = await params, code = decodeURIComponent(raw), batch = await getBatch(code);
  if (!batch) notFound();
  const supabase = await createClient(); const { data, error } = await supabase.rpc("admin_practice_quizzes", { p_batch: batch.batch.id });
  const quizzes = (data ?? []) as Quiz[];
  return <div className="flex max-w-3xl flex-col gap-4 py-5"><h2 className="text-xl font-semibold">Practice quizzes</h2>
    <Notice>Import the common daily bank as JSON. Quizzes open at 7:00 PM IST on their dates and remain available. They do not count as marks.</Notice>
    <Card><div className="flex flex-col gap-4 p-4"><a href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(example,null,2))}`} download="practice-quiz-template.json" className="text-accent-ink underline">Download JSON format</a>
      <ActionForm action={importPracticeBank} className="flex flex-col gap-3"><input type="hidden" name="batch_id" value={batch.batch.id}/><input type="hidden" name="code" value={batch.batch.code}/>
        <Field label="Quiz bank JSON" htmlFor="quiz-bank"><Input id="quiz-bank" type="file" name="file" accept="application/json,.json" required /></Field>
        <div><SubmitButton>Import and schedule</SubmitButton></div>
      </ActionForm></div></Card>
    {error ? <p>Could not load quizzes.</p> : quizzes.length ? quizzes.map((q) => <Card key={q.id}><div className="p-4"><strong>{q.title}</strong><p className="text-sm text-fg-2">{q.planned_day} · {q.question_count} questions · {q.published_at ? "Scheduled" : "Draft"}</p></div></Card>) : <p>No quizzes imported yet.</p>}
  </div>;
}
