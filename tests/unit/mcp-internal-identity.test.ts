import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair, importJWK, jwtVerify, SignJWT } from "jose";

vi.mock("server-only", () => ({}));
vi.mock("@/server/mcp-oauth/issuer", () => ({ oauthIssuer: () => "https://portal.example/api/oauth" }));
import { issueInternalToken, internalPublicJwks } from "@/server/mcp-oauth/internal-identity";
import { createMcpSupabaseClient } from "@/server/mcp-oauth/supabase-client";
import { GET as getIdentity } from "@/app/api/mcp-identity/[[...path]]/route";

const USER = "11111111-1111-4111-8111-111111111111";
let dbPrivate: Record<string, unknown>;
let oauthPrivate: Record<string, unknown>;
let clientBearer: string;

beforeAll(async () => {
  const dbKeys = await generateKeyPair("RS256", { extractable: true });
  const oauthKeys = await generateKeyPair("RS256", { extractable: true });
  dbPrivate = { ...await exportJWK(dbKeys.privateKey), kid: "internal", alg: "RS256", use: "sig" };
  oauthPrivate = { ...await exportJWK(oauthKeys.privateKey), kid: "external", alg: "RS256", use: "sig" };
  vi.stubEnv("MCP_DATABASE_SIGNING_JWK", JSON.stringify(dbPrivate));
  vi.stubEnv("MCP_OAUTH_SIGNING_JWKS", JSON.stringify({ keys: [oauthPrivate] }));
  clientBearer = await new SignJWT({ role: "authenticated", scope: "portal", client_id: "test" })
    .setProtectedHeader({ alg: "RS256", kid: "external" }).setIssuer("https://portal.example/api/oauth")
    .setAudience("https://portal.example/api/mcp").setSubject(USER).setIssuedAt().setExpirationTime("15m").sign(oauthKeys.privateKey);
});
afterAll(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("MCP upstream token isolation", () => {
  it("keeps public internal issuer discovery available while MCP is disabled", async () => {
    vi.stubEnv("MCP_ENABLED", "false");
    const discovery = await getIdentity(new Request("https://portal.example/api/mcp-identity/.well-known/openid-configuration"));
    expect(await discovery.json()).toEqual({ issuer: "https://portal.example/api/mcp-identity", jwks_uri: "https://portal.example/api/mcp-identity/jwks" });
    const jwks = await getIdentity(new Request("https://portal.example/api/mcp-identity/jwks"));
    expect((await jwks.json()).keys).toHaveLength(1);
  });
  it("uses a separate short-lived issuer, key, audience and the verified user", async () => {
    const token = await issueInternalToken(USER);
    const jwks = internalPublicJwks();
    expect(JSON.stringify(jwks)).not.toContain('"d"');
    expect(token).not.toBe(clientBearer);
    const publicKey = await importJWK(jwks.keys[0], "RS256");
    const { payload } = await jwtVerify(token, publicKey, { issuer: "https://portal.example/api/mcp-identity", audience: "authenticated" });
    expect(payload).toMatchObject({ sub: USER, role: "authenticated" });
    expect((payload.exp ?? 0) - (payload.iat ?? 0)).toBe(60);
    await expect(jwtVerify(clientBearer, publicKey, { issuer: "https://portal.example/api/mcp-identity", audience: "authenticated" })).rejects.toThrow();
  });

  it("refuses to use the same signing key for both audiences", () => {
    vi.stubEnv("MCP_DATABASE_SIGNING_JWK", JSON.stringify(oauthPrivate));
    expect(() => internalPublicJwks()).toThrow(/must differ/);
    vi.stubEnv("MCP_DATABASE_SIGNING_JWK", JSON.stringify(dbPrivate));
  });

  it("sends the internal token to Supabase, never the MCP client token", async () => {
    let forwarded = "";
    vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init?: RequestInit) => {
      forwarded = new Headers(init?.headers).get("authorization") ?? "";
      return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
    }));
    const supabase = await createMcpSupabaseClient("https://project.example", "public-key", USER);
    const { error } = await supabase.from("profiles").select("id");
    expect(error).toBeNull();
    expect(forwarded).toMatch(/^Bearer /);
    expect(forwarded).not.toContain(clientBearer);
    const publicKey = await importJWK(internalPublicJwks().keys[0], "RS256");
    const { payload } = await jwtVerify(forwarded.slice(7), publicKey, { issuer: "https://portal.example/api/mcp-identity", audience: "authenticated" });
    expect(payload.sub).toBe(USER);
  });
});
