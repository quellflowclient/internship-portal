// Imported by a Pages Router API route, where "server-only" throws; never import from client code.
import { Provider, interactionPolicy } from "oidc-provider";
import type { JWKS } from "oidc-provider";
import { createAdminClient } from "@/lib/supabase/service-role";
import { PortalOAuthAdapter } from "./adapter";
import { portalResourcePolicy } from "./resource-policy";
import { oauthIssuer } from "./issuer";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

let instance: Provider | undefined;
export function getOAuthProvider(): Provider {
  if (instance) return instance;
  const issuer = oauthIssuer();
  const resource = `${new URL(issuer).origin}/api/mcp`;
  const cookieKey = process.env.MCP_OAUTH_COOKIE_KEY;
  if (!cookieKey || !/^[A-Za-z0-9_-]{43}$/.test(cookieKey)) throw new Error("MCP OAuth cookie key is not configured");
  const keyJson = process.env.MCP_OAUTH_SIGNING_JWKS;
  if (!keyJson) throw new Error("MCP OAuth signing keys are not configured");
  const jwks = JSON.parse(keyJson) as JWKS;
  if (!Array.isArray(jwks.keys) || !jwks.keys.some(key => typeof key.kid === "string" && typeof key.d === "string" && key.kty === "RSA" && key.alg === "RS256")) throw new Error("MCP OAuth RSA signing key is not configured");

  const policy = interactionPolicy.base();
  const login = policy.get("login");
  if (!login) throw new Error("OAuth login prompt unavailable");
  // The portal login must be checked for each new connection, even when an
  // old provider session cookie exists for a different portal account.
  login.checks.add(new interactionPolicy.Check("portal_session", "Verify the current portal account", ctx => !ctx.oidc.result?.login));

  instance = new Provider(issuer, {
    adapter: PortalOAuthAdapter,
    jwks,
    cookies: { keys: [cookieKey], short: { httpOnly: true, sameSite: "lax", secure: true }, long: { httpOnly: true, sameSite: "lax", secure: true } },
    responseTypes: ["code"],
    scopes: ["openid", "offline_access"],
    ttl: { AccessToken: 900, AuthorizationCode: 120, IdToken: 900, Interaction: 600, Session: 3600, Grant: 2592000, RefreshToken: 2592000 },
    pkce: { required: () => true },
    features: {
      devInteractions: { enabled: false },
      registration: { enabled: true },
      revocation: { enabled: true },
      resourceIndicators: { enabled: true, ...portalResourcePolicy(resource) },
    },
    interactions: { policy, url: (_ctx, interaction) => `/api/oauth/interaction/${interaction.uid}` },
    issueRefreshToken: (ctx, client) => client.grantTypeAllowed("refresh_token") && ctx.oidc.grant?.getOIDCScopeFiltered(["offline_access"]) === "offline_access",
    extraTokenClaims: (_ctx, token) => "accountId" in token && token.accountId ? { role: "authenticated" } : undefined,
    findAccount: async (_ctx, id) => {
      if (!UUID.test(id)) return undefined;
      const { data, error } = await createAdminClient().from("profiles").select("is_active,role").eq("id", id).maybeSingle();
      if (error || !data?.is_active || !["admin", "student"].includes(data.role)) return undefined;
      return { accountId: id, claims: async () => ({ sub: id }) };
    },
  });
  instance.proxy = true;
  return instance;
}
