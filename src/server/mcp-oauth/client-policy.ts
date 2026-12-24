import { errors } from "oidc-provider";

/** This integration is for ChatGPT; never issue a code to an arbitrary site. */
export function validateRegisteredClient(payload: Record<string, unknown>): void {
  const redirects = payload.redirect_uris;
  const permitted = (value: unknown) => typeof value === "string" && (
    value === "https://chatgpt.com/connector_platform_oauth_redirect" ||
    /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(value)
  );
  if (!Array.isArray(redirects) || redirects.length < 1 || redirects.length > 5 || !redirects.every(permitted)) {
    throw new errors.InvalidClientMetadata("Only ChatGPT redirect URIs are allowed");
  }
}
