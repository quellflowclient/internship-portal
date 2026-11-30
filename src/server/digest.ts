/**
 * Today's digest (docs/19 §9 steps 4–5, docs/22 §8).
 * Built from v_attention, so it shows exactly what the Dashboard's "Needs attention" counts.
 * Shown on the admin Dashboard and, from the daily cron, emailed through Resend when
 * RESEND_API_KEY is set and org_settings.digest_enabled is on.
 * Works with the signed-in admin's client (RLS) and with the service client (cron).
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AttentionRow, Tone } from "@/lib/types";
import { formatDate, todayIST } from "@/lib/utils";

export type DigestSection = "follow_ups" | "docs_waiting" | "proof_missing" | "stipend_due" | "behind" | "ending" | "eod";

export interface DigestLine {
  key: string;
  section: DigestSection;
  tone: Tone;
  n: number;
  text: string;
  /** App path, e.g. /admin/leads?due=1 */
  href: string;
}

export interface Digest {
  date: string; // YYYY-MM-DD (IST)
  lines: DigestLine[];
}

export const DIGEST_FROM = "Quellflow Portal <no-reply@internship.quellflow.online>";
const DEFAULT_SITE = "https://internship.quellflow.online";
const ORDER: DigestSection[] = ["follow_ups", "docs_waiting", "proof_missing", "stipend_due", "behind", "ending", "eod"];

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One v_attention row → one digest line (null for rows that are not part of the digest). */
export function digestLine(r: AttentionRow): DigestLine | null {
  if (!(r.n > 0)) return null;
  if (r.key.startsWith("behind_")) {
    const code = r.key.slice(7);
    return { key: r.key, section: "behind", tone: "warn", n: r.n, text: `${code} is ${plural(r.n, "day")} behind plan`, href: `/admin/batches/${encodeURIComponent(code)}` };
  }
  if (r.key.startsWith("ending_")) {
    const code = r.key.slice(7);
    // n = days left (0 = ends today); the view already filters 0..7.
    return {
      key: r.key,
      section: "ending",
      tone: "info",
      n: r.n,
      text: r.n === 0 ? `${code} ends today` : `${code} ends in ${plural(r.n, "day")}`,
      href: `/admin/batches/${encodeURIComponent(code)}/close`,
    };
  }
  switch (r.key) {
    case "follow_ups":
      return { key: r.key, section: "follow_ups", tone: "warn", n: r.n, text: `${plural(r.n, "lead follow-up")} due today`, href: "/admin/leads?due=1" };
    case "docs_waiting":
      return {
        key: r.key,
        section: "docs_waiting",
        tone: "info",
        n: r.n,
        text: `${plural(r.n, "document")} waiting more than 3 days for acceptance`,
        href: "/admin/documents?status=awaiting",
      };
    case "proof_missing":
      return { key: r.key, section: "proof_missing", tone: "bad", n: r.n, text: `${plural(r.n, "payment")} without a saved screenshot`, href: "/admin/payments?proof=missing" };
    case "stipend_due":
      return { key: r.key, section: "stipend_due", tone: "warn", n: r.n, text: `${plural(r.n, "stipend")} due within 5 days`, href: "/admin/payments?tab=stipend" };
    default:
      return null; // e.g. not_assigned: Dashboard only
  }
}

type DigestSource = (supabase: SupabaseClient, today: string) => Promise<DigestLine[]>;

/*
 * ───────────── EXTENSION POINT: EOD missing / at risk (docs/22 §7 A2, A3, A5) ─────────────
 * Add a source here once the EOD tables/columns exist (daily_reports, v_enrollment_stats.eod_*):
 *   A2  "N students have not sent yesterday's EOD"  → section "eod", href the batch Daily → Reports tab
 *   A3  "N students at risk" (eod_pct < min_eod_pct, or 3 missed class days in a row)
 *   A5  sprint tasks due today / overdue
 * Each source reads a view and returns DigestLine[]; buildDigest() merges and orders them.
 * Do not query those tables before their migration has shipped.
 */
