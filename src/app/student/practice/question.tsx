"use client";
import { useState } from "react";
import { checkPracticeAnswer } from "@/server/actions/practice";

type Question = { id: string; question: string; options: { id: string; label: string }[] };
export function PracticeQuestion({ enrollment, question, index }: { enrollment: string; question: Question; index: number }) {
  const [choice,setChoice] = useState("");
  const [feedback,setFeedback] = useState("");
  const [busy,setBusy] = useState(false);
  async function check() {
    if (!choice || busy) return;
    setBusy(true); const result = await checkPracticeAnswer(enrollment,question.id,choice); setBusy(false);
    setFeedback(result.ok ? result.correct ? "Correct." : "Not quite. Try another answer." : result.message ?? "Please try again.");
  }
  return <section className="rounded-xl border border-line bg-surface p-4"><h2 className="font-semibold">{index + 1}. {question.question}</h2>
    <div className="mt-3 flex flex-col gap-2">{question.options.map((option) => <label key={option.id} className="flex gap-2"><input type="radio" name={`q-${question.id}`} checked={choice === option.id} onChange={() => { setChoice(option.id); setFeedback(""); }} />{option.label}</label>)}</div>
    <button type="button" className="mt-3 rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={!choice || busy} onClick={check}>Check answer</button>
    {feedback ? <p className="mt-2 text-sm" role="status">{feedback}</p> : null}
  </section>;
}
