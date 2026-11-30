/**
 * GET /api/cron/daily – Vercel cron, 03:30 UTC = 09:00 IST (vercel.json, docs/19 §9).
 * Vercel sends `Authorization: Bearer ${CRON_SECRET}`; anything else gets 401.
 * 1–3, 6: run_daily_cron() in the database (idempotent, logs a cron_runs row).
 * 4–5: today's digest from v_attention, emailed once a day when RESEND_API_KEY is set and the
 *      digest is on in org_settings. The outcome is added to the same cron_runs row.
 */
import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildDigest, emailDigest } from "@/server/digest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

function authorised(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false;
  const got = Buffer.from(req.headers.get("authorization") ?? "", "utf8");
  const want = Buffer.from(`Bearer ${secret}`, "utf8");
  return got.length === want.length && timingSafeEqual(got, want);
}

type RunResult = { run_id: string; ok: boolean; steps: Record<string, unknown>; error: string | null };

export async function GET(req: Request) {
  if (!authorised(req)) return json({ ok: false, error: "Unauthorized" }, 401);

  let supabase: ReturnType<typeof createAdminClient>;
  try {
    supabase = createAdminClient();
  } catch {
    console.error("[cron/daily] Supabase URL / service key not configured");
    return json({ ok: false, error: "Cron is not configured" }, 500);
  }

  const { data, error } = await supabase.rpc("run_daily_cron");
  if (error || !data) {
    console.error("[cron/daily] run_daily_cron failed", error?.message);
    return json({ ok: false, error: "Daily job could not start" }, 500);
  }
  const run = data as RunResult;

  // Steps 4–5: digest. A second run on the same day does not email again.
  let digest: Record<string, unknown>;
  let digestError: string | null = null;
  try {
    const d = await buildDigest(supabase);
    const { data: earlier, error: eErr } = await supabase
      .from("cron_runs")
      .select("id")
      .eq("ran_on", d.date)
      .neq("id", run.run_id)
      .eq("steps->digest->>sent", "true")
      .limit(1);
    if (eErr) throw new Error(`cron_runs: ${eErr.message}`);
    const mail = earlier?.length ? { sent: false, reason: "already sent today" } : await emailDigest(supabase, d);
    digest = { items: d.lines.length, ...mail };
  } catch (e) {
    digestError = e instanceof Error ? e.message : String(e);
    digest = { sent: false, error: digestError };
    console.error("[cron/daily] digest failed", digestError);
  }

  const ok = run.ok && !digestError;
  const steps = { ...run.steps, digest };
  const { error: logErr } = await supabase
    .from("cron_runs")
    .update({ steps, ok, finished_at: new Date().toISOString(), error: run.error ?? digestError })
    .eq("id", run.run_id);
  if (logErr) console.error("[cron/daily] could not update the run log", logErr.message);

  if (!run.ok) console.error("[cron/daily] daily job failed", run.error);
  return json({ ok, run_id: run.run_id, steps }, ok ? 200 : 500);
}