const EXTRA_SOURCES: DigestSource[] = [];

/** Today's digest from the views (RLS applies for the admin client; the service client sees all). */
export async function buildDigest(supabase: SupabaseClient, today: string = todayIST()): Promise<Digest> {
  const { data, error } = await supabase.from("v_attention").select("key, tone, n, label, route, filters");
  if (error) throw new Error(`v_attention: ${error.message}`);
  const lines = ((data ?? []) as AttentionRow[]).map(digestLine).filter((l): l is DigestLine => l !== null);
  for (const source of EXTRA_SOURCES) lines.push(...(await source(supabase, today)));
  lines.sort((a, b) => ORDER.indexOf(a.section) - ORDER.indexOf(b.section) || a.key.localeCompare(b.key));
  return { date: today, lines };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

export function siteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || DEFAULT_SITE).replace(/\/+$/, "");
}

export function renderDigestEmail(d: Digest, site: string = siteUrl()) {
  const day = formatDate(`${d.date}T00:00:00+05:30`);
  const subject = `Today's digest, ${day}: ${plural(d.lines.length, "item")}`;
  const items = d.lines
    .map(
      (l) =>
        `<li style="margin:0 0 8px"><a href="${esc(site + l.href)}" style="color:#1f4fd8;text-decoration:none">${esc(l.text)}</a></li>`,
    )
    .join("");
  const html =
    `<div style="font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;color:#1b1f24;max-width:560px">` +
    `<h2 style="font-size:18px;margin:0 0 4px">Today's digest</h2>` +
    `<p style="margin:0 0 16px;color:#5b6470">${esc(day)} · Quellflow Internship Portal</p>` +
    `<ul style="padding-left:18px;margin:0 0 16px">${items}</ul>` +
    `<p style="margin:0;color:#5b6470;font-size:12px">Sent by the portal's daily job at 09:00 IST to the admins.</p>` +
    `</div>`;
  const text = [`Today's digest, ${day}`, "", ...d.lines.map((l) => `- ${l.text}: ${site}${l.href}`)].join("\n");
  return { subject, html, text };
}

export type DigestMailResult = { sent: true; id: string | null; recipients: number } | { sent: false; reason: string };

/**
 * Emails the digest through the Resend HTTP API (no SDK). Needs the service client:
 * reads org_settings.digest_enabled and sends to every active admin.
 * Throws on a Resend error so the cron run is logged as failed.
 */
export async function emailDigest(admin: SupabaseClient, d: Digest): Promise<DigestMailResult> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { sent: false, reason: "RESEND_API_KEY not set" };

  const { data: org, error } = await admin.from("org_settings").select("digest_enabled").eq("id", 1).maybeSingle();
  if (error) throw new Error(`org_settings: ${error.message}`);
  const settings = org as { digest_enabled: boolean } | null;
  if (!settings?.digest_enabled) return { sent: false, reason: "digest is off in Settings" };
  if (!d.lines.length) return { sent: false, reason: "nothing to report" };

  const { data: admins, error: aErr } = await admin.from("profiles").select("email").eq("role", "admin").eq("is_active", true);
  if (aErr) throw new Error(`profiles: ${aErr.message}`);
  const to = ((admins ?? []) as { email: string }[]).map((a) => a.email).filter(Boolean);
  if (!to.length) return { sent: false, reason: "no recipients" };

  const mail = renderDigestEmail(d);
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      // Resend drops a repeat with the same key within 24 h, so a re-run cannot email twice.
      "Idempotency-Key": `qf-digest-${d.date}`,
    },
    body: JSON.stringify({ from: DIGEST_FROM, to, subject: mail.subject, html: mail.html, text: mail.text }),
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status === 409) return { sent: false, reason: "already sent today" };
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json().catch(() => null)) as { id?: string } | null;
  return { sent: true, id: body?.id ?? null, recipients: to.length };
}
