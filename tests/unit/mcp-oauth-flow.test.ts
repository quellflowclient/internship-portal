import { createServer, type Server } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { exportJWK, generateKeyPair, jwtVerify, importJWK } from "jose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const state = vi.hoisted(() => ({ user: "11111111-1111-4111-8111-111111111111", active: true, entries: new Map<string, Record<string, unknown>>() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ publicEnv: () => ({ NEXT_PUBLIC_SUPABASE_URL: "https://project.example", NEXT_PUBLIC_SUPABASE_KEY: "test-key" }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { is_active: state.active, role: "student" }, error: null }) }) }) }) }) }));
vi.mock("@supabase/ssr", () => ({
  parseCookieHeader: () => [], serializeCookieHeader: () => "unused",
  createServerClient: () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: state.user } } }) }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { full_name: "Test student", role: "student", is_active: state.active }, error: null }) }) }) }) }),
}));
vi.mock("@/server/mcp-oauth/adapter", () => ({ PortalOAuthAdapter: class {
  constructor(private name: string) {}
  async upsert(id: string, payload: Record<string, unknown>) { state.entries.set(`${this.name}:${id}`, { ...payload }); }
  async find(id: string) { return state.entries.get(`${this.name}:${id}`); }
  async findByUid(uid: string) { return [...state.entries].find(([k, v]) => k.startsWith(`${this.name}:`) && v.uid === uid)?.[1]; }
  async findByUserCode(code: string) { return [...state.entries].find(([k, v]) => k.startsWith(`${this.name}:`) && v.userCode === code)?.[1]; }
  async consume(id: string) { const item = await this.find(id); if (item) item.consumed = Math.floor(Date.now() / 1000); }
  async destroy(id: string) { state.entries.delete(`${this.name}:${id}`); }
  async revokeByGrantId(id: string) { for (const [key, value] of state.entries) if (value.grantId === id) state.entries.delete(key); }
} }));

import handler from "@/pages/api/oauth/[[...path]]";

