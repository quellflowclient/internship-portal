import { errors } from "oidc-provider";
import type { ResourceServer } from "oidc-provider";

/** Limit issued access tokens to this portal's MCP endpoint. */
export function portalResourcePolicy(resource: string) {
  const parsed = new URL(resource);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== "/api/mcp") {
    throw new Error("Invalid MCP resource URL");
  }
  return {
    defaultResource: async (_context?: unknown, _client?: unknown, candidates?: readonly string[]) => {
      if (candidates && (candidates.length !== 1 || candidates[0] !== resource)) throw new errors.InvalidTarget();
      return resource;
    },
    getResourceServerInfo: async (_context: unknown, target: string): Promise<ResourceServer> => {
      if (target !== resource) throw new errors.InvalidTarget();
      return { scope: "portal", audience: resource, accessTokenFormat: "jwt", accessTokenTTL: 900 };
    },
  };
}
