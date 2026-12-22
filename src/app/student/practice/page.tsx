import Link from "next/link";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { getMyEnrollments } from "../_parts/data";
import { PracticeQuestion } from "./question";

type Quiz = { id: string; title: string; planned_day: string; question_count: number; checked_count: number };
type Detail = { title: string; questions: { id: string; question: string; options: { id: string; label: string }[] }[] };
export default async function PracticePage({ searchParams }: { searchParams: Promise<{ e?: string; q?: string }> }) {
  await requireRole(["student"]);
  const params = await searchParams, enrollments = await getMyEnrollments(), supabase = await createClient();
  const enrollment = enrollments.find((e) => e.enrollment_id === params.e) ?? enrollments[0];
  if (!enrollment) return <main className="p-5"><h1>Practice</h1><p>No batch assigned yet.</p></main>;
  const { data, error } = await supabase.rpc("student_practice_quizzes", { p_enrollment: enrollment.enrollment_id });
  if (error) return <main className="p-5"><h1>Practice</h1><p>Practice is unavailable. Please try again later.</p></main>;
  const quizzes = (data ?? []) as Quiz[];
  const selected = quizzes.find((q) => q.id === params.q);
  const detailResult = selected ? await supabase.rpc("student_practice_quiz", { p_enrollment: enrollment.enrollment_id, p_quiz: selected.id }) : null;
  const detail = detailResult?.data as Detail | null;
  return <main className="mx-auto flex max-w-3xl flex-col gap-4 p-4"><h1 className="text-2xl font-bold">Practice quizzes</h1>
    <p className="text-sm text-fg-2">Self-check only. Answers are not used for marks. Published quizzes remain available.</p>
    {enrollments.length > 1 ? <nav className="flex gap-3">{enrollments.map((e) => <Link key={e.enrollment_id} href={`/student/practice?e=${encodeURIComponent(e.enrollment_id)}`}>{e.batch_code}</Link>)}</nav> : null}
    {selected ? <><Link href={`/student/practice?e=${encodeURIComponent(enrollment.enrollment_id)}`}>← All quizzes</Link><h2 className="text-xl font-semibold">{detail?.title ?? selected.title}</h2>
      {detail?.questions ? detail.questions.map((q,i) => <PracticeQuestion key={q.id} enrollment={enrollment.enrollment_id} question={q} index={i} />) : <p>Quiz could not be loaded.</p>}</> :
      quizzes.length ? quizzes.map((q) => <Link className="rounded-xl border border-line bg-surface p-4" key={q.id} href={`/student/practice?e=${encodeURIComponent(enrollment.enrollment_id)}&q=${encodeURIComponent(q.id)}`}><strong>{q.title}</strong><br/><span className="text-sm text-fg-2">{q.planned_day} · {q.question_count} questions</span></Link>) : <p>No quizzes available yet.</p>}
  </main>;
}