let server: Server;
let base: string;
let publicKey: Awaited<ReturnType<typeof importJWK>>;
const issuer = "https://portal.example/api/oauth";
const resource = "https://portal.example/api/mcp";
const redirectUri = "https://chatgpt.com/connector_platform_oauth_redirect";
const jar = new Map<string, string>();
async function request(path: string, init: RequestInit = {}) {
  const url = new URL(path, issuer);
  const headers = new Headers(init.headers);
  headers.set("host", "portal.example");
  headers.set("x-forwarded-proto", "https");
  headers.set("x-forwarded-host", "portal.example");
  if (jar.size) headers.set("cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
  const response = await fetch(`${base}${url.pathname}${url.search}`, { ...init, headers, redirect: "manual" });
  for (const cookie of response.headers.getSetCookie()) {
    const first = cookie.split(";")[0];
    const pos = first.indexOf("=");
    if (pos > 0) jar.set(first.slice(0, pos), first.slice(pos + 1));
  }
  return response;
}

beforeAll(async () => {
  const keys = await generateKeyPair("RS256", { extractable: true });
  const privateJwk = { ...await exportJWK(keys.privateKey), kid: "test-key", alg: "RS256", use: "sig" };
  publicKey = await importJWK({ ...await exportJWK(keys.publicKey), kid: "test-key", alg: "RS256", use: "sig" }, "RS256");
  vi.stubEnv("MCP_OAUTH_ISSUER", issuer);
  vi.stubEnv("MCP_ENABLED", "true");
  vi.stubEnv("MCP_OAUTH_COOKIE_KEY", randomBytes(32).toString("base64url"));
  vi.stubEnv("MCP_OAUTH_SIGNING_JWKS", JSON.stringify({ keys: [privateJwk] }));
  server = createServer((req, res) => {
    const pathname = new URL(req.url!, issuer).pathname;
    const parts = pathname.slice("/api/oauth".length).split("/").filter(Boolean);
    Object.assign(req, { query: { path: parts }, cookies: {} });
    Object.assign(res, {
      status(code: number) { res.statusCode = code; return res; },
      send(value: string) { res.end(value); return res; },
      redirect(code: number, location: string) { res.statusCode = code; res.setHeader("Location", location); res.end(); return res; },
    });
    void handler(req as never, res as never);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); vi.unstubAllEnvs(); });

describe("portal OAuth flow", () => {
  it("disables public authorization by default", async () => {
    vi.stubEnv("MCP_ENABLED", "false");
    const response = await request("/api/oauth/.well-known/openid-configuration");
    expect(response.status).toBe(404);
    vi.stubEnv("MCP_ENABLED", "true");
  });
  it("registers a public client, binds the code to PKCE and issues a resource-bound user JWT", async () => {
    const discovery = await request("/api/oauth/.well-known/openid-configuration");
    expect(discovery.status).toBe(200);
    const metadata = await discovery.json();
    expect(metadata.issuer).toBe(issuer);
    expect(metadata.authorization_response_iss_parameter_supported).toBe(true);
    const registered = await request("/api/oauth/reg", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Test app", redirect_uris: [redirectUri], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }) });
    expect(registered.status, await registered.clone().text()).toBe(201);
    const { client_id: clientId } = await registered.json();
    expect(state.entries.get(`Client:${clientId}`)).toMatchObject({ redirect_uris: [redirectUri], token_endpoint_auth_method: "none" });
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const query = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: "code", scope: "openid portal offline_access", resource, state: "test-state", code_challenge: challenge, code_challenge_method: "S256" });
    const noPkce = new URLSearchParams(query); noPkce.delete("code_challenge"); noPkce.delete("code_challenge_method");
    const deniedNoPkce = await request(`/api/oauth/auth?${noPkce}`);
    expect(new URL(deniedNoPkce.headers.get("location")!).searchParams.get("error")).toBeTruthy();
    const wrongTarget = new URLSearchParams(query); wrongTarget.set("resource", "https://attacker.example/api/mcp");
    const deniedTarget = await request(`/api/oauth/auth?${wrongTarget}`);
    expect(new URL(deniedTarget.headers.get("location")!).searchParams.get("error")).toBeTruthy();
    let response = await request(`/api/oauth/auth?${query}`);
    expect(response.status, await response.clone().text()).toBe(303);
    response = await request(response.headers.get("location")!);
    expect(response.status, await response.clone().text()).toBe(200);
    const loginPath = new URL(response.url).pathname;
    const csrf = await request(loginPath, { method: "POST", headers: { origin: "https://attacker.example", "content-type": "application/x-www-form-urlencoded" }, body: "decision=allow" });
    expect(csrf.status).toBe(403);
    response = await request(loginPath, { method: "POST", headers: { origin: "https://portal.example", "content-type": "application/x-www-form-urlencoded" }, body: "decision=allow" });
    expect(response.status, await response.clone().text()).toBe(303);
    expect(new URL(response.headers.get("location")!, issuer).pathname).toMatch(/^\/api\/oauth\//);
    response = await request(response.headers.get("location")!);
    expect(response.status, await response.clone().text()).toBe(303);
    response = await request(response.headers.get("location")!);
    expect(response.status, await response.clone().text()).toBe(200);
    const consentPath = new URL(response.url).pathname;
    state.user = OTHER;
    const wrongAccount = await request(consentPath, { method: "POST", headers: { origin: "https://portal.example", "content-type": "application/x-www-form-urlencoded" }, body: "decision=allow" });
    expect(wrongAccount.status).toBe(403);
    state.user = USER;
    response = await request(consentPath, { method: "POST", headers: { origin: "https://portal.example", "content-type": "application/x-www-form-urlencoded" }, body: "decision=allow" });
    expect(response.status, await response.clone().text()).toBe(303);
    response = await request(response.headers.get("location")!);
    expect(response.status, await response.clone().text()).toBe(303);
    const callback = new URL(response.headers.get("location")!);
    expect(callback.origin + callback.pathname).toBe(redirectUri);
    expect(callback.searchParams.get("state")).toBe("test-state");
    expect(callback.searchParams.get("iss")).toBe(issuer);
    const code = callback.searchParams.get("code")!;
    const tokenParams = { grant_type: "authorization_code", client_id: clientId, redirect_uri: redirectUri, code, code_verifier: verifier, resource };
    const wrongVerifier = await request("/api/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...tokenParams, code_verifier: randomBytes(32).toString("base64url") }) });
    expect(wrongVerifier.status).toBe(400);
    response = await request("/api/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(tokenParams) });
    expect(response.status, await response.clone().text()).toBe(200);
    const token = await response.json();
    const { payload } = await jwtVerify(token.access_token, publicKey, { issuer, audience: resource });
    expect(payload).toMatchObject({ sub: USER, aud: resource, role: "authenticated", client_id: clientId });
    expect(typeof payload.scope).toBe("string");
    expect((payload.scope as string).split(" ")).toContain("portal");
    expect(String(payload.scope).split(" ")).toContain("portal");
    expect(typeof token.refresh_token).toBe("string");
    response = await request("/api/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", client_id: clientId, refresh_token: token.refresh_token, resource }) });
    expect(response.status, await response.clone().text()).toBe(200);
    const refreshed = await response.json();
    const refreshedPayload = await jwtVerify(refreshed.access_token, publicKey, { issuer, audience: resource });
    expect(refreshedPayload.payload).toMatchObject({ sub: USER, aud: resource, role: "authenticated", client_id: clientId });
    expect(String(refreshedPayload.payload.scope).split(" ")).toContain("portal");
    state.active = false;
    const disabled = await request("/api/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", client_id: clientId, refresh_token: refreshed.refresh_token, resource }) });
    expect(disabled.status).toBe(400);
    state.active = true;
    response = await request("/api/oauth/token/revocation", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: refreshed.refresh_token, client_id: clientId }) });
    expect(response.status, await response.clone().text()).toBe(200);
    response = await request("/api/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", client_id: clientId, refresh_token: refreshed.refresh_token, resource }) });
    expect(response.status).toBe(400);
    response = await request("/api/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(tokenParams) });
    expect(response.status).toBe(400);
    state.user = OTHER;
    response = await request(`/api/oauth/auth?${query}`);
    expect(response.status).toBe(303);
    expect(new URL(response.headers.get("location")!, issuer).pathname).toMatch(/^\/api\/oauth\/interaction\//);
  });
});
