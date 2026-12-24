import { describe, expect, it } from "vitest";
import { portalResourcePolicy } from "@/server/mcp-oauth/resource-policy";

describe("MCP OAuth resource policy", () => {
  const resource = "https://internship.quellflow.online/api/mcp";
  it("issues short-lived resource-bound tokens only for the portal endpoint", async () => {
    const policy = portalResourcePolicy(resource);
    expect(await policy.defaultResource()).toBe(resource);
    await expect(policy.defaultResource(null, null, [resource, "https://attacker.example/api/mcp"])).rejects.toThrow();
    await expect(policy.getResourceServerInfo(null, resource)).resolves.toMatchObject({ audience: resource, accessTokenFormat: "jwt", accessTokenTTL: 900 });
    await expect(policy.getResourceServerInfo(null, "https://attacker.example/api/mcp")).rejects.toThrow();
  });
  it.each(["http://example.com/api/mcp", "https://example.com/api/mcp?x=1", "https://example.com/api/mcp/", "https://user@example.com/api/mcp"])("rejects an unsafe or noncanonical resource %s", value => {
    expect(() => portalResourcePolicy(value)).toThrow();
  });
});
