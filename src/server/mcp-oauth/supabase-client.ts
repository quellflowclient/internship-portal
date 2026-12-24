import "server-only";
import { createClient } from "@supabase/supabase-js";
import { issueInternalToken } from "./internal-identity";

/** Never forward the externally presented MCP bearer to the database API. */
export async function createMcpSupabaseClient(url: string, publishableKey: string, verifiedUserId: string) {
  return createClient(url, publishableKey, { accessToken: () => issueInternalToken(verifiedUserId), auth: { persistSession: false, autoRefreshToken: false } });
}
