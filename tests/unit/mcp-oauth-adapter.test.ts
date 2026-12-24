import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), lookup: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service-role", () => ({
  createAdminClient: () => ({
    rpc: mocks.rpc,
    from: () => ({ select: () => {
      const query = { eq: () => query, or: () => query, maybeSingle: mocks.lookup };
      return query;
    } }),
  }),
}));

import { PortalOAuthAdapter } from "@/server/mcp-oauth/adapter";

describe("OAuth adapter encrypted storage", () => {
  beforeEach(() => {
    vi.stubEnv("MCP_OAUTH_STORAGE_KEY", Buffer.alloc(32, 1).toString("base64url"));
    vi.stubEnv("MCP_OAUTH_INDEX_KEY", Buffer.alloc(32, 2).toString("base64url"));
    mocks.rpc.mockReset().mockResolvedValue({ error: null });
    mocks.lookup.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("encrypts payloads and hashes identifiers, then reads them back", async () => {
    const adapter = new PortalOAuthAdapter("AuthorizationCode");
    await adapter.upsert("secret-code", { grantId: "secret-grant", accountId: "user-123" }, 60);
    const [name, row] = mocks.rpc.mock.calls[0];
    expect(name).toBe("mcp_oauth_artifact_upsert");
    expect(JSON.stringify(row)).not.toMatch(/secret-code|secret-grant|user-123/);
    expect(row.p_id_digest).toMatch(/^[a-f0-9]{64}$/);
    mocks.lookup.mockResolvedValue({ data: { payload_ciphertext: row.p_ciphertext, consumed_at: null }, error: null });
    await expect(adapter.find("secret-code")).resolves.toMatchObject({ grantId: "secret-grant", accountId: "user-123" });
  });

  it("rejects ciphertext modified in storage", async () => {
    const adapter = new PortalOAuthAdapter("AuthorizationCode");
    await adapter.upsert("code", { accountId: "user-123" }, 60);
    const value = mocks.rpc.mock.calls[0][1].p_ciphertext as string;
    const parts = value.split(".");
    parts[3] = (parts[3][0] === "A" ? "B" : "A") + parts[3].slice(1);
    mocks.lookup.mockResolvedValue({ data: { payload_ciphertext: parts.join("."), consumed_at: null }, error: null });
    await expect(adapter.find("code")).rejects.toThrow();
  });

  it("fails closed if an encryption key is missing", async () => {
    vi.stubEnv("MCP_OAUTH_STORAGE_KEY", "");
    await expect(new PortalOAuthAdapter("Session").upsert("id", {}, 60)).rejects.toThrow(/not configured/);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("rejects client registrations that could redirect codes to another site", async () => {
    await expect(new PortalOAuthAdapter("Client").upsert("id", { redirect_uris: ["https://attacker.example/callback"] }, 60)).rejects.toThrow(/invalid_client_metadata/);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
