/**
 * Dashboard → "Today's digest" (docs/22 §8): the same lines the 09:00 email carries,
 * plus the last daily-job run. Soft-fails (e.g. before migration 0012 is live) so the
 * Dashboard never breaks because of it.
 */
import Link from "next/link";
import { Card, CardHeader, Pill, toneClass } from "@/components/ui";
import { Sk } from "@/components/skeleton";
import { createClient } from "@/lib/supabase/server";
import { buildDigest, type Digest } from "@/server/digest";
import { cn, formatDateTime } from "@/lib/utils";

type LastRun = { started_at: string; ok: boolean | null; error: string | null };

export async function DigestCard() {
  const supabase = await createClient();
  const [digest, runRes, orgRes] = await Promise.all([
    buildDigest(supabase).catch((): Digest | null => null),
    supabase.from("cron_runs").select("started_at, ok, error").order("started_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("org_settings").select("digest_enabled").eq("id", 1).maybeSingle(),
  ]);
  const last = runRes.error ? null : (runRes.data as LastRun | null);
  const emailOn = !orgRes.error && Boolean((orgRes.data as { digest_enabled?: boolean } | null)?.digest_enabled);

  return (
    <Card>
      <CardHeader
        title="Today’s digest"
        info="What the daily job emails to admins at 09:00 IST. Email needs RESEND_API_KEY and the digest switched on."
        actions={<Pill tone={emailOn ? "ok" : "mute"}>{emailOn ? "Email on" : "Email off"}</Pill>}
      />
      <div className="flex flex-col gap-2.5 px-4 py-3">
        {digest === null ? (
          <p className="text-sm text-fg-3">The digest could not be loaded.</p>
        ) : digest.lines.length ? (
          <ul className="flex flex-wrap gap-2">
            {digest.lines.map((l) => (
              <li key={l.key}>
                <Link
                  href={l.href}
                  className={cn("inline-flex min-h-8 items-center rounded-full px-3 text-xs font-semibold no-underline hover:opacity-85", toneClass(l.tone))}
                >
                  {l.text}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fg-3">Nothing in today’s digest.</p>
        )}
        <small className="text-xs text-fg-3">
          {last
            ? `Daily job last ran ${formatDateTime(last.started_at)}${last.ok === false ? ", with an error" : last.ok ? ", OK" : ""}.`
            : "The daily job has not run yet."}
        </small>
      </div>
    </Card>
  );
}

export function DigestCardSkeleton() {
  return (
    <Card aria-busy="true" aria-label="Loading today’s digest">
      <div className="border-b border-line px-4 py-4">
        <Sk className="h-3.5 w-32" />
      </div>
      <div className="flex gap-2 px-4 py-3">
        <Sk className="h-7 w-40 rounded-full" />
        <Sk className="h-7 w-32 rounded-full" />
      </div>
    </Card>
  );
}
