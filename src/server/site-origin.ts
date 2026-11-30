import "server-only";
import { headers } from "next/headers";
import { publicEnv } from "@/lib/env";

/** The site's origin for links people copy (NEXT_PUBLIC_SITE_URL, else the request host). */
export async function siteOrigin() {
  const env = publicEnv().NEXT_PUBLIC_SITE_URL;
  if (env) return env.replace(/\/+$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}
