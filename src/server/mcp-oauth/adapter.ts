// Imported by a Pages Router API route, where "server-only" throws; never import from client code.
import { createHmac } from "node:crypto";
import { CompactEncrypt, compactDecrypt } from "jose";
import type { Adapter, AdapterPayload } from "oidc-provider";
import { createAdminClient } from "@/lib/supabase/service-role";
import { validateRegisteredClient } from "./client-policy";

/** Separate random 32-byte base64url keys, provisioned outside source control. */
function key(name: "MCP_OAUTH_STORAGE_KEY" | "MCP_OAUTH_INDEX_KEY"): Uint8Array {
  const raw = process.env[name];
  if (!raw || !/^[A-Za-z0-9_-]{43}$/.test(raw)) throw new Error(`${name} is not configured`);
  const bytes = Buffer.from(raw, "base64url");
  if (bytes.length !== 32) throw new Error(`${name} is invalid`);
  return bytes;
}

function digest(namespace: string, value: string): string {
  return createHmac("sha256", key("MCP_OAUTH_INDEX_KEY")).update(namespace).update("\0").update(value).digest("hex");
}

type Stored = { payload_ciphertext: string; consumed_at: string | null };

/** oidc-provider's durable, server-only storage. Plain OAuth state never enters the database. */
export class PortalOAuthAdapter implements Adapter {
  constructor(private readonly model: string) {}

  async upsert(id: string, payload: AdapterPayload, expiresIn?: number): Promise<void> {
    if (expiresIn !== undefined && (!Number.isFinite(expiresIn) || expiresIn < 0)) throw new Error("Invalid OAuth expiry");
    if (this.model === "Client") validateRegisteredClient(payload);
    const encoded = new TextEncoder().encode(JSON.stringify(payload));
    const ciphertext = await new CompactEncrypt(encoded).setProtectedHeader({ alg: "dir", enc: "A256GCM" }).encrypt(key("MCP_OAUTH_STORAGE_KEY"));
    const { error } = await createAdminClient().rpc("mcp_oauth_artifact_upsert", {
      p_model: this.model,
      p_id_digest: digest(`id:${this.model}`, id),
      p_ciphertext: ciphertext,
      p_grant_digest: payload.grantId ? digest("grant", payload.grantId) : null,
      p_uid_digest: payload.uid ? digest(`uid:${this.model}`, payload.uid) : null,
      p_user_code_digest: payload.userCode ? digest(`user-code:${this.model}`, payload.userCode) : null,
      p_expires_at: expiresIn === undefined ? null : new Date(Date.now() + expiresIn * 1000).toISOString(),
    });
    if (error) throw new Error("OAuth state could not be saved");
  }

  private async lookup(field: "id_digest" | "uid_digest" | "user_code_digest", value: string): Promise<AdapterPayload | undefined> {
    const { data, error } = await createAdminClient().from("mcp_oauth_artifacts").select("payload_ciphertext,consumed_at")
      .eq("model", this.model).eq(field, value).or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`).maybeSingle();
    if (error) throw new Error("OAuth state could not be read");
    if (!data) return undefined;
    const row = data as Stored;
    const { plaintext, protectedHeader } = await compactDecrypt(row.payload_ciphertext, key("MCP_OAUTH_STORAGE_KEY"), { keyManagementAlgorithms: ["dir"], contentEncryptionAlgorithms: ["A256GCM"] });
    if (protectedHeader.alg !== "dir" || protectedHeader.enc !== "A256GCM") throw new Error("Invalid OAuth state");
    const result = JSON.parse(new TextDecoder().decode(plaintext)) as AdapterPayload;
    if (row.consumed_at) result.consumed = Math.floor(new Date(row.consumed_at).getTime() / 1000);
    return result;
  }

  find(id: string) { return this.lookup("id_digest", digest(`id:${this.model}`, id)); }
  findByUid(uid: string) { return this.lookup("uid_digest", digest(`uid:${this.model}`, uid)); }
  findByUserCode(code: string) { return this.lookup("user_code_digest", digest(`user-code:${this.model}`, code)); }

  async consume(id: string): Promise<void> {
    const now = new Date().toISOString();
    const { data, error } = await createAdminClient().from("mcp_oauth_artifacts").update({ consumed_at: now })
      .eq("model", this.model).eq("id_digest", digest(`id:${this.model}`, id)).is("consumed_at", null)
      .or(`expires_at.is.null,expires_at.gt.${now}`).select("id_digest").maybeSingle();
    if (error || !data) throw new Error("OAuth state expired or already consumed");
  }

  async destroy(id: string): Promise<void> {
    const { error } = await createAdminClient().from("mcp_oauth_artifacts").delete().eq("model", this.model).eq("id_digest", digest(`id:${this.model}`, id));
    if (error) throw new Error("OAuth state could not be deleted");
  }

  async revokeByGrantId(grantId: string): Promise<void> {
    const { error } = await createAdminClient().from("mcp_oauth_artifacts").delete().eq("grant_digest", digest("grant", grantId));
    if (error) throw new Error("OAuth grant could not be revoked");
  }
}
