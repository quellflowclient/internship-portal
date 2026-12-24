import type { NextApiRequest, NextApiResponse } from "next";
import { createServerClient, parseCookieHeader, serializeCookieHeader } from "@supabase/ssr";
import { publicEnv } from "@/lib/env";
import { getOAuthProvider } from "@/server/mcp-oauth/provider";
import { oauthIssuer } from "@/server/mcp-oauth/issuer";

export const config = { api: { bodyParser: false, externalResolver: true } };

function html(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

async function currentPortalUser(req: NextApiRequest, res: NextApiResponse) {
  const env = publicEnv();
  const supabase = createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_KEY, {
    cookies: {
      getAll: () => parseCookieHeader(req.headers.cookie ?? "").filter((item): item is { name: string; value: string } => item.value !== undefined),
      setAll: values => {
        const previous = res.getHeader("set-cookie");
        const prior = previous ? (Array.isArray(previous) ? previous.map(String) : [String(previous)]) : [];
        res.setHeader("set-cookie", [...prior, ...values.map(({ name, value, options }) => serializeCookieHeader(name, value, options))]);
      },
    },
  });
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) return null;
  const { data: profile, error } = await supabase.from("profiles").select("full_name,role,is_active").eq("id", data.claims.sub).maybeSingle();
  if (error || !profile?.is_active || !["admin", "student"].includes(profile.role)) return null;
  return { id: data.claims.sub, name: profile.full_name as string, role: profile.role as string };
}

async function readDecision(req: NextApiRequest): Promise<string | null> {
  if (req.headers.origin !== new URL(oauthIssuer()).origin || !req.headers["content-type"]?.startsWith("application/x-www-form-urlencoded")) return null;
  let body = "";
  for await (const chunk of req) {
    body += String(chunk);
    if (body.length > 2048) return null;
  }
  const values = new URLSearchParams(body);
  return values.getAll("decision").length === 1 ? values.get("decision") : null;
}

async function interaction(req: NextApiRequest, res: NextApiResponse, uid: string) {
  const provider = getOAuthProvider();
  const details = await provider.interactionDetails(req, res);
  if (details.uid !== uid || typeof details.params.client_id !== "string") return res.status(400).end("Invalid request");
  const user = await currentPortalUser(req, res);
  if (!user) {
    if (req.method !== "GET") return res.status(403).end("Sign in again");
    return res.redirect(303, `/login?next=${encodeURIComponent(`/api/oauth/interaction/${uid}`)}`);
  }
  if (details.prompt.name === "consent" && details.session?.accountId !== user.id) return res.status(403).end("The signed-in account changed. Start the connection again.");
  if (!["login", "consent"].includes(details.prompt.name)) return res.status(400).end("Unsupported request");
  if (req.method === "GET") {
    const client = await provider.Client.find(details.params.client_id);
    if (!client) return res.status(400).end("Invalid client");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.status(200).send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Connect to Quellflow</title><body style="font-family:system-ui;max-width:36rem;margin:4rem auto;padding:1rem;line-height:1.5"><h1>Connect to Quellflow</h1><p><strong>${html(client.clientName || "Application")}</strong> requests access to your portal account.</p><p>Signed in as <strong>${html(user.name)}</strong> (${html(user.role)}). The connection can read and change information available to your role.</p><p>Return address: ${html(details.params.redirect_uri)}</p><form method="post"><button name="decision" value="allow">${details.prompt.name === "login" ? "Continue" : "Allow"}</button> <button name="decision" value="deny">Deny</button></form></body></html>`);
  }
  if (req.method !== "POST") return res.status(405).end("Method not allowed");
  const decision = await readDecision(req);
  if (decision === "deny") return provider.interactionFinished(req, res, { error: "access_denied", error_description: "User declined access" }, { mergeWithLastSubmission: false });
  if (decision !== "allow") return res.status(403).end("Invalid request");
  if (details.prompt.name === "login") return provider.interactionFinished(req, res, { login: { accountId: user.id } }, { mergeWithLastSubmission: false });

  let grant = details.grantId ? await provider.Grant.find(details.grantId) : undefined;
  if (details.grantId && (!grant || grant.accountId !== user.id || grant.clientId !== details.params.client_id)) return res.status(403).end("Invalid authorization grant");
  if (!grant) grant = new provider.Grant({ accountId: user.id, clientId: details.params.client_id });
  const prompt = details.prompt.details;
  if (Array.isArray(prompt.missingOIDCScope)) grant.addOIDCScope(prompt.missingOIDCScope.join(" "));
  if (Array.isArray(prompt.missingOIDCClaims)) grant.addOIDCClaims(prompt.missingOIDCClaims);
  if (prompt.missingResourceScopes && typeof prompt.missingResourceScopes === "object") {
    for (const [target, scopes] of Object.entries(prompt.missingResourceScopes)) {
      if (target !== `${new URL(oauthIssuer()).origin}/api/mcp` || !Array.isArray(scopes) || scopes.some(scope => scope !== "portal")) return res.status(403).end("Invalid resource scope");
      grant.addResourceScope(target, scopes.join(" "));
    }
  }
  return provider.interactionFinished(req, res, { consent: { grantId: await grant.save() } }, { mergeWithLastSubmission: true });
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (process.env.MCP_ENABLED !== "true") return res.status(404).end("Not found");
  try {
    const path = req.query.path;
    if (Array.isArray(path) && path[0] === "interaction") {
      if (path.length !== 2 || !/^[A-Za-z0-9_-]{1,128}$/.test(path[1])) return res.status(400).end("Invalid request");
      return await interaction(req, res, path[1]);
    }
    // The provider is mounted beneath /api/oauth; its Koa router expects the
    // path relative to that mount, as it would receive from Express mounting.
    let url = req.url ?? "";
    if (!url.startsWith("/api/oauth")) return res.status(400).end("Invalid request");
    const parsed = new URL(url, oauthIssuer());
    if (req.method === "GET" && parsed.pathname === "/api/oauth/auth" && !parsed.searchParams.has("prompt") && parsed.searchParams.get("scope")?.split(" ").includes("offline_access")) {
      parsed.searchParams.set("prompt", "consent");
      url = `${parsed.pathname}${parsed.search}`;
    }
    Object.assign(req, { originalUrl: url });
    req.url = url.slice("/api/oauth".length) || "/";
    return await getOAuthProvider().callback()(req, res);
  } catch {
    if (!res.headersSent) return res.status(400).end("Authorization request expired or is invalid");
    res.end();
  }
}
