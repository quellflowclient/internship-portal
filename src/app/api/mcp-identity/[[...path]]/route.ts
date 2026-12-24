import { internalIssuer, internalPublicJwks } from "@/server/mcp-oauth/internal-identity";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const path = new URL(request.url).pathname;
  const headers = { "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" };
  if (path === "/api/mcp-identity/.well-known/openid-configuration") {
    const issuer = internalIssuer();
    return Response.json({ issuer, jwks_uri: `${issuer}/jwks` }, { headers });
  }
  if (path === "/api/mcp-identity/jwks") return Response.json(internalPublicJwks(), { headers });
  return new Response("Not found", { status: 404 });
}
