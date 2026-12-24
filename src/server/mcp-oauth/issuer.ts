export function oauthIssuer(): string {
  const value = process.env.MCP_OAUTH_ISSUER;
  if (!value) throw new Error("MCP_OAUTH_ISSUER is required");
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/api/oauth" || url.href !== value) throw new Error("Invalid MCP OAuth issuer");
  if (process.env.VERCEL_ENV === "production" && url.origin !== "https://internship.quellflow.online") throw new Error("Invalid production MCP OAuth issuer");
  return value;
}
