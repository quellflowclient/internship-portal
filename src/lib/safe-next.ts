/**
 * Where to send the user after sign-in. Only same-site paths are allowed:
 * "//host" and "/\host" are treated by browsers as other sites, so they fall back.
 */
export function safeNext(value: string | null | undefined, fallback = "/"): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  return value;
}

/** API routes (for example the ChatGPT connection consent screen) need a full page load, not a client-side route change. */
export function needsFullNavigation(path: string): boolean {
  return path.startsWith("/api/");
}
