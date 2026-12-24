import "server-only";
import { createPrivateKey, createPublicKey, randomUUID, type JsonWebKey } from "node:crypto";
import { SignJWT } from "jose";
import { oauthIssuer } from "./issuer";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function internalIssuer(): string {
  return `${new URL(oauthIssuer()).origin}/api/mcp-identity`;
}

/** A separate key and issuer ensure that a ChatGPT bearer cannot be used at Supabase. */
function signingMaterial() {
  const raw = process.env.MCP_DATABASE_SIGNING_JWK;
  const oauthKeys = process.env.MCP_OAUTH_SIGNING_JWKS;
  if (!raw || !oauthKeys) throw new Error("MCP internal signing keys are not configured");
  let jwk: JsonWebKey & { kid?: string; alg?: string };
  let publicOAuthKeys: { keys?: Array<{ kty?: string; n?: string; e?: string }> };
  try { jwk = JSON.parse(raw); publicOAuthKeys = JSON.parse(oauthKeys); } catch { throw new Error("Invalid MCP signing key configuration"); }
  if (jwk.kty !== "RSA" || jwk.alg !== "RS256" || typeof jwk.kid !== "string" || !jwk.kid || typeof jwk.d !== "string" || !Array.isArray(publicOAuthKeys.keys)) throw new Error("Invalid MCP internal signing key");
  const privateKey = createPrivateKey({ key: jwk, format: "jwk" });
  if ((privateKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) throw new Error("Invalid MCP internal signing key");
  const derived = createPublicKey(privateKey).export({ format: "jwk" });
  if (publicOAuthKeys.keys.some(key => key.kty === "RSA" && key.n === derived.n && key.e === derived.e)) throw new Error("MCP and internal signing keys must differ");
  return { privateKey, publicJwk: { kty: "RSA", n: derived.n, e: derived.e, kid: jwk.kid, alg: "RS256", use: "sig" } };
}

export function internalPublicJwks() {
  return { keys: [signingMaterial().publicJwk] };
}

export async function issueInternalToken(userId: string): Promise<string> {
  if (!UUID.test(userId)) throw new Error("Invalid portal subject");
  const { privateKey, publicJwk } = signingMaterial();
  return new SignJWT({ role: "authenticated" })
    .setProtectedHeader({ alg: "RS256", kid: publicJwk.kid, typ: "JWT" })
    .setIssuer(internalIssuer()).setAudience("authenticated").setSubject(userId)
    .setIssuedAt().setExpirationTime("60s").setJti(randomUUID()).sign(privateKey);
}
